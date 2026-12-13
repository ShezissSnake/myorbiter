use std::{cmp::Reverse, collections::VecDeque};

use memchr::memmem;
use zeroize::{Zeroize, Zeroizing};

use crate::{
    AcquisitionError, GameProcess, InventoryAuthorization, MemoryReader, RegionScanPriority,
};

const LOGIN_SEARCH_DISTANCE: usize = 2048;
const CANDIDATE_OVERLAP: usize = LOGIN_SEARCH_DISTANCE + 128;
const MAX_CHUNK_SIZE: usize = 1024 * 1024;
const PREFERRED_SCAN_BYTES: usize = 152 * 1024 * 1024;
const FALLBACK_SCAN_BYTES: usize = 64 * 1024 * 1024;
const MAX_PREFERRED_REGION_BYTES: usize = 128 * 1024 * 1024;
const FALLBACK_SAMPLE_BYTES: usize = 4 * 1024 * 1024;
const CONFIDENT_URL_COPIES: usize = 3;
const MAX_DISTINCT_CANDIDATES_PER_RANK: usize = 8;
const MAX_LOCATIONS_PER_CANDIDATE: usize = 16;
const URL_ACCOUNT_MARKER: &[u8] = b"accountId=";
const URL_NONCE_MARKER: &[u8] = b"&nonce=";
const LOGIN_ID_MARKER: &[u8] = b"\"id\"";
const LOGIN_NONCE_MARKER: &[u8] = b"\"Nonce\"";
/// The most bytes a login pair spans without whitespace, in either order: the `"id"` key and its
/// quoted 24-hex value, the search distance, then the `"Nonce"` key, 20 digits and their
/// terminator; or the `"Nonce"` key and 20 digits, the search distance (which holds the
/// terminator), then the `"id"` key and its quoted value. A pair no longer than the overlap that
/// straddles a chunk edge lies whole in the next window.
const LOGIN_PAIR_SPAN: usize = {
    let id = LOGIN_ID_MARKER.len() + 2 + 24 + 1;
    let nonce = LOGIN_NONCE_MARKER.len() + 1 + 20;
    let id_first = id + LOGIN_SEARCH_DISTANCE + nonce + 1;
    let nonce_first = nonce + LOGIN_SEARCH_DISTANCE + id;
    if id_first > nonce_first { id_first } else { nonce_first }
};
const _: () = assert!(LOGIN_PAIR_SPAN <= CANDIDATE_OVERLAP);
/// Pages are stepped over one at a time where a read returns nothing.
const PAGE_BYTES: u64 = 4096;

pub struct AuthorizationScanner {
    chunk_size: usize,
}

impl AuthorizationScanner {
    pub fn new(chunk_size: usize) -> Self {
        Self {
            chunk_size: chunk_size.clamp(1, MAX_CHUNK_SIZE),
        }
    }

    pub fn scan(
        &self,
        memory: &dyn MemoryReader,
        process: &GameProcess,
    ) -> Result<InventoryAuthorization, AcquisitionError> {
        self.scan_with_policy(memory, process, ScanPolicy::default())
    }

    fn scan_with_policy(
        &self,
        memory: &dyn MemoryReader,
        process: &GameProcess,
        policy: ScanPolicy,
    ) -> Result<InventoryAuthorization, AcquisitionError> {
        let mut regions = memory.readable_regions(process)?;
        regions.sort_by_key(|region| (Reverse(region.scan_priority()), region.start()));
        let region_count = regions.len();
        log::debug!(
            "authorization scan: regions={region_count} preferred_bytes={} fallback_bytes={}",
            policy.preferred_bytes,
            policy.fallback_bytes
        );
        let mut candidates = CandidateAccumulator::default();
        let mut read_buffer = Zeroizing::new(vec![0_u8; self.chunk_size]);
        let mut fallback = Vec::with_capacity(regions.len());
        let mut preferred_remaining = policy.preferred_bytes;
        let mut skipped_bytes = 0_u64;
        let mut holes = HoleTally::default();

        for region in regions {
            let preferred = region.scan_priority() == RegionScanPriority::WritableAnonymous
                && region.len() <= policy.max_preferred_region_bytes;
            if !preferred || preferred_remaining == 0 {
                fallback.push(ScanRange::whole(region));
                continue;
            }
            let scan_len = region.len().min(preferred_remaining);
            let (_, skipped) = scan_range(
                memory,
                process,
                ScanRange::new(region, 0, scan_len),
                &mut read_buffer,
                &mut candidates,
                self.chunk_size,
                &mut holes,
            )?;
            skipped_bytes += skipped;
            preferred_remaining -= scan_len;
            if scan_len < region.len() {
                let tail_start = scan_len.saturating_sub(CANDIDATE_OVERLAP);
                fallback.push(ScanRange::new(
                    region,
                    tail_start,
                    region.len() - tail_start,
                ));
            }
        }

        fallback.sort_by_key(|range| {
            (
                Reverse(range.region.scan_priority()),
                range.region.start(),
                range.offset,
            )
        });
        let mut fallback = fallback
            .into_iter()
            .map(FallbackCursor::new)
            .collect::<VecDeque<_>>();
        let (mut sampled, skipped) = self.drain_fallback(
            memory,
            process,
            &mut fallback,
            &mut read_buffer,
            &mut candidates,
            &mut holes,
            policy,
            policy.fallback_bytes,
        )?;
        skipped_bytes += skipped;

        // A budget is a guess about where the credential sits, and on a small-memory machine the
        // guess misses: the same session read fine once and then reported "not found" on the retry
        // because the sampler simply never looked at the page holding it. Nothing found at all is
        // not evidence of absence, so spend the rest of the address space rather than report a
        // conclusion we did not earn. A found-but-ambiguous result is a real answer and stops here.
        let budgeted = Coverage {
            complete: fallback.is_empty(),
            skipped_bytes,
        };
        let mut coverage = budgeted;
        candidates.url.collapse_stale_nonces();
        candidates.login.collapse_stale_nonces();
        let exhaustive = candidates.is_empty();
        if exhaustive {
            let (extra, extra_skipped) = self.drain_fallback(
                memory,
                process,
                &mut fallback,
                &mut read_buffer,
                &mut candidates,
                &mut holes,
                policy,
                usize::MAX,
            )?;
            sampled += extra;
            skipped_bytes += extra_skipped;
            coverage = Coverage {
                complete: fallback.is_empty(),
                skipped_bytes,
            };
        } else if distinct_pair_count(&candidates) == 1
            && !candidates.url.overflowed
            && !candidates.login.overflowed
            && (!budgeted.complete || budgeted.skipped_bytes != 0)
        {
            // Disjoint samples can straddle a copy so neither side parses whole; re-scan the
            // whole regions holding the lone pair before calling it unconfirmed.
            let mut locations = Vec::new();
            for set in [&candidates.url, &candidates.login] {
                for candidate in &set.candidates {
                    locations.extend_from_slice(&candidate.locations);
                }
            }
            let mut rescanned = Vec::new();
            for region in memory.readable_regions(process)? {
                let holds = locations.iter().any(|location| {
                    *location >= region.start()
                        && *location < region.start().saturating_add(region.len() as u64)
                });
                if holds && !rescanned.contains(&region) {
                    rescanned.push(region);
                    let (read, rescan_skipped) = scan_range(
                        memory,
                        process,
                        ScanRange::whole(region),
                        &mut read_buffer,
                        &mut candidates,
                        self.chunk_size,
                        &mut holes,
                    )?;
                    sampled += read;
                    skipped_bytes += rescan_skipped;
                }
            }
            // The rescan can add a newer nonce for the same account, so collapse before deciding.
            candidates.url.collapse_stale_nonces();
            candidates.login.collapse_stale_nonces();
            if let Some(decisive) = confident_or_agreed(&mut candidates) {
                trace_candidates(region_count, sampled, exhaustive, &candidates, &holes);
                return decisive;
            }
            let (extra, extra_skipped) = self.drain_fallback(
                memory,
                process,
                &mut fallback,
                &mut read_buffer,
                &mut candidates,
                &mut holes,
                policy,
                usize::MAX,
            )?;
            sampled += extra;
            skipped_bytes += extra_skipped;
            coverage = Coverage {
                complete: fallback.is_empty(),
                skipped_bytes,
            };
        }

        trace_candidates(region_count, sampled, exhaustive, &candidates, &holes);
        let (url_pairs, url_max_copies, url_overflowed, login_pairs, login_overflowed) =
            candidate_counts(&candidates);
        let selected = select_with_coverage(candidates, coverage);
        if let Err(error) = &selected {
            log::warn!(
                "authorization scan: {error} url_pairs={url_pairs} url_max_copies={url_max_copies} url_overflowed={url_overflowed} login_pairs={login_pairs} login_overflowed={login_overflowed} {holes}"
            );
        }
        selected
    }

    /// Sample fallback ranges round-robin until `budget` bytes are read or every cursor is spent.
    ///
    /// Returns the bytes actually read and the bytes skipped unreadable, both less than the
    /// budget once the cursors run dry.
    #[allow(clippy::too_many_arguments)]
    fn drain_fallback(
        &self,
        memory: &dyn MemoryReader,
        process: &GameProcess,
        fallback: &mut VecDeque<FallbackCursor>,
        read_buffer: &mut Zeroizing<Vec<u8>>,
        candidates: &mut CandidateAccumulator,
        holes: &mut HoleTally,
        policy: ScanPolicy,
        budget: usize,
    ) -> Result<(usize, u64), AcquisitionError> {
        let mut remaining = budget;
        let mut read_total = 0_usize;
        let mut skipped_total = 0_u64;
        while remaining > 0 {
            let Some(mut cursor) = fallback.pop_front() else {
                break;
            };
            let Some(sample_offset) = cursor.next_sample_offset(policy.fallback_sample_bytes)
            else {
                continue;
            };
            // Non-zero samples start overlap-early so no credential falls in a blind seam.
            let overlap_start = sample_offset.saturating_sub(CANDIDATE_OVERLAP);
            let prefix = sample_offset - overlap_start;
            let sample_len = policy
                .fallback_sample_bytes
                .saturating_add(prefix)
                .min(cursor.range.len - overlap_start)
                .min(remaining.saturating_add(prefix));
            let (read, skipped) = scan_range(
                memory,
                process,
                ScanRange::new(
                    cursor.range.region,
                    cursor.range.offset + overlap_start,
                    sample_len,
                ),
                read_buffer,
                candidates,
                self.chunk_size,
                holes,
            )?;
            read_total += read;
            skipped_total += skipped;
            // The seam overlap rides along free so a budgeted tail sample still reaches the range end.
            remaining = remaining.saturating_sub(read.saturating_sub(prefix));
            fallback.push_back(cursor);
        }
        Ok((read_total, skipped_total))
    }
}

#[derive(Clone, Copy)]
struct ScanPolicy {
    preferred_bytes: usize,
    fallback_bytes: usize,
    max_preferred_region_bytes: usize,
    fallback_sample_bytes: usize,
}

impl Default for ScanPolicy {
    fn default() -> Self {
        Self {
            preferred_bytes: PREFERRED_SCAN_BYTES,
            fallback_bytes: FALLBACK_SCAN_BYTES,
            max_preferred_region_bytes: MAX_PREFERRED_REGION_BYTES,
            fallback_sample_bytes: FALLBACK_SAMPLE_BYTES,
        }
    }
}

#[derive(Clone, Copy)]
struct ScanRange {
    region: crate::ReadableRegion,
    offset: usize,
    len: usize,
}

impl ScanRange {
    fn new(region: crate::ReadableRegion, offset: usize, len: usize) -> Self {
        Self {
            region,
            offset,
            len,
        }
    }

    fn whole(region: crate::ReadableRegion) -> Self {
        Self::new(region, 0, region.len())
    }
}

struct FallbackCursor {
    range: ScanRange,
    round: usize,
    visited_offsets: Vec<usize>,
}

impl FallbackCursor {
    fn new(range: ScanRange) -> Self {
        Self {
            range,
            round: 0,
            visited_offsets: Vec::new(),
        }
    }

    fn next_sample_offset(&mut self, slice_bytes: usize) -> Option<usize> {
        if self.range.len == 0 || slice_bytes == 0 {
            return None;
        }
        let max_offset = self
            .range
            .len
            .saturating_sub(slice_bytes.min(self.range.len));
        let sequential_rounds = self.range.len.div_ceil(slice_bytes);
        while self.round < sequential_rounds.saturating_add(3) {
            let round = self.round;
            self.round += 1;
            let offset = match round {
                0 => 0,
                1 => max_offset / 2,
                2 => max_offset,
                _ => (round - 2).saturating_mul(slice_bytes).min(max_offset),
            };
            if !self.visited_offsets.contains(&offset) {
                self.visited_offsets.push(offset);
                return Some(offset);
            }
        }
        None
    }
}

fn scan_range(
    memory: &dyn MemoryReader,
    process: &GameProcess,
    range: ScanRange,
    read_buffer: &mut Zeroizing<Vec<u8>>,
    candidates: &mut CandidateAccumulator,
    chunk_size: usize,
    holes: &mut HoleTally,
) -> Result<(usize, u64), AcquisitionError> {
    let mut consumed = 0_usize;
    let mut read_total = 0_usize;
    let mut skipped = 0_u64;
    let mut overlap = Zeroizing::new(Vec::with_capacity(CANDIDATE_OVERLAP));
    // Reads that returned nothing in a row. The first steps to the next page; each one after
    // steps twice as far, so a large unreadable range costs a few dozen reads, not one per page.
    let mut failures = 0_u32;
    while consumed < range.len {
        let requested = chunk_size.min(range.len - consumed);
        let absolute_offset = range
            .offset
            .checked_add(consumed)
            .ok_or(AcquisitionError::MemoryReadFailed { pid: process.pid() })?;
        let address = range
            .region
            .start()
            .checked_add(absolute_offset as u64)
            .ok_or(AcquisitionError::MemoryReadFailed { pid: process.pid() })?;
        let read = memory.read_at(process, address, &mut read_buffer[..requested])?;
        if read == 0 {
            let rest = range.len - consumed;
            // A guard page holds nothing (see `MemoryReader::guard_page`): stepped over at no
            // coverage cost. Only the page that was tried and asked about is passed, one at a
            // time; it neither starts nor lengthens a run of doubling steps, so a guard page never
            // carries the step over pages that were not tried. An inert mapping costs nothing
            // anyway and is not asked about.
            if !range.region.inert() && memory.guard_page(process, address) {
                let to_page_end = PAGE_BYTES - address % PAGE_BYTES;
                let hole = usize::try_from(to_page_end).unwrap_or(usize::MAX).min(rest);
                holes.record_guard(absolute_offset == 0, hole as u64);
                failures = 0;
                consumed += hole;
                wipe_bytes(&mut overlap);
                overlap.clear();
                continue;
            }
            let starts_hole = failures == 0;
            let step = if starts_hole {
                PAGE_BYTES - address % PAGE_BYTES
            } else {
                PAGE_BYTES << (failures - 1).min(32)
            };
            failures = failures.saturating_add(1);
            let hole = usize::try_from(step).unwrap_or(usize::MAX).min(rest);
            holes.record(range.region, absolute_offset == 0, starts_hole, hole as u64);
            // An unreadable page of an inert mapping holds nothing the process wrote (see
            // `ReadableRegion::marked_inert`): it is stepped over like any other, but costs no
            // coverage.
            if !range.region.inert() {
                skipped += hole as u64;
            }
            consumed += hole;
            // The bytes on either side of a hole are not one run: nothing is joined across it.
            wipe_bytes(&mut overlap);
            overlap.clear();
            continue;
        }
        failures = 0;

        let mut window = Zeroizing::new(Vec::with_capacity(overlap.len() + read));
        window.extend_from_slice(&overlap);
        append_read_and_wipe(&mut window, read_buffer, read);
        let window_start = address
            .checked_sub(overlap.len() as u64)
            .ok_or(AcquisitionError::MemoryReadFailed { pid: process.pid() })?;
        collect_candidates_at(&window, window_start, candidates);

        let keep = CANDIDATE_OVERLAP.min(window.len());
        wipe_bytes(&mut overlap);
        overlap.clear();
        overlap.extend_from_slice(&window[window.len() - keep..]);
        consumed += read;
        read_total += read;
    }
    Ok((read_total, skipped))
}

#[derive(Clone, Copy, Eq, Ord, PartialEq, PartialOrd)]
enum CandidateRank {
    LoginResponse,
    UrlEncoded,
}

struct Candidate {
    rank: CandidateRank,
    authorization: InventoryAuthorization,
    location: u64,
}

#[derive(Default)]
pub(crate) struct CandidateAccumulator {
    login: CandidateSet,
    url: CandidateSet,
    /// Where each `"id"` marker already paired with the `"Nonce"` before it stands.
    claimed_ids: Vec<u64>,
}

#[derive(Default)]
struct CandidateSet {
    candidates: Vec<CountedCandidate>,
    overflowed: bool,
}

struct CountedCandidate {
    authorization: InventoryAuthorization,
    locations: Vec<u64>,
    sightings: usize,
}

impl CandidateSet {
    /// Drop every candidate but the newest one per account.
    ///
    /// A mistyped password, a re-login, or a session the game refreshed leaves each nonce it ever
    /// held resident in the process until the game itself restarts, and the scan finds all of
    /// them, which read as "multiple authorizations" and stayed unrecoverable for the rest of
    /// the play session. The nonce is a monotonically increasing counter for a given account, so
    /// the largest one is the live session; the smaller ones are dead credentials that would be
    /// rejected by the endpoint anyway. Ambiguity across *different* accounts is left alone: that
    /// one has no right answer and should still refuse.
    fn collapse_stale_nonces(&mut self) {
        let mut newest: Vec<usize> = Vec::new();
        for index in 0..self.candidates.len() {
            match newest.iter_mut().find(|kept| {
                self.candidates[**kept].authorization.account_id()
                    == self.candidates[index].authorization.account_id()
            }) {
                Some(kept) => {
                    if nonce_value(&self.candidates[index]) > nonce_value(&self.candidates[*kept]) {
                        *kept = index;
                    }
                }
                None => newest.push(index),
            }
        }
        if newest.len() == self.candidates.len() {
            return;
        }
        newest.sort_unstable();
        let mut index = 0;
        self.candidates.retain(|_| {
            let keep = newest.binary_search(&index).is_ok();
            index += 1;
            keep
        });
        // Overflow records pairs the accumulator never kept, so it still refuses below.
    }
}

fn nonce_value(candidate: &CountedCandidate) -> u64 {
    candidate
        .authorization
        .nonce()
        .parse::<u64>()
        .unwrap_or_default()
}

impl CandidateAccumulator {
    fn record(&mut self, candidate: Candidate) {
        let set = match candidate.rank {
            CandidateRank::LoginResponse => &mut self.login,
            CandidateRank::UrlEncoded => &mut self.url,
        };
        if let Some(existing) = set.candidates.iter_mut().find(|existing| {
            existing.authorization.account_id() == candidate.authorization.account_id()
                && existing.authorization.nonce() == candidate.authorization.nonce()
        }) {
            if !existing.locations.contains(&candidate.location) {
                existing.sightings = existing.sightings.saturating_add(1);
                if existing.locations.len() < MAX_LOCATIONS_PER_CANDIDATE {
                    existing.locations.push(candidate.location);
                }
            }
        } else if set.candidates.len() < MAX_DISTINCT_CANDIDATES_PER_RANK {
            set.candidates.push(CountedCandidate {
                authorization: candidate.authorization,
                locations: vec![candidate.location],
                sightings: 1,
            });
        } else {
            set.overflowed = true;
        }
    }

    /// An `"id"` the nonce-first look paired with the nonce of its own object is not paired
    /// again with a later `"Nonce"`; a pair read from it in that order before now is dropped.
    fn claim_id(&mut self, location: u64) {
        if self.claimed_ids.contains(&location) {
            return;
        }
        self.claimed_ids.push(location);
        self.login.candidates.retain_mut(|candidate| {
            let Some(index) = candidate.locations.iter().position(|seen| *seen == location) else {
                return true;
            };
            candidate.locations.swap_remove(index);
            candidate.sightings = candidate.sightings.saturating_sub(1);
            candidate.sightings > 0
        });
    }

    fn take_confident_url(&mut self) -> Option<InventoryAuthorization> {
        if self.url.overflowed {
            return None;
        }
        // Locations cap out, so the unbounded sightings elect instead of tying at the cap.
        let highest = self
            .url
            .candidates
            .iter()
            .map(|candidate| candidate.sightings)
            .max()?;
        if highest < CONFIDENT_URL_COPIES
            || self
                .url
                .candidates
                .iter()
                .filter(|candidate| candidate.sightings == highest)
                .count()
                != 1
        {
            return None;
        }
        let index = self
            .url
            .candidates
            .iter()
            .position(|candidate| candidate.sightings == highest)
            .expect("unique maximum exists");
        Some(self.url.candidates.swap_remove(index).authorization)
    }

    fn is_empty(&self) -> bool {
        self.login.candidates.is_empty()
            && self.url.candidates.is_empty()
            && !self.login.overflowed
            && !self.url.overflowed
    }

    #[cfg(test)]
    fn retained_candidate_count(&self) -> usize {
        self.login.candidates.len() + self.url.candidates.len()
    }
}

#[cfg(test)]
fn collect_candidates(bytes: &[u8], output: &mut CandidateAccumulator) {
    collect_candidates_at(bytes, 0, output);
}

fn collect_candidates_at(bytes: &[u8], base: u64, output: &mut CandidateAccumulator) {
    collect_url_candidates(bytes, base, output);
    collect_login_candidates(bytes, base, output);
}

fn collect_url_candidates(bytes: &[u8], base: u64, output: &mut CandidateAccumulator) {
    for marker_start in find_all(bytes, URL_ACCOUNT_MARKER) {
        let account_start = marker_start + URL_ACCOUNT_MARKER.len();
        let account_end = account_start + 24;
        let nonce_marker_end = account_end + URL_NONCE_MARKER.len();
        if nonce_marker_end > bytes.len()
            || !is_account_id(&bytes[account_start..account_end])
            || &bytes[account_end..nonce_marker_end] != URL_NONCE_MARKER
        {
            continue;
        }

        let Some(nonce_end) = numeric_value_end(bytes, nonce_marker_end) else {
            continue;
        };
        push_candidate(
            output,
            CandidateRank::UrlEncoded,
            &bytes[account_start..account_end],
            &bytes[nonce_marker_end..nonce_end],
            base.saturating_add(marker_start as u64),
        );
    }
}

fn collect_login_candidates(bytes: &[u8], base: u64, output: &mut CandidateAccumulator) {
    collect_nonce_first_login_candidates(bytes, base, output);
    for marker_start in find_all(bytes, LOGIN_ID_MARKER) {
        let location = base.saturating_add(marker_start as u64);
        if output.claimed_ids.contains(&location) {
            continue;
        }
        let Some((account, after_account)) =
            quoted_json_value(bytes, marker_start + LOGIN_ID_MARKER.len())
        else {
            continue;
        };
        if !is_account_id(account) {
            continue;
        }

        let search_end = after_account
            .saturating_add(LOGIN_SEARCH_DISTANCE)
            .min(bytes.len());
        // A NUL never stands inside one JSON text: the bytes after it are another allocation's.
        let nonce_area = &bytes[after_account..search_end];
        let nonce_area = &nonce_area[..nonce_area
            .iter()
            .position(|byte| *byte == 0)
            .unwrap_or(nonce_area.len())];
        let Some(relative_nonce_marker) = find_all(nonce_area, LOGIN_NONCE_MARKER).next() else {
            continue;
        };
        let nonce_marker_end = after_account + relative_nonce_marker + LOGIN_NONCE_MARKER.len();
        let Some(nonce_start) = json_number_start(bytes, nonce_marker_end) else {
            continue;
        };
        let Some(nonce_end) = numeric_value_end(bytes, nonce_start) else {
            continue;
        };
        push_candidate(
            output,
            CandidateRank::LoginResponse,
            account,
            &bytes[nonce_start..nonce_end],
            location,
        );
    }
}

/// The login answer with `"Nonce"` before `"id"`, the order the game has used since its
/// December 2026 update. The id is taken only from the same object: the first `"id"` key within
/// the search distance after the nonce, with no brace opened or closed and no NUL in between. An
/// object that ends, a nested one that starts, or a NUL before an `"id"` key yields nothing, and
/// so does a first `"id"` key whose value is not an account id.
fn collect_nonce_first_login_candidates(
    bytes: &[u8],
    base: u64,
    output: &mut CandidateAccumulator,
) {
    for marker_start in find_all(bytes, LOGIN_NONCE_MARKER) {
        let Some(nonce_start) = json_number_start(bytes, marker_start + LOGIN_NONCE_MARKER.len())
        else {
            continue;
        };
        let Some(nonce_end) = numeric_value_end(bytes, nonce_start) else {
            continue;
        };
        let search_end = nonce_end
            .saturating_add(LOGIN_SEARCH_DISTANCE)
            .min(bytes.len());
        let id_area = &bytes[nonce_end..search_end];
        let same_object = id_area
            .iter()
            .position(|byte| matches!(byte, b'{' | b'}' | 0))
            .unwrap_or(id_area.len());
        for relative_id_marker in find_all(&id_area[..same_object], LOGIN_ID_MARKER) {
            let id_marker_start = nonce_end + relative_id_marker;
            let id_marker_end = id_marker_start + LOGIN_ID_MARKER.len();
            // `"id"` as a value, not a key: look on.
            if json_number_start(bytes, id_marker_end).is_none() {
                continue;
            }
            // The object's own `"id"` key, whatever its value: no later one is taken in its
            // place.
            if let Some((account, _)) = quoted_json_value(bytes, id_marker_end)
                && is_account_id(account)
            {
                push_candidate(
                    output,
                    CandidateRank::LoginResponse,
                    account,
                    &bytes[nonce_start..nonce_end],
                    base.saturating_add(marker_start as u64),
                );
                output.claim_id(base.saturating_add(id_marker_start as u64));
            }
            break;
        }
    }
}

fn push_candidate(
    output: &mut CandidateAccumulator,
    rank: CandidateRank,
    account: &[u8],
    nonce: &[u8],
    location: u64,
) {
    if !(5..=20).contains(&nonce.len()) {
        return;
    }
    let Ok(nonce_text) = std::str::from_utf8(nonce) else {
        return;
    };
    if nonce_text.parse::<u64>().is_err() {
        return;
    }

    let account_id = Zeroizing::new(String::from_utf8(account.to_vec()).expect("validated ASCII"));
    let nonce = Zeroizing::new(String::from_utf8(nonce.to_vec()).expect("validated ASCII"));
    let authorization = InventoryAuthorization::from_zeroizing(account_id, nonce);
    output.record(Candidate {
        rank,
        authorization,
        location,
    });
}

#[derive(Clone, Copy)]
pub(crate) struct Coverage {
    pub complete: bool,
    pub skipped_bytes: u64,
}

impl Coverage {
    #[cfg(test)]
    pub(crate) fn complete() -> Self {
        Self {
            complete: true,
            skipped_bytes: 0,
        }
    }
}

enum Agreement {
    None,
    Single(InventoryAuthorization),
    Multiple,
}

fn agreement(candidates: &CandidateAccumulator) -> Agreement {
    if candidates.url.overflowed || candidates.login.overflowed {
        return Agreement::None;
    }
    let mut agreed: Option<&CountedCandidate> = None;
    for url in &candidates.url.candidates {
        let shared = candidates.login.candidates.iter().any(|login| {
            login.authorization.account_id() == url.authorization.account_id()
                && login.authorization.nonce() == url.authorization.nonce()
        });
        if shared {
            if agreed.is_some() {
                return Agreement::Multiple;
            }
            agreed = Some(url);
        }
    }
    match agreed {
        None => Agreement::None,
        Some(candidate) => Agreement::Single(InventoryAuthorization::from_zeroizing(
            Zeroizing::new(candidate.authorization.account_id().to_owned()),
            Zeroizing::new(candidate.authorization.nonce().to_owned()),
        )),
    }
}

#[cfg(test)]
pub(crate) fn cross_rank_agreement(
    candidates: &CandidateAccumulator,
) -> Option<InventoryAuthorization> {
    match agreement(candidates) {
        Agreement::Single(authorization) => Some(authorization),
        Agreement::None | Agreement::Multiple => None,
    }
}

fn distinct_pair_count(candidates: &CandidateAccumulator) -> usize {
    let mut count = candidates.url.candidates.len();
    for login in &candidates.login.candidates {
        let shared = candidates.url.candidates.iter().any(|url| {
            url.authorization.account_id() == login.authorization.account_id()
                && url.authorization.nonce() == login.authorization.nonce()
        });
        if !shared {
            count += 1;
        }
    }
    count
}

fn confident_or_agreed(
    candidates: &mut CandidateAccumulator,
) -> Option<Result<InventoryAuthorization, AcquisitionError>> {
    let agreed = agreement(candidates);
    if matches!(agreed, Agreement::Multiple) {
        return Some(Err(AcquisitionError::AuthorizationAmbiguous));
    }
    if let Some(authorization) = candidates.take_confident_url() {
        if let Agreement::Single(single) = &agreed
            && (single.account_id() != authorization.account_id()
                || single.nonce() != authorization.nonce())
        {
            return Some(Err(AcquisitionError::AuthorizationAmbiguous));
        }
        let conflict = candidates.login.candidates.iter().any(|candidate| {
            candidate.authorization.account_id() == authorization.account_id()
                && candidate.authorization.nonce() != authorization.nonce()
        });
        if conflict {
            return Some(Err(AcquisitionError::AuthorizationAmbiguous));
        }
        if candidates.login.overflowed {
            return Some(Err(AcquisitionError::AuthorizationAmbiguous));
        }
        return Some(Ok(authorization));
    }
    match agreed {
        Agreement::Single(authorization) => Some(Ok(authorization)),
        Agreement::None | Agreement::Multiple => None,
    }
}

pub(crate) fn select_with_coverage(
    mut candidates: CandidateAccumulator,
    coverage: Coverage,
) -> Result<InventoryAuthorization, AcquisitionError> {
    candidates.url.collapse_stale_nonces();
    candidates.login.collapse_stale_nonces();
    if let Some(decisive) = confident_or_agreed(&mut candidates) {
        return decisive;
    }
    if candidates.url.overflowed || candidates.url.candidates.len() > 1 {
        return Err(AcquisitionError::AuthorizationAmbiguous);
    }
    if let Some(candidate) = candidates.url.candidates.pop() {
        if !candidates.login.candidates.is_empty() {
            return Err(AcquisitionError::AuthorizationAmbiguous);
        }
        if candidates.login.overflowed {
            return Err(AcquisitionError::AuthorizationAmbiguous);
        }
        return if coverage.complete && coverage.skipped_bytes == 0 {
            Ok(candidate.authorization)
        } else {
            Err(AcquisitionError::AuthorizationUnconfirmed)
        };
    }
    if candidates.login.overflowed || candidates.login.candidates.len() > 1 {
        return Err(AcquisitionError::AuthorizationAmbiguous);
    }
    if let Some(candidate) = candidates.login.candidates.pop() {
        if !candidates.url.candidates.is_empty() {
            return Err(AcquisitionError::AuthorizationAmbiguous);
        }
        if candidates.url.overflowed {
            return Err(AcquisitionError::AuthorizationAmbiguous);
        }
        return if coverage.complete && coverage.skipped_bytes == 0 {
            Ok(candidate.authorization)
        } else {
            Err(AcquisitionError::AuthorizationUnconfirmed)
        };
    }
    Err(AcquisitionError::AuthorizationNotFound)
}

#[cfg(test)]
fn select_candidate(
    candidates: CandidateAccumulator,
) -> Result<InventoryAuthorization, AcquisitionError> {
    select_with_coverage(candidates, Coverage::complete())
}

fn find_all<'a>(bytes: &'a [u8], needle: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    memmem::find_iter(bytes, needle)
}

fn is_account_id(value: &[u8]) -> bool {
    value.len() == 24 && value.iter().all(u8::is_ascii_hexdigit)
}

fn quoted_json_value(bytes: &[u8], mut cursor: usize) -> Option<(&[u8], usize)> {
    cursor = skip_ascii_whitespace(bytes, cursor);
    if bytes.get(cursor) != Some(&b':') {
        return None;
    }
    cursor = skip_ascii_whitespace(bytes, cursor + 1);
    if bytes.get(cursor) != Some(&b'"') {
        return None;
    }
    let value_start = cursor + 1;
    let quote = bytes[value_start..].iter().position(|byte| *byte == b'"')?;
    let value_end = value_start + quote;
    Some((&bytes[value_start..value_end], value_end + 1))
}

fn json_number_start(bytes: &[u8], mut cursor: usize) -> Option<usize> {
    cursor = skip_ascii_whitespace(bytes, cursor);
    if bytes.get(cursor) != Some(&b':') {
        return None;
    }
    Some(skip_ascii_whitespace(bytes, cursor + 1))
}

fn skip_ascii_whitespace(bytes: &[u8], mut cursor: usize) -> usize {
    while bytes.get(cursor).is_some_and(u8::is_ascii_whitespace) {
        cursor += 1;
    }
    cursor
}

fn numeric_value_end(bytes: &[u8], start: usize) -> Option<usize> {
    let digits = bytes[start..]
        .iter()
        .take_while(|byte| byte.is_ascii_digit())
        .count();
    if digits == 0 {
        return None;
    }
    let end = start + digits;
    match bytes.get(end) {
        Some(byte) if is_value_terminator(*byte) => Some(end),
        _ => None,
    }
}

fn is_value_terminator(byte: u8) -> bool {
    matches!(byte, b'&' | b'}' | b',' | b'"' | 0) || byte.is_ascii_whitespace()
}

/// Counts only: how much was looked at and how many distinct pairs were seen, never their bytes.
/// At info, so a release build's log keeps one line per read whether it ended well or not.
fn trace_scan(line: &str) {
    log::info!("{line}");
    if let Ok(mut last) = LAST_SCAN.lock() {
        *last = Some(line.to_owned());
    }
}

/// The last counts line, for orbiter's Copy diagnostics (through TennoScope's status file).
static LAST_SCAN: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The sign-in scan's last counts line this run (the one `trace_scan` logged), if a scan ran:
/// counts only, as logged.
pub fn last_scan_line() -> Option<String> {
    LAST_SCAN.lock().ok()?.clone()
}

/// Where reads returned nothing, by the kind of mapping, counts only: for each kind, the holes
/// that began at a mapping's first byte, the holes that began inside one, and the bytes stepped
/// over. A hole in an inert mapping (see `ReadableRegion::marked_inert`) does not count against
/// coverage, nor does a guard page (see `MemoryReader::guard_page`), which has a kind of its own
/// whatever its mapping and counts each page as one hole; a hole anywhere else does.
#[derive(Default)]
pub(crate) struct HoleTally {
    kinds: [HoleCount; 6],
}

#[derive(Clone, Copy, Default)]
struct HoleCount {
    at_start: usize,
    inside: usize,
    bytes: u64,
}

impl HoleTally {
    const NAMES: [&'static str; 6] = ["wa", "wf", "an", "fb", "inert", "guard"];
    const GUARD: usize = 5;

    fn record_guard(&mut self, at_region_start: bool, bytes: u64) {
        self.add(Self::GUARD, at_region_start, true, bytes);
    }

    fn record(
        &mut self,
        region: crate::ReadableRegion,
        at_region_start: bool,
        starts_hole: bool,
        bytes: u64,
    ) {
        let kind = if region.inert() {
            4
        } else {
            match region.scan_priority() {
                RegionScanPriority::WritableAnonymous => 0,
                RegionScanPriority::WritablePrivateFileBacked => 1,
                RegionScanPriority::Anonymous => 2,
                RegionScanPriority::FileBacked => 3,
            }
        };
        self.add(kind, at_region_start, starts_hole, bytes);
    }

    fn add(&mut self, kind: usize, at_region_start: bool, starts_hole: bool, bytes: u64) {
        let count = &mut self.kinds[kind];
        if starts_hole {
            if at_region_start {
                count.at_start += 1;
            } else {
                count.inside += 1;
            }
        }
        count.bytes = count.bytes.saturating_add(bytes);
    }
}

impl std::fmt::Display for HoleTally {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("zero_reads=")?;
        for (index, (name, count)) in Self::NAMES.iter().zip(self.kinds).enumerate() {
            if index > 0 {
                formatter.write_str(",")?;
            }
            write!(
                formatter,
                "{name}:{}/{}/{}",
                count.at_start, count.inside, count.bytes
            )?;
        }
        Ok(())
    }
}
fn candidate_counts(candidates: &CandidateAccumulator) -> (usize, usize, bool, usize, bool) {
    let url_max_copies = candidates
        .url
        .candidates
        .iter()
        .map(|candidate| candidate.locations.len())
        .max()
        .unwrap_or(0);
    (
        candidates.url.candidates.len(),
        url_max_copies,
        candidates.url.overflowed,
        candidates.login.candidates.len(),
        candidates.login.overflowed,
    )
}

fn trace_candidates(
    region_count: usize,
    sampled: usize,
    exhaustive: bool,
    candidates: &CandidateAccumulator,
    holes: &HoleTally,
) {
    trace_scan(&candidates_line(
        region_count,
        sampled,
        exhaustive,
        candidates,
        holes,
    ));
}

fn candidates_line(
    region_count: usize,
    sampled: usize,
    exhaustive: bool,
    candidates: &CandidateAccumulator,
    holes: &HoleTally,
) -> String {
    let (url_pairs, url_max_copies, url_overflowed, login_pairs, login_overflowed) =
        candidate_counts(candidates);
    format!(
        "[authorization] regions={region_count} sampled_bytes={sampled} exhaustive={exhaustive} url_pairs={url_pairs} url_max_copies={url_max_copies} url_overflowed={url_overflowed} login_pairs={login_pairs} login_overflowed={login_overflowed} {holes}"
    )
}

fn wipe_bytes(bytes: &mut [u8]) {
    bytes.zeroize();
}

fn append_read_and_wipe(destination: &mut Vec<u8>, source: &mut [u8], read: usize) {
    debug_assert!(read <= source.len());
    destination.extend_from_slice(&source[..read]);
    wipe_bytes(source);
}

#[cfg(test)]
mod tests {
    use zeroize::Zeroizing;

    use super::{
        Candidate, CandidateAccumulator, CandidateRank, ScanPolicy, append_read_and_wipe,
        collect_candidates, collect_candidates_at, select_candidate, wipe_bytes,
    };
    use crate::{
        AcquisitionError, GameProcess, InventoryAuthorization, MemoryReader, ReadableRegion,
        RegionScanPriority,
    };

    const URL: &[u8] = include_bytes!("../tests/fixtures/authorization-url-encoded.bin");
    const LOGIN: &[u8] = include_bytes!("../tests/fixtures/authorization-login-response.bin");
    const CURRENT_ACCOUNT: &str = "00112233445566778899aabb";
    const STALE_URL: &[u8] =
        b"?accountId=ffeeddccbbaa998877665544&nonce=222222222222222222&ct=synthetic";

    #[test]
    fn extracts_the_exact_synthetic_fixture_values() {
        let mut url_candidates = CandidateAccumulator::default();
        for offset in 0..3_u64 {
            collect_candidates_at(URL, offset, &mut url_candidates);
        }
        let url = select_candidate(url_candidates).unwrap();
        assert_eq!(url.account_id(), "00112233445566778899aabb");
        assert_eq!(url.nonce(), "123456789012345678");

        let mut login_candidates = CandidateAccumulator::default();
        collect_candidates(LOGIN, &mut login_candidates);
        let login = select_candidate(login_candidates).unwrap();
        assert_eq!(login.account_id(), "aabbccddeeff001122334455");
        assert_eq!(login.nonce(), "987654321012345678");
    }

    #[test]
    fn selection_returns_the_highest_ranked_complete_candidate() {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates(LOGIN, &mut candidates);
        for offset in 0..3_u64 {
            collect_candidates_at(URL, offset, &mut candidates);
        }

        let selected = select_candidate(candidates).unwrap();
        assert_eq!(selected.account_id(), "00112233445566778899aabb");
    }

    #[test]
    fn a_re_login_keeps_the_newest_nonce_rather_than_refusing() {
        let mut candidates = CandidateAccumulator::default();
        for (nonce, location) in [
            // The dead session left behind by the mistyped password, still resident in the game's
            // memory, and copied more times than the live one purely by chance.
            ("123456789012345670", 0),
            ("123456789012345670", 1),
            ("123456789012345670", 2),
            ("123456789012345670", 3),
            ("123456789012345678", 4),
            ("123456789012345678", 5),
            ("123456789012345678", 6),
        ] {
            candidates.record(Candidate {
                rank: CandidateRank::UrlEncoded,
                authorization: InventoryAuthorization::from_zeroizing(
                    Zeroizing::new(CURRENT_ACCOUNT.to_owned()),
                    Zeroizing::new(nonce.to_owned()),
                ),
                location,
            });
        }

        let selected = select_candidate(candidates).unwrap();

        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    #[test]
    fn two_different_accounts_still_refuse() {
        let mut candidates = CandidateAccumulator::default();
        for (account, location) in [(CURRENT_ACCOUNT, 0), ("ffeeddccbbaa998877665544", 1)] {
            for copy in 0..4 {
                candidates.record(Candidate {
                    rank: CandidateRank::UrlEncoded,
                    authorization: InventoryAuthorization::from_zeroizing(
                        Zeroizing::new(account.to_owned()),
                        Zeroizing::new("123456789012345678".to_owned()),
                    ),
                    location: location * 10 + copy,
                });
            }
        }

        assert!(matches!(
            select_candidate(candidates),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn overlap_wipe_overwrites_contents_before_the_buffer_is_reused() {
        let mut overlap = b"synthetic-sensitive-overlap".to_vec();

        wipe_bytes(&mut overlap);

        assert!(overlap.iter().all(|byte| *byte == 0));
    }

    #[test]
    fn read_buffer_copy_wipes_the_copied_prefix_and_stale_suffix() {
        let mut read_buffer = b"new-secretstale-secret".to_vec();
        let mut window = Vec::new();

        append_read_and_wipe(&mut window, &mut read_buffer, 10);

        assert_eq!(window, b"new-secret");
        assert!(read_buffer.iter().all(|byte| *byte == 0));
    }

    #[test]
    fn adversarial_candidates_leave_bounded_per_rank_state() {
        let mut candidates = CandidateAccumulator::default();
        for index in 0..10_000_u64 {
            candidates.record(Candidate {
                rank: CandidateRank::UrlEncoded,
                authorization: InventoryAuthorization::from_zeroizing(
                    Zeroizing::new(format!("{index:024x}")),
                    Zeroizing::new(format!("{}", index + 100_000)),
                ),
                location: index,
            });
        }

        assert_eq!(candidates.retained_candidate_count(), 8);
        assert!(candidates.url.overflowed);
    }

    struct BudgetMemory {
        confident: Vec<u8>,
    }

    impl MemoryReader for BudgetMemory {
        fn readable_regions(
            &self,
            _process: &GameProcess,
        ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
            Ok(vec![
                ReadableRegion::classified(0x1000, 64, RegionScanPriority::WritableAnonymous),
                ReadableRegion::classified(
                    0x2000,
                    self.confident.len(),
                    RegionScanPriority::WritableAnonymous,
                ),
            ])
        }

        fn read_at(
            &self,
            _process: &GameProcess,
            address: u64,
            buffer: &mut [u8],
        ) -> Result<usize, AcquisitionError> {
            buffer.fill(0);
            if address >= 0x2000 {
                let offset = usize::try_from(address - 0x2000).unwrap();
                let len = self
                    .confident
                    .len()
                    .saturating_sub(offset)
                    .min(buffer.len());
                buffer[..len].copy_from_slice(&self.confident[offset..offset + len]);
            }
            Ok(buffer.len())
        }
    }

    #[test]
    fn fallback_reaches_regions_beyond_the_preferred_budget() {
        let memory = BudgetMemory {
            confident: [URL, URL, URL].concat(),
        };
        let scanner = super::AuthorizationScanner::new(64);

        let result = scanner.scan_with_policy(
            &memory,
            &GameProcess::new(7),
            ScanPolicy {
                preferred_bytes: 64,
                fallback_bytes: 512,
                max_preferred_region_bytes: 128,
                fallback_sample_bytes: 512,
            },
        );

        assert!(result.is_ok());
    }

    struct TierMemory {
        regions: Vec<(ReadableRegion, Vec<u8>)>,
    }

    impl MemoryReader for TierMemory {
        fn readable_regions(
            &self,
            _process: &GameProcess,
        ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
            Ok(self.regions.iter().map(|(region, _)| *region).collect())
        }

        fn read_at(
            &self,
            _process: &GameProcess,
            address: u64,
            buffer: &mut [u8],
        ) -> Result<usize, AcquisitionError> {
            let (region, bytes) = self
                .regions
                .iter()
                .find(|(region, _)| {
                    address >= region.start()
                        && address < region.start() + u64::try_from(region.len()).unwrap()
                })
                .unwrap();
            let offset = usize::try_from(address - region.start()).unwrap();
            buffer.fill(0);
            let len = bytes.len().saturating_sub(offset).min(buffer.len());
            buffer[..len].copy_from_slice(&bytes[offset..offset + len]);
            Ok(buffer.len())
        }
    }

    fn tier_policy() -> ScanPolicy {
        ScanPolicy {
            preferred_bytes: 4096,
            fallback_bytes: 4096,
            max_preferred_region_bytes: 4096,
            fallback_sample_bytes: 4096,
        }
    }

    #[test]
    fn four_fallback_copies_outvote_three_preferred_stale_copies() {
        let memory = TierMemory {
            regions: vec![
                (
                    ReadableRegion::classified(
                        0x1000,
                        STALE_URL.len() * 3,
                        RegionScanPriority::WritableAnonymous,
                    ),
                    [STALE_URL, STALE_URL, STALE_URL].concat(),
                ),
                (
                    ReadableRegion::classified(
                        0x3000,
                        URL.len() * 4,
                        RegionScanPriority::FileBacked,
                    ),
                    [URL, URL, URL, URL].concat(),
                ),
            ],
        };

        let authorization = super::AuthorizationScanner::new(4096)
            .scan_with_policy(&memory, &GameProcess::new(7), tier_policy())
            .unwrap();

        assert_eq!(authorization.account_id(), CURRENT_ACCOUNT);
    }

    #[test]
    fn four_fallback_stale_copies_outvote_three_preferred_current_copies() {
        let memory = TierMemory {
            regions: vec![
                (
                    ReadableRegion::classified(
                        0x1000,
                        URL.len() * 3,
                        RegionScanPriority::WritableAnonymous,
                    ),
                    [URL, URL, URL].concat(),
                ),
                (
                    ReadableRegion::classified(
                        0x3000,
                        STALE_URL.len() * 4,
                        RegionScanPriority::FileBacked,
                    ),
                    [STALE_URL, STALE_URL, STALE_URL, STALE_URL].concat(),
                ),
            ],
        };

        let authorization = super::AuthorizationScanner::new(4096)
            .scan_with_policy(&memory, &GameProcess::new(7), tier_policy())
            .unwrap();

        assert_eq!(authorization.account_id(), "ffeeddccbbaa998877665544");
    }

    struct SparseRangeMemory {
        len: usize,
        candidate_offset: usize,
        candidate: Vec<u8>,
    }

    impl MemoryReader for SparseRangeMemory {
        fn readable_regions(
            &self,
            _process: &GameProcess,
        ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
            Ok(vec![ReadableRegion::classified(
                0x10_0000,
                self.len,
                RegionScanPriority::FileBacked,
            )])
        }

        fn read_at(
            &self,
            _process: &GameProcess,
            address: u64,
            buffer: &mut [u8],
        ) -> Result<usize, AcquisitionError> {
            let read_start = usize::try_from(address - 0x10_0000).unwrap();
            let read_end = read_start + buffer.len();
            let candidate_end = self.candidate_offset + self.candidate.len();
            buffer.fill(0);
            let overlap_start = read_start.max(self.candidate_offset);
            let overlap_end = read_end.min(candidate_end);
            if overlap_start < overlap_end {
                let source_start = overlap_start - self.candidate_offset;
                let destination_start = overlap_start - read_start;
                let len = overlap_end - overlap_start;
                buffer[destination_start..destination_start + len]
                    .copy_from_slice(&self.candidate[source_start..source_start + len]);
            }
            Ok(buffer.len())
        }
    }

    fn sparse_policy(fallback_bytes: usize) -> ScanPolicy {
        ScanPolicy {
            preferred_bytes: 0,
            fallback_bytes,
            max_preferred_region_bytes: 0,
            fallback_sample_bytes: 4 * 1024 * 1024,
        }
    }

    #[test]
    fn fallback_samples_beyond_the_first_four_mebibytes() {
        let candidate = [URL, URL, URL].concat();
        let memory = SparseRangeMemory {
            len: 20 * 1024 * 1024,
            candidate_offset: 5 * 1024 * 1024,
            candidate,
        };

        assert!(
            super::AuthorizationScanner::new(1024 * 1024)
                .scan_with_policy(
                    &memory,
                    &GameProcess::new(7),
                    sparse_policy(16 * 1024 * 1024),
                )
                .is_ok()
        );
    }

    #[test]
    fn fallback_samples_near_the_tail_of_a_large_region() {
        let candidate = [URL, URL, URL].concat();
        let len = 20 * 1024 * 1024;
        let memory = SparseRangeMemory {
            len,
            candidate_offset: len - candidate.len() - 128,
            candidate,
        };

        assert!(
            super::AuthorizationScanner::new(1024 * 1024)
                .scan_with_policy(
                    &memory,
                    &GameProcess::new(7),
                    sparse_policy(12 * 1024 * 1024),
                )
                .is_ok()
        );
    }

    fn login_bytes(account: &str, nonce: &str) -> Vec<u8> {
        format!(r#"{{"id":"{account}","Nonce":{nonce}}}"#).into_bytes()
    }

    fn url_bytes(account: &str, nonce: &str) -> Vec<u8> {
        format!(r#"?accountId={account}&nonce={nonce}&ct=synthetic"#).into_bytes()
    }

    fn record_pair(
        candidates: &mut CandidateAccumulator,
        rank: CandidateRank,
        account: &str,
        nonce: &str,
        location: u64,
    ) {
        candidates.record(Candidate {
            rank,
            authorization: InventoryAuthorization::from_zeroizing(
                Zeroizing::new(account.to_owned()),
                Zeroizing::new(nonce.to_owned()),
            ),
            location,
        });
    }

    #[test]
    fn agreement_finds_the_pair_present_in_both_ranks() {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates_at(
            &url_bytes(CURRENT_ACCOUNT, "123456789012345678"),
            0,
            &mut candidates,
        );
        collect_candidates_at(
            &login_bytes(CURRENT_ACCOUNT, "123456789012345678"),
            4096,
            &mut candidates,
        );

        let agreed = super::cross_rank_agreement(&candidates).unwrap();
        assert_eq!(agreed.account_id(), CURRENT_ACCOUNT);
        assert_eq!(agreed.nonce(), "123456789012345678");
    }

    #[test]
    fn agreement_rejects_same_account_with_different_nonces() {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates_at(
            &url_bytes(CURRENT_ACCOUNT, "123456789012345678"),
            0,
            &mut candidates,
        );
        collect_candidates_at(
            &login_bytes(CURRENT_ACCOUNT, "987654321012345678"),
            4096,
            &mut candidates,
        );

        assert!(super::cross_rank_agreement(&candidates).is_none());
    }

    #[test]
    fn agreement_rejects_different_accounts() {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates_at(
            &url_bytes(CURRENT_ACCOUNT, "123456789012345678"),
            0,
            &mut candidates,
        );
        collect_candidates_at(
            &login_bytes("ffeeddccbbaa998877665544", "123456789012345678"),
            4096,
            &mut candidates,
        );

        assert!(super::cross_rank_agreement(&candidates).is_none());
    }

    #[test]
    fn covered_single_url_copy_selects() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );

        let selected =
            super::select_with_coverage(candidates, super::Coverage::complete()).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    #[test]
    fn covered_two_copy_singleton_selects() {
        let mut candidates = CandidateAccumulator::default();
        for location in [0, 1] {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                CURRENT_ACCOUNT,
                "123456789012345678",
                location,
            );
        }

        let selected =
            super::select_with_coverage(candidates, super::Coverage::complete()).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
    }

    #[test]
    fn truncated_singleton_stays_unconfirmed() {
        // A partial scan cannot promote a lone pair.
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );

        assert!(matches!(
            super::select_with_coverage(
                candidates,
                super::Coverage {
                    complete: false,
                    skipped_bytes: 0
                },
            ),
            Err(AcquisitionError::AuthorizationUnconfirmed)
        ));
    }

    #[test]
    fn skipped_bytes_keep_singleton_unconfirmed() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );

        assert!(matches!(
            super::select_with_coverage(
                candidates,
                super::Coverage {
                    complete: true,
                    skipped_bytes: 1024
                },
            ),
            Err(AcquisitionError::AuthorizationUnconfirmed)
        ));
    }

    #[test]
    fn covered_two_accounts_stay_ambiguous() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            "ffeeddccbbaa998877665544",
            "123456789012345678",
            1,
        );

        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn overflowed_candidates_stay_ambiguous() {
        let mut candidates = CandidateAccumulator::default();
        for index in 0..9_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                &format!("{index:024x}"),
                &format!("{}", index + 100_000),
                index,
            );
        }

        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn covered_empty_scan_is_not_found() {
        assert!(matches!(
            super::select_with_coverage(
                CandidateAccumulator::default(),
                super::Coverage::complete()
            ),
            Err(AcquisitionError::AuthorizationNotFound)
        ));
    }

    #[test]
    fn stale_mix_resolves_to_the_login_confirmed_nonce() {
        let mut candidates = CandidateAccumulator::default();
        for location in [0, 1] {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                CURRENT_ACCOUNT,
                "123456789012345670",
                location,
            );
        }
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            2,
        );
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            CURRENT_ACCOUNT,
            "123456789012345678",
            4096,
        );

        let selected =
            super::select_with_coverage(candidates, super::Coverage::complete()).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    fn single_region_policy(fallback_bytes: usize) -> ScanPolicy {
        ScanPolicy {
            preferred_bytes: 4096,
            fallback_bytes,
            max_preferred_region_bytes: 4096,
            fallback_sample_bytes: 4096,
        }
    }

    fn file_backed_memory(bytes: Vec<u8>) -> TierMemory {
        TierMemory {
            regions: vec![(
                ReadableRegion::classified(0x1000, bytes.len(), RegionScanPriority::FileBacked),
                bytes,
            )],
        }
    }

    #[test]
    fn rescan_conflict_collapses_to_newer_nonce() {
        let stale = url_bytes(CURRENT_ACCOUNT, "123456789012345670");
        let current = url_bytes(CURRENT_ACCOUNT, "123456789012345678");
        let mut bytes = vec![0_u8; 12_288];
        for (offset, copy) in [(0, &stale), (256, &stale), (512, &stale), (8192, &current)] {
            bytes[offset..offset + copy.len()].copy_from_slice(copy);
        }
        let authorization = super::AuthorizationScanner::new(4096)
            .scan_with_policy(
                &file_backed_memory(bytes),
                &GameProcess::new(7),
                single_region_policy(4096),
            )
            .unwrap();
        assert_eq!(authorization.account_id(), CURRENT_ACCOUNT);
        assert_eq!(authorization.nonce(), "123456789012345678");
    }

    #[test]
    fn nine_same_account_overflow_refuses() {
        let mut candidates = CandidateAccumulator::default();
        for index in 0..9_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                CURRENT_ACCOUNT,
                &format!("{}", 100_000 + index),
                index,
            );
        }
        assert!(candidates.url.overflowed);
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn recomputed_coverage_promotes_lone_pair() {
        let single = url_bytes(CURRENT_ACCOUNT, "123456789012345678");
        let mut bytes = vec![0_u8; 8192];
        bytes[..single.len()].copy_from_slice(&single);
        let selected = super::AuthorizationScanner::new(4096)
            .scan_with_policy(
                &file_backed_memory(bytes),
                &GameProcess::new(7),
                single_region_policy(4096),
            )
            .unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    #[test]
    fn skipped_singleton_stays_unconfirmed() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );
        assert!(matches!(
            super::select_with_coverage(
                candidates,
                super::Coverage {
                    complete: true,
                    skipped_bytes: 1
                },
            ),
            Err(AcquisitionError::AuthorizationUnconfirmed)
        ));
    }

    #[test]
    fn sightings_elect_twenty_over_sixteen() {
        let mut candidates = CandidateAccumulator::default();
        for location in 0..20_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                CURRENT_ACCOUNT,
                "123456789012345678",
                location,
            );
        }
        for location in 0..16_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                "ffeeddccbbaa998877665544",
                "123456789012345678",
                1000 + location,
            );
        }
        let selected =
            super::select_with_coverage(candidates, super::Coverage::complete()).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
    }

    #[test]
    fn same_account_cross_rank_singleton_contradiction_refuses() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            CURRENT_ACCOUNT,
            "987654321012345678",
            4096,
        );
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn cross_rank_different_accounts_still_select() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            "ffeeddccbbaa998877665544",
            "123456789012345678",
            4096,
        );
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn confident_url_yielding_to_a_different_agreed_pair_refuses() {
        let mut candidates = CandidateAccumulator::default();
        for location in 0..3_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                CURRENT_ACCOUNT,
                "123456789012345678",
                location,
            );
        }
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            "ffeeddccbbaa998877665544",
            "987654321012345678",
            3,
        );
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            "ffeeddccbbaa998877665544",
            "987654321012345678",
            4096,
        );
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn url_singleton_with_login_overflow_refuses() {
        let mut candidates = CandidateAccumulator::default();
        record_pair(
            &mut candidates,
            CandidateRank::UrlEncoded,
            CURRENT_ACCOUNT,
            "123456789012345678",
            0,
        );
        for index in 0..9_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::LoginResponse,
                &format!("{index:024x}"),
                &format!("{}", index + 100_000),
                4096 + index,
            );
        }
        assert!(candidates.login.overflowed);
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn login_singleton_with_url_overflow_refuses() {
        let mut candidates = CandidateAccumulator::default();
        for index in 0..9_u64 {
            record_pair(
                &mut candidates,
                CandidateRank::UrlEncoded,
                &format!("{index:024x}"),
                &format!("{}", index + 100_000),
                index,
            );
        }
        record_pair(
            &mut candidates,
            CandidateRank::LoginResponse,
            CURRENT_ACCOUNT,
            "123456789012345678",
            4096,
        );
        assert!(candidates.url.overflowed);
        assert!(matches!(
            super::select_with_coverage(candidates, super::Coverage::complete()),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    // The login answer as the game has given it since its December 2026 update: `"Nonce"` first,
    // the account's id some 700 bytes after it, no brace in between. All values made up.
    const OTHER_ACCOUNT: &str = "ffeeddccbbaa998877665544";

    fn nonce_first_answer(account: &str, nonce: &str, gap: usize) -> Vec<u8> {
        format!(
            r#"{{"DisplayName":"ExamplePlayer","Nonce":{nonce},"BuildLabel":"synthetic","Pad":"{}","id":"{account}","Rest":"synthetic"}}"#,
            "x".repeat(gap)
        )
        .into_bytes()
    }

    fn login_pairs(bytes: &[u8]) -> Vec<(String, String)> {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates(bytes, &mut candidates);
        candidates
            .login
            .candidates
            .iter()
            .map(|candidate| {
                (
                    candidate.authorization.account_id().to_owned(),
                    candidate.authorization.nonce().to_owned(),
                )
            })
            .collect()
    }

    #[test]
    fn a_login_answer_with_the_nonce_first_is_found() {
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 700);
        let selected = select_candidate({
            let mut candidates = CandidateAccumulator::default();
            collect_candidates(&answer, &mut candidates);
            candidates
        })
        .unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    #[test]
    fn a_login_answer_with_the_id_first_is_still_found_once() {
        assert_eq!(
            login_pairs(&login_bytes(CURRENT_ACCOUNT, "123456789012345678")),
            vec![(CURRENT_ACCOUNT.to_owned(), "123456789012345678".to_owned())]
        );
    }

    #[test]
    fn the_nonce_first_answer_keeps_the_value_rules_and_the_distance() {
        // A quoted nonce, a nonce of four or of twenty-one digits, an id of 23 hex, an id past the
        // search distance: none is a pair.
        for answer in [
            br#"{"Nonce":"123456789012345678","id":"00112233445566778899aabb"}"#.to_vec(),
            br#"{"Nonce":1234,"id":"00112233445566778899aabb"}"#.to_vec(),
            br#"{"Nonce":123456789012345678901,"id":"00112233445566778899aabb"}"#.to_vec(),
            br#"{"Nonce":123456789012345678,"id":"00112233445566778899aab"}"#.to_vec(),
            nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 2048),
        ] {
            assert!(login_pairs(&answer).is_empty());
        }
        // Just inside the distance, the pair stands.
        assert_eq!(
            login_pairs(&nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 1950)).len(),
            1
        );
    }

    #[test]
    fn the_id_of_another_object_after_a_nonce_is_not_taken() {
        // The object with the nonce ends, or another one opens, before the id: no pair.
        let closed = br#"{"Nonce":123456789012345678,"BuildLabel":"synthetic"},{"id":"00112233445566778899aabb"}"#;
        let nested = br#"{"Nonce":123456789012345678,"Item":{"id":"00112233445566778899aabb"}}"#;
        assert!(login_pairs(closed).is_empty());
        assert!(login_pairs(nested).is_empty());
        // The object's own id, if not an account's, is not passed over for a later one.
        let own = br#"{"Nonce":123456789012345678,"id":"synthetic","Pad":"x","id":"00112233445566778899aabb"}"#;
        assert!(login_pairs(own).is_empty());
        // `"id"` as a value is not a key: the key after it is taken.
        let value = br#"{"Nonce":123456789012345678,"Kind":"id","id":"00112233445566778899aabb"}"#;
        assert_eq!(login_pairs(value).len(), 1);
    }

    #[test]
    fn another_objects_id_before_the_nonce_and_the_real_one_after_refuse() {
        // The id-first reading pairs the earlier object's id with this nonce; the nonce-first
        // reading pairs it with the real id. Two accounts for one nonce: neither is picked.
        let mut bytes = format!(r#"[{{"id":"{OTHER_ACCOUNT}","Kind":"synthetic"}},"#).into_bytes();
        bytes.extend_from_slice(&nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 700));
        let mut candidates = CandidateAccumulator::default();
        collect_candidates(&bytes, &mut candidates);
        assert_eq!(candidates.login.candidates.len(), 2);
        assert!(matches!(
            select_candidate(candidates),
            Err(AcquisitionError::AuthorizationAmbiguous)
        ));
    }

    #[test]
    fn two_nonce_first_answers_of_one_account_keep_the_newer_nonce() {
        let mut bytes = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345670", 700);
        bytes.extend_from_slice(&vec![0_u8; 4096]);
        bytes.extend_from_slice(&nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 760));
        let mut candidates = CandidateAccumulator::default();
        collect_candidates(&bytes, &mut candidates);
        let selected = select_candidate(candidates).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
    }

    fn writable_memory(bytes: Vec<u8>) -> TierMemory {
        TierMemory {
            regions: vec![(
                ReadableRegion::classified(
                    0x10_0000,
                    bytes.len(),
                    RegionScanPriority::WritableAnonymous,
                ),
                bytes,
            )],
        }
    }

    #[test]
    fn an_answer_cut_by_a_chunk_edge_is_read_whole_in_either_order() {
        const CHUNK: usize = 4096;
        for answer in [
            nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 2000),
            login_bytes(CURRENT_ACCOUNT, "123456789012345678"),
        ] {
            for start in (CHUNK - answer.len()..CHUNK).step_by(61) {
                let mut bytes = vec![0_u8; 4 * CHUNK];
                bytes[start..start + answer.len()].copy_from_slice(&answer);
                let selected = super::AuthorizationScanner::new(CHUNK)
                    .scan(&writable_memory(bytes), &GameProcess::new(7))
                    .unwrap_or_else(|error| panic!("answer at {start}: {error}"));
                assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
            }
        }
    }

    #[test]
    fn an_answer_across_a_sample_seam_is_read_whole() {
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 2000);
        for start in (8192 - answer.len()..8192).step_by(97) {
            let mut bytes = vec![0_u8; 16_384];
            bytes[start..start + answer.len()].copy_from_slice(&answer);
            let selected = super::AuthorizationScanner::new(4096)
                .scan_with_policy(
                    &file_backed_memory(bytes),
                    &GameProcess::new(7),
                    single_region_policy(4096),
                )
                .unwrap_or_else(|error| panic!("answer at {start}: {error}"));
            assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        }
    }

    /// Regions whose bytes in `hole` (offsets within the region) cannot be read: a read that
    /// starts in it returns nothing and one that runs into it stops at its edge, as procfs does.
    /// The pages at the addresses in `guards` answer as guard pages.
    struct HoleMemory {
        regions: Vec<(ReadableRegion, Vec<u8>, std::ops::Range<usize>)>,
        reads: std::cell::Cell<usize>,
        guards: Vec<u64>,
        guard_asks: std::cell::RefCell<Vec<u64>>,
    }

    impl HoleMemory {
        fn new(regions: Vec<(ReadableRegion, Vec<u8>, std::ops::Range<usize>)>) -> Self {
            Self {
                regions,
                reads: std::cell::Cell::new(0),
                guards: Vec::new(),
                guard_asks: std::cell::RefCell::new(Vec::new()),
            }
        }

        fn with_guards(mut self, guards: impl IntoIterator<Item = u64>) -> Self {
            self.guards = guards.into_iter().collect();
            self
        }
    }

    impl MemoryReader for HoleMemory {
        fn readable_regions(
            &self,
            _process: &GameProcess,
        ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
            Ok(self.regions.iter().map(|(region, _, _)| *region).collect())
        }

        fn read_at(
            &self,
            _process: &GameProcess,
            address: u64,
            buffer: &mut [u8],
        ) -> Result<usize, AcquisitionError> {
            self.reads.set(self.reads.get() + 1);
            let (region, bytes, hole) = self
                .regions
                .iter()
                .find(|(region, _, _)| {
                    address >= region.start()
                        && address < region.start() + u64::try_from(region.len()).unwrap()
                })
                .unwrap();
            let offset = usize::try_from(address - region.start()).unwrap();
            if hole.contains(&offset) {
                return Ok(0);
            }
            let mut end = (offset + buffer.len()).min(region.len());
            if offset < hole.start {
                end = end.min(hole.start);
            }
            buffer.fill(0);
            let have = bytes.len().clamp(offset, end);
            buffer[..have - offset].copy_from_slice(&bytes[offset..have]);
            Ok(end - offset)
        }

        fn guard_page(&self, _process: &GameProcess, address: u64) -> bool {
            self.guard_asks.borrow_mut().push(address);
            self.guards.contains(&(address - address % 4096))
        }
    }

    fn scan_holes(memory: &HoleMemory) -> Result<InventoryAuthorization, AcquisitionError> {
        super::AuthorizationScanner::new(64 * 1024).scan(memory, &GameProcess::new(7))
    }

    #[test]
    fn a_pair_past_an_unreadable_page_is_still_read() {
        // Three copies after a one-page hole near the start: before, the rest of the range was
        // dropped at the hole and nothing was found.
        let mut bytes = vec![0_u8; 256 * 1024];
        for copy in 0..3 {
            let at = 100_000 + copy * 1000;
            bytes[at..at + URL.len()].copy_from_slice(URL);
        }
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, bytes.len(), RegionScanPriority::WritableAnonymous),
            bytes,
            8192..12_288,
        )]);
        let selected = scan_holes(&memory).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
    }

    #[test]
    fn nothing_is_joined_across_an_unreadable_page() {
        // The account ends right at the hole and the nonce starts right after it: no pair.
        let mut bytes = vec![0_u8; 64 * 1024];
        let head = format!("?accountId={CURRENT_ACCOUNT}");
        let tail = b"&nonce=123456789012345678&ct=synthetic";
        bytes[8192 - head.len()..8192].copy_from_slice(head.as_bytes());
        bytes[12_288..12_288 + tail.len()].copy_from_slice(tail);
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, bytes.len(), RegionScanPriority::WritableAnonymous),
            bytes,
            8192..12_288,
        )]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationNotFound
        );
    }

    #[test]
    fn a_large_unreadable_range_costs_few_reads() {
        let len = 64 * 1024 * 1024;
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, len, RegionScanPriority::WritableAnonymous),
            Vec::new(),
            0..len,
        )]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationNotFound
        );
        // About log2(64 MiB / 4 KiB) for the whole range, and as many again for the fallback's
        // seam rereads; one read per page would be 16 384.
        assert!(memory.reads.get() < 200, "{} reads", memory.reads.get());
    }

    fn lone_answer_with_an_unreadable_region(unreadable: ReadableRegion) -> HoleMemory {
        let mut bytes = vec![0_u8; 64 * 1024];
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 740);
        bytes[5000..5000 + answer.len()].copy_from_slice(&answer);
        let len = unreadable.len();
        HoleMemory::new(vec![
            (
                ReadableRegion::classified(
                    0x10_0000,
                    bytes.len(),
                    RegionScanPriority::WritableAnonymous,
                ),
                bytes,
                0..0,
            ),
            (unreadable, Vec::new(), 0..len),
        ])
    }

    #[test]
    fn a_lone_pair_stands_beside_an_unreadable_inert_mapping() {
        for unreadable in [
            ReadableRegion::classified(0x80_0000, 1 << 20, RegionScanPriority::FileBacked),
            ReadableRegion::classified(0x80_0000, 1 << 20, RegionScanPriority::WritablePrivateFileBacked),
        ] {
            let selected =
                scan_holes(&lone_answer_with_an_unreadable_region(unreadable.marked_inert()))
                    .unwrap();
            assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
            assert_eq!(selected.nonce(), "123456789012345678");
        }
    }

    #[test]
    fn a_lone_pair_beside_any_other_unreadable_mapping_stays_unconfirmed() {
        for priority in [
            RegionScanPriority::WritableAnonymous,
            RegionScanPriority::WritablePrivateFileBacked,
            RegionScanPriority::Anonymous,
            RegionScanPriority::FileBacked,
        ] {
            let unreadable = ReadableRegion::classified(0x80_0000, 1 << 20, priority);
            assert_eq!(
                scan_holes(&lone_answer_with_an_unreadable_region(unreadable)).unwrap_err(),
                AcquisitionError::AuthorizationUnconfirmed
            );
        }
    }

    #[test]
    fn a_lone_pair_with_a_hole_in_its_own_writable_mapping_stays_unconfirmed() {
        let mut bytes = vec![0_u8; 64 * 1024];
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 740);
        bytes[20_000..20_000 + answer.len()].copy_from_slice(&answer);
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, bytes.len(), RegionScanPriority::WritableAnonymous),
            bytes,
            40_960..45_056,
        )]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationUnconfirmed
        );
    }

    #[test]
    fn holes_are_counted_by_kind_and_place_only() {
        let mut holes = super::HoleTally::default();
        let writable =
            ReadableRegion::classified(0x1000, 1 << 20, RegionScanPriority::WritableAnonymous);
        let device = ReadableRegion::classified(0x20_0000, 1 << 20, RegionScanPriority::FileBacked)
            .marked_inert();
        holes.record(writable, false, true, 4096);
        holes.record(writable, false, false, 8192);
        holes.record(device, true, true, 1 << 20);
        holes.record_guard(true, 4096);
        holes.record_guard(false, 4096);
        holes.record_guard(false, 4096);
        assert_eq!(
            holes.to_string(),
            "zero_reads=wa:0/1/12288,wf:0/0/0,an:0/0/0,fb:0/0/0,inert:1/0/1048576,guard:1/2/12288"
        );
    }

    #[test]
    fn the_nonce_first_look_stops_at_a_nul() {
        // A nonce at the end of one block, another object's id in the next: no pair.
        let mut bytes = br#"{"DisplayName":"ExamplePlayer","Nonce":123456789012345678"#.to_vec();
        bytes.extend_from_slice(&[0_u8; 64]);
        bytes.extend_from_slice(format!(r#""id":"{OTHER_ACCOUNT}","Kind":"synthetic""#).as_bytes());
        assert!(login_pairs(&bytes).is_empty());
    }

    #[test]
    fn the_id_first_look_stops_at_a_nul() {
        let mut bytes = format!(r#"{{"id":"{CURRENT_ACCOUNT}","Kind":"synthetic""#).into_bytes();
        bytes.extend_from_slice(&[0_u8; 64]);
        bytes.extend_from_slice(br#""Nonce":123456789012345678,"Kind":"synthetic"}"#);
        assert!(login_pairs(&bytes).is_empty());
    }

    fn answer_then_a_larger_nonce() -> Vec<u8> {
        let mut bytes = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345670", 700);
        bytes.extend_from_slice(br#",{"Nonce":123456789012345679,"Kind":"synthetic"}"#);
        bytes
    }

    #[test]
    fn an_id_paired_with_its_own_nonce_is_not_paired_with_a_later_one() {
        let bytes = answer_then_a_larger_nonce();
        assert_eq!(
            login_pairs(&bytes),
            vec![(CURRENT_ACCOUNT.to_owned(), "123456789012345670".to_owned())]
        );
    }

    #[test]
    fn a_later_nonce_read_first_from_a_claimed_id_is_dropped() {
        // A read that starts between the nonce and the id pairs the id with the later nonce;
        // a read of the whole answer then claims that id, and the earlier pair goes.
        let bytes = answer_then_a_larger_nonce();
        let id_at = bytes
            .windows(super::LOGIN_ID_MARKER.len())
            .position(|window| window == super::LOGIN_ID_MARKER)
            .unwrap();
        let mut candidates = CandidateAccumulator::default();
        collect_candidates_at(&bytes[id_at..], id_at as u64, &mut candidates);
        assert_eq!(candidates.login.candidates.len(), 1);
        collect_candidates_at(&bytes, 0, &mut candidates);
        let selected = select_candidate(candidates).unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345670");
    }

    #[test]
    fn a_first_id_key_that_is_not_a_string_ends_the_nonce_first_look() {
        for own in ["null", "123", "true", "{\"oid\":\"synthetic\"}"] {
            let bytes = format!(
                r#"{{"Nonce":123456789012345678,"id":{own},"Pad":"x","id":"{CURRENT_ACCOUNT}"}}"#
            );
            assert!(login_pairs(bytes.as_bytes()).is_empty(), "{own}");
        }
    }

    #[test]
    fn an_escaped_id_inside_a_string_is_not_a_key() {
        let bytes = format!(
            r#"{{"Nonce":123456789012345678,"Text":"\"id\":\"{CURRENT_ACCOUNT}\"","Kind":"synthetic"}}"#
        );
        assert!(login_pairs(bytes.as_bytes()).is_empty());
    }

    #[test]
    fn a_second_pair_behind_a_hole_in_an_inert_mapping_is_still_read() {
        // The inert mapping's hole costs no coverage, but the bytes after it are read: the other
        // account's answer there makes the lone pair ambiguous.
        let mut inert_bytes = vec![0_u8; 64 * 1024];
        let other = nonce_first_answer(OTHER_ACCOUNT, "123456789012345678", 700);
        inert_bytes[20_000..20_000 + other.len()].copy_from_slice(&other);
        let mut memory =
            lone_answer_with_an_unreadable_region(ReadableRegion::classified(0, 0, RegionScanPriority::FileBacked));
        memory.regions[1] = (
            ReadableRegion::classified(0x80_0000, inert_bytes.len(), RegionScanPriority::FileBacked)
                .marked_inert(),
            inert_bytes,
            4096..8192,
        );
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationAmbiguous
        );
    }

    #[test]
    fn a_pair_stepped_over_after_a_hole_leaves_the_lone_pair_unconfirmed() {
        // Holes at 8 KiB, 12 KiB and 16 KiB; the third step doubles to 8 KiB and passes over
        // the readable 20-24 KiB, where another account's answer stands. Never picked: the
        // stepped-over bytes count as skipped.
        let mut bytes = vec![0_u8; 64 * 1024];
        let other = nonce_first_answer(OTHER_ACCOUNT, "123456789012345678", 700);
        bytes[21_000..21_000 + other.len()].copy_from_slice(&other);
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 740);
        bytes[30_000..30_000 + answer.len()].copy_from_slice(&answer);
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, bytes.len(), RegionScanPriority::WritableAnonymous),
            bytes,
            8192..20_480,
        )]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationUnconfirmed
        );
    }

    /// Two writable mappings like thread stacks: a guard page at the first one's lowest page and
    /// one inside the second; the lone answer stands in the first, above its guard page.
    fn lone_answer_beside_guard_pages() -> HoleMemory {
        let mut stack = vec![0_u8; 64 * 1024];
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 740);
        stack[20_000..20_000 + answer.len()].copy_from_slice(&answer);
        HoleMemory::new(vec![
            (
                ReadableRegion::classified(0x10_0000, stack.len(), RegionScanPriority::WritableAnonymous),
                stack,
                0..4096,
            ),
            (
                ReadableRegion::classified(0x20_0000, 64 * 1024, RegionScanPriority::WritableAnonymous),
                vec![0_u8; 64 * 1024],
                32_768..36_864,
            ),
        ])
        .with_guards([0x10_0000, 0x20_0000 + 32_768])
    }

    #[test]
    fn a_lone_pair_stands_beside_guard_pages() {
        let memory = lone_answer_beside_guard_pages();
        // Through a reference, as the app hands the reader over: the question must reach it.
        let by_reference: &HoleMemory = &memory;
        let selected = super::AuthorizationScanner::new(64 * 1024)
            .scan(&by_reference, &GameProcess::new(7))
            .unwrap();
        assert_eq!(selected.account_id(), CURRENT_ACCOUNT);
        assert_eq!(selected.nonce(), "123456789012345678");
        let mut asked = memory.guard_asks.borrow().clone();
        asked.sort_unstable();
        asked.dedup();
        assert_eq!(asked, vec![0x10_0000, 0x20_0000 + 32_768]);
    }

    #[test]
    fn without_the_guard_answer_the_same_holes_leave_the_lone_pair_unconfirmed() {
        let memory = lone_answer_beside_guard_pages().with_guards([]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationUnconfirmed
        );
    }

    #[test]
    fn a_lone_pair_beside_guard_pages_and_any_other_hole_stays_unconfirmed() {
        for priority in [
            RegionScanPriority::WritableAnonymous,
            RegionScanPriority::WritablePrivateFileBacked,
            RegionScanPriority::Anonymous,
            RegionScanPriority::FileBacked,
        ] {
            let mut memory = lone_answer_beside_guard_pages();
            memory.regions.push((
                ReadableRegion::classified(0x80_0000, 64 * 1024, priority),
                vec![0_u8; 64 * 1024],
                8192..12_288,
            ));
            assert_eq!(
                scan_holes(&memory).unwrap_err(),
                AcquisitionError::AuthorizationUnconfirmed
            );
        }
    }

    #[test]
    fn a_hole_of_a_guard_page_then_an_unguarded_page_stays_unconfirmed() {
        let mut memory = lone_answer_beside_guard_pages();
        // The second mapping's hole grows by a page that is not a guard page.
        memory.regions[1].2 = 32_768..40_960;
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationUnconfirmed
        );
    }

    #[test]
    fn guard_pages_are_passed_one_at_a_time() {
        // As in `a_pair_stepped_over_after_a_hole_leaves_the_lone_pair_unconfirmed`, but the
        // three unreadable pages are guard pages: each is asked about and passed alone, so the
        // other account's answer just after them is read rather than stepped over.
        let mut bytes = vec![0_u8; 64 * 1024];
        let other = nonce_first_answer(OTHER_ACCOUNT, "123456789012345678", 700);
        bytes[21_000..21_000 + other.len()].copy_from_slice(&other);
        let answer = nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 740);
        bytes[30_000..30_000 + answer.len()].copy_from_slice(&answer);
        let memory = HoleMemory::new(vec![(
            ReadableRegion::classified(0x10_0000, bytes.len(), RegionScanPriority::WritableAnonymous),
            bytes,
            8192..20_480,
        )])
        .with_guards([0x10_0000 + 8192, 0x10_0000 + 12_288, 0x10_0000 + 16_384]);
        assert_eq!(
            scan_holes(&memory).unwrap_err(),
            AcquisitionError::AuthorizationAmbiguous
        );
        let mut asked = memory.guard_asks.borrow().clone();
        asked.sort_unstable();
        asked.dedup();
        assert_eq!(
            asked,
            vec![0x10_0000 + 8192, 0x10_0000 + 12_288, 0x10_0000 + 16_384]
        );
    }

    #[test]
    fn an_inert_mapping_is_not_asked_about_guard_pages() {
        let memory = lone_answer_with_an_unreadable_region(
            ReadableRegion::classified(0x80_0000, 1 << 20, RegionScanPriority::FileBacked).marked_inert(),
        );
        assert_eq!(scan_holes(&memory).unwrap().account_id(), CURRENT_ACCOUNT);
        assert!(memory.guard_asks.borrow().is_empty());
    }

    #[test]
    fn the_counts_line_holds_no_id_and_no_nonce() {
        let mut candidates = CandidateAccumulator::default();
        collect_candidates(
            &nonce_first_answer(CURRENT_ACCOUNT, "123456789012345678", 700),
            &mut candidates,
        );
        collect_candidates(&url_bytes(OTHER_ACCOUNT, "876543210987654321"), &mut candidates);
        let mut holes = super::HoleTally::default();
        holes.record(
            ReadableRegion::classified(0x1000, 1 << 20, RegionScanPriority::WritableAnonymous),
            true,
            true,
            4096,
        );
        let line = super::candidates_line(3, 4096, true, &candidates, &holes);
        assert_eq!(
            line,
            "[authorization] regions=3 sampled_bytes=4096 exhaustive=true url_pairs=1 url_max_copies=1 url_overflowed=false login_pairs=1 login_overflowed=false zero_reads=wa:1/0/4096,wf:0/0/0,an:0/0/0,fb:0/0/0,inert:0/0/0,guard:0/0/0"
        );
        for secret in [CURRENT_ACCOUNT, OTHER_ACCOUNT, "123456789012345678", "876543210987654321"] {
            assert!(!line.contains(secret));
        }
    }

    #[test]
    fn the_last_counts_line_is_kept_for_the_status() {
        super::trace_scan("[authorization] regions=1 sampled_bytes=2");
        // Another test's scan can log after this one: a counts line is there either way.
        let last = super::last_scan_line().expect("kept");
        assert!(last.starts_with("[authorization] regions="), "{last}");
    }
}
