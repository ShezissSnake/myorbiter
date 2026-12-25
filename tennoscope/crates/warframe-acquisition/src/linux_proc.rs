use std::{
    cmp::Reverse,
    collections::HashMap,
    fs::{self, File},
    io::{self, IoSliceMut},
    os::unix::fs::FileExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use nix::{
    sys::uio::{RemoteIoVec, process_vm_readv},
    unistd::Pid,
};

use crate::{
    AcquisitionError, GameProcess, MemoryReader, MemorySnapshotRegion, ProcessDiscovery,
    ReadableRegion, RegionScanPriority,
};

const FULL_PROCESS_NAME: &str = "Warframe.x64.exe";
const WINE_PROCESS_NAME: &str = "Warframe.x64.ex";
/// The launcher is a CEF/Chromium app; every one of its subprocesses maps this file and carries a
/// `Cr*`-prefixed `comm` (Chromium's own subprocess-naming convention), which is what
/// `launcher_present` uses to skip everything else before paying for a `maps` read.
const LAUNCHER_PROCESS_NAME: &str = "Launcher.exe";
const PAGE_SIZE: u64 = 4096;
const PAGEMAP_PRESENT: u64 = 1 << 63;
const PAGEMAP_SOFT_DIRTY: u64 = 1 << 55;
/// Set for a page of a guard region (`madvise(MADV_GUARD_INSTALL)`); kernels without guard
/// regions leave the bit zero.
const PAGEMAP_GUARD_REGION: u64 = 1 << 58;

/// Linux and Proton process access backed by procfs.
///
/// The alternate root constructor exists so tests can exercise discovery and
/// memory behavior without touching a real process.
pub struct LinuxProc {
    root: PathBuf,
    memory_files: Mutex<HashMap<GameProcess, Arc<File>>>,
    /// The process (pid and start time) whose `maps` last showed the game executable. The
    /// monitor discovers every tick; once a process is confirmed, later ticks check its `comm`
    /// and start time only, instead of reading the game's whole `maps` again (thousands of lines
    /// under Proton, built by the kernel under the game's memory lock).
    confirmed: Mutex<Option<(u32, u64)>>,
}

impl LinuxProc {
    pub fn new() -> Self {
        Self::at("/proc")
    }

    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            memory_files: Mutex::new(HashMap::new()),
            confirmed: Mutex::new(None),
        }
    }

    fn process_file(&self, pid: u32, name: &str) -> PathBuf {
        self.root.join(pid.to_string()).join(name)
    }

    fn start_time(&self, pid: u32) -> Result<u64, AcquisitionError> {
        let stat = fs::read_to_string(self.process_file(pid, "stat"))
            .map_err(|error| classify_io(pid, error))?;
        parse_start_time(&stat).ok_or(AcquisitionError::ProcessDiscoveryFailed)
    }

    fn validate_identity(&self, process: &GameProcess) -> Result<(), AcquisitionError> {
        let Some(expected) = process.start_time_ticks() else {
            return Ok(());
        };
        match self.start_time(process.pid()) {
            Ok(actual) if actual == expected => Ok(()),
            Ok(_) | Err(AcquisitionError::ProcessExited { .. }) => {
                Err(AcquisitionError::ProcessExited { pid: process.pid() })
            }
            Err(error) => Err(error),
        }
    }

    fn memory_file(&self, process: &GameProcess) -> Result<Arc<File>, AcquisitionError> {
        if process.start_time_ticks().is_none() {
            self.validate_identity(process)?;
            return File::open(self.process_file(process.pid(), "mem"))
                .map(Arc::new)
                .map_err(|error| classify_io(process.pid(), error));
        }
        let mut files = self
            .memory_files
            .lock()
            .map_err(|_| AcquisitionError::MemoryReadFailed { pid: process.pid() })?;
        if let Some(file) = files.get(process) {
            return Ok(Arc::clone(file));
        }

        self.validate_identity(process)?;
        let file = Arc::new(
            File::open(self.process_file(process.pid(), "mem"))
                .map_err(|error| classify_io(process.pid(), error))?,
        );
        self.validate_identity(process)?;
        files.insert(*process, Arc::clone(&file));
        Ok(file)
    }
}

impl Default for LinuxProc {
    fn default() -> Self {
        Self::new()
    }
}

impl ProcessDiscovery for LinuxProc {
    fn discover(&self) -> Result<Option<GameProcess>, AcquisitionError> {
        let entries =
            fs::read_dir(&self.root).map_err(|_| AcquisitionError::ProcessDiscoveryFailed)?;
        let confirmed = *self
            .confirmed
            .lock()
            .map_err(|_| AcquisitionError::ProcessDiscoveryFailed)?;
        let mut candidates = Vec::new();

        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|name| name.parse::<u32>().ok())
            else {
                continue;
            };
            let Ok(comm) = fs::read_to_string(self.process_file(pid, "comm")) else {
                continue;
            };
            let comm = comm.trim_end();
            let priority = match comm {
                FULL_PROCESS_NAME => 2_u8,
                WINE_PROCESS_NAME => 1_u8,
                _ => continue,
            };
            let start_time = match self.start_time(pid) {
                Ok(start_time) => start_time,
                Err(AcquisitionError::ProcessExited { .. }) => continue,
                Err(AcquisitionError::MemoryPermissionDenied { .. }) => {
                    return Err(AcquisitionError::MemoryPermissionDenied { pid });
                }
                Err(_) => return Err(AcquisitionError::ProcessDiscoveryFailed),
            };
            // A pid is reused only by a new process, with a new start time, so the pair names
            // one process for its whole life.
            if confirmed == Some((pid, start_time)) {
                candidates.push((priority, pid, start_time));
                continue;
            }
            let maps = match fs::read_to_string(self.process_file(pid, "maps")) {
                Ok(maps) => maps,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
                    return Err(AcquisitionError::MemoryPermissionDenied { pid });
                }
                Err(_) => return Err(AcquisitionError::ProcessDiscoveryFailed),
            };
            let confirmed_start_time = match self.start_time(pid) {
                Ok(start_time) => start_time,
                Err(AcquisitionError::ProcessExited { .. }) => continue,
                Err(AcquisitionError::MemoryPermissionDenied { .. }) => {
                    return Err(AcquisitionError::MemoryPermissionDenied { pid });
                }
                Err(_) => return Err(AcquisitionError::ProcessDiscoveryFailed),
            };
            if start_time == confirmed_start_time && maps.lines().any(maps_game_executable) {
                candidates.push((priority, pid, start_time));
            }
        }

        candidates.sort_unstable_by_key(|&(priority, pid, start_time)| {
            (Reverse(priority), Reverse(start_time), pid)
        });
        let selected = candidates
            .first()
            .map(|&(_, pid, start_time)| GameProcess::identified(pid, start_time));
        *self
            .confirmed
            .lock()
            .map_err(|_| AcquisitionError::ProcessDiscoveryFailed)? = candidates
            .first()
            .map(|&(_, pid, start_time)| (pid, start_time));
        self.memory_files
            .lock()
            .map_err(|_| AcquisitionError::ProcessDiscoveryFailed)?
            .retain(|process, _| Some(*process) == selected);
        Ok(selected)
    }

    fn launcher_present(&self) -> bool {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return false;
        };
        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|name| name.parse::<u32>().ok())
            else {
                continue;
            };
            let Ok(comm) = fs::read_to_string(self.process_file(pid, "comm")) else {
                continue;
            };
            if !comm.trim_end().starts_with("Cr") {
                continue;
            }
            let Ok(maps) = fs::read_to_string(self.process_file(pid, "maps")) else {
                continue;
            };
            if maps
                .lines()
                .any(|line| maps_named_executable(line, LAUNCHER_PROCESS_NAME))
            {
                return true;
            }
        }
        false
    }
}

impl MemoryReader for LinuxProc {
    fn readable_regions(
        &self,
        process: &GameProcess,
    ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
        self.validate_identity(process)?;
        let path = self.process_file(process.pid(), "maps");
        let maps = fs::read_to_string(path).map_err(|error| classify_io(process.pid(), error))?;
        self.validate_identity(process)?;
        Ok(maps.lines().filter_map(parse_readable_region).collect())
    }

    fn read_at(
        &self,
        process: &GameProcess,
        address: u64,
        buffer: &mut [u8],
    ) -> Result<usize, AcquisitionError> {
        if buffer.is_empty() {
            self.validate_identity(process)?;
            return Ok(0);
        }
        let file = self.memory_file(process)?;
        match file.read_at(buffer, address) {
            Ok(read) => Ok(read),
            Err(error) if error.raw_os_error() == Some(libc::EIO) => {
                self.validate_identity(process)?;
                // Linux reports EIO for a page of a readable-looking mapping that cannot
                // actually be read through procfs (a guard page, a device's memory, a file
                // mapping past the file's end). Nothing read: the caller steps past the page.
                Ok(0)
            }
            Err(error) => Err(classify_io(process.pid(), error)),
        }
    }

    /// The page's entry in `pagemap` carries the guard-region bit and no present page. Any
    /// failure (the process gone or replaced, `pagemap` refused, a short read) answers `false`,
    /// so an unreadable page is then treated as any other. Pages are taken to be 4 KiB, which
    /// only x86-64 guarantees: on any other target the answer is always `false`.
    fn guard_page(&self, process: &GameProcess, address: u64) -> bool {
        if !cfg!(target_arch = "x86_64") {
            return false;
        }
        if self.validate_identity(process).is_err() {
            return false;
        }
        let Ok(pagemap) = File::open(self.process_file(process.pid(), "pagemap")) else {
            return false;
        };
        // The open file reads the process it was opened for; check that it is still the one asked.
        if self.validate_identity(process).is_err() {
            return false;
        }
        let Some(offset) = (address / PAGE_SIZE).checked_mul(8) else {
            return false;
        };
        let mut entry = [0_u8; 8];
        if pagemap.read_exact_at(&mut entry, offset).is_err() {
            return false;
        }
        pagemap_entry_is_guard(u64::from_le_bytes(entry))
    }

    fn recently_written_regions(
        &self,
        process: &GameProcess,
    ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
        self.validate_identity(process)?;
        let regions = self.readable_regions(process)?;
        let pagemap = File::open(self.process_file(process.pid(), "pagemap"))
            .map_err(|error| classify_io(process.pid(), error))?;
        let mut dirty = Vec::new();

        for region in regions
            .into_iter()
            .filter(|region| region.scan_priority() == RegionScanPriority::WritableAnonymous)
        {
            let first_page = region.start() / PAGE_SIZE;
            let page_count = region.len().div_ceil(PAGE_SIZE as usize);
            let mut entries = vec![0_u8; page_count.saturating_mul(8)];
            let read = pagemap
                .read_at(&mut entries, first_page.saturating_mul(8))
                .map_err(|error| classify_io(process.pid(), error))?;
            entries.truncate(read - (read % 8));

            let mut run_start = None::<usize>;
            for (page_index, bytes) in entries.chunks_exact(8).enumerate() {
                let entry = u64::from_le_bytes(bytes.try_into().unwrap_or([0; 8]));
                let is_dirty = entry & (PAGEMAP_PRESENT | PAGEMAP_SOFT_DIRTY)
                    == (PAGEMAP_PRESENT | PAGEMAP_SOFT_DIRTY);
                match (run_start, is_dirty) {
                    (None, true) => run_start = Some(page_index),
                    (Some(start), false) => {
                        push_dirty_run(&mut dirty, region, start, page_index);
                        run_start = None;
                    }
                    _ => {}
                }
            }
            if let Some(start) = run_start {
                push_dirty_run(&mut dirty, region, start, entries.len() / 8);
            }
        }
        self.validate_identity(process)?;
        Ok(dirty)
    }

    fn recently_written_snapshot(
        &self,
        process: &GameProcess,
    ) -> Result<Option<Vec<MemorySnapshotRegion>>, AcquisitionError> {
        let regions = self.recently_written_regions(process)?;
        let mut snapshots = Vec::with_capacity(regions.len());
        for batch in regions.chunks(512) {
            let mut buffers = batch
                .iter()
                .map(|region| vec![0_u8; region.len()])
                .collect::<Vec<_>>();
            let remote = batch
                .iter()
                .map(|region| RemoteIoVec {
                    base: usize::try_from(region.start()).unwrap_or(usize::MAX),
                    len: region.len(),
                })
                .collect::<Vec<_>>();
            let mut local = buffers
                .iter_mut()
                .map(|buffer| IoSliceMut::new(buffer))
                .collect::<Vec<_>>();
            process_vm_readv(
                Pid::from_raw(i32::try_from(process.pid()).unwrap_or(i32::MAX)),
                &mut local,
                &remote,
            )
            .map_err(|_| AcquisitionError::MemoryReadFailed { pid: process.pid() })?;
            drop(local);
            snapshots.extend(batch.iter().zip(buffers).map(|(region, bytes)| {
                MemorySnapshotRegion::new(region.start(), bytes, region.scan_priority())
            }));
        }
        Ok(Some(snapshots))
    }
}

fn push_dirty_run(
    output: &mut Vec<ReadableRegion>,
    source: ReadableRegion,
    start_page: usize,
    end_page: usize,
) {
    let byte_offset = start_page.saturating_mul(PAGE_SIZE as usize);
    let len = end_page
        .saturating_sub(start_page)
        .saturating_mul(PAGE_SIZE as usize)
        .min(source.len().saturating_sub(byte_offset));
    if len != 0 {
        output.push(ReadableRegion::classified(
            source.start() + u64::try_from(byte_offset).unwrap_or(u64::MAX),
            len,
            source.scan_priority(),
        ));
    }
}

/// A guard page faults on every access, so it is never present: an entry that says both is not
/// taken as a guard.
fn pagemap_entry_is_guard(entry: u64) -> bool {
    entry & (PAGEMAP_GUARD_REGION | PAGEMAP_PRESENT) == PAGEMAP_GUARD_REGION
}

fn parse_start_time(stat: &str) -> Option<u64> {
    stat.rsplit_once(") ")?
        .1
        .split_ascii_whitespace()
        .nth(19)?
        .parse()
        .ok()
}

fn maps_game_executable(line: &str) -> bool {
    maps_named_executable(line, FULL_PROCESS_NAME)
}

fn maps_named_executable(line: &str, name: &str) -> bool {
    let Some(path) = line.split_ascii_whitespace().skip(5).last() else {
        return false;
    };
    Path::new(path)
        .file_name()
        .and_then(|candidate| candidate.to_str())
        .is_some_and(|candidate| candidate == name)
}

fn parse_readable_region(line: &str) -> Option<ReadableRegion> {
    let mut fields = line.split_ascii_whitespace();
    let range = fields.next()?;
    let permissions = fields.next()?;
    if !permissions.starts_with('r') {
        return None;
    }
    let path = line.split_ascii_whitespace().nth(5);
    // The kernel's own pages for the vDSO, which the process can neither write nor fill.
    // `[vvar_vclock]` (the clock pages, split from `[vvar]` by newer kernels) is a device-style
    // mapping procfs never reads: listed, its pages would only count as unread.
    if path.is_some_and(|path| {
        matches!(path, "[vdso]" | "[vvar]" | "[vvar_vclock]" | "[vsyscall]")
    }) {
        return None;
    }
    let (start, end) = range.split_once('-')?;
    let start = u64::from_str_radix(start, 16).ok()?;
    let end = u64::from_str_radix(end, 16).ok()?;
    let len = usize::try_from(end.checked_sub(start)?).ok()?;
    let file_backed = path.is_some_and(|path| !path.starts_with('['));
    let writable_private = permissions.as_bytes().get(1) == Some(&b'w')
        && permissions.as_bytes().get(3) == Some(&b'p');
    let scan_priority = if file_backed && writable_private {
        RegionScanPriority::WritablePrivateFileBacked
    } else if file_backed {
        RegionScanPriority::FileBacked
    } else if writable_private {
        RegionScanPriority::WritableAnonymous
    } else {
        RegionScanPriority::Anonymous
    };
    let region = ReadableRegion::classified(start, len, scan_priority);
    // Never a writable private mapping: a page the process wrote there is its own copy.
    let inert = !writable_private
        && path.is_some_and(|path| {
            maps_driver_memory(path)
                || (permissions.as_bytes().get(1) != Some(&b'w') && maps_named_file(line, path))
        });
    (len != 0).then_some(if inert { region.marked_inert() } else { region })
}

/// A graphics or compute driver's memory (`/dev/dri/…`, `/dev/nvidia…`, `/dev/kfd`): procfs
/// refuses these pages, and what a process writes to a shared or read-only mapping of them goes
/// to the device, not to its own data.
fn maps_driver_memory(path: &str) -> bool {
    ["/dev/dri/", "/dev/nvidia", "/dev/kfd"]
        .iter()
        .any(|prefix| path.starts_with(prefix))
}

/// A file with a name on disk. Procfs refuses a page of such a mapping only past the file's end,
/// where nothing can be written either, or once the mapping is gone. Memory that merely has a
/// path (`/memfd:…`, `/dev/zero`, `/dev/shm/…`, System V segments, deleted files) is not one.
fn maps_named_file(line: &str, path: &str) -> bool {
    path.starts_with('/')
        && !path.starts_with("/memfd:")
        && !path.starts_with("/dev/")
        && !path.starts_with("/SYSV")
        && !line.trim_end().ends_with("(deleted)")
}

fn classify_io(pid: u32, error: io::Error) -> AcquisitionError {
    match error.kind() {
        io::ErrorKind::NotFound => AcquisitionError::ProcessExited { pid },
        io::ErrorKind::PermissionDenied => AcquisitionError::MemoryPermissionDenied { pid },
        _ => AcquisitionError::MemoryReadFailed { pid },
    }
}
