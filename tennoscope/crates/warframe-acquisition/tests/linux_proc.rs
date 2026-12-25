#![cfg(target_os = "linux")]

use std::{fs, os::unix::fs::PermissionsExt, path::Path};

use warframe_acquisition::{
    AcquisitionError, AuthorizationScanner, GameProcess, InventoryAuthorization, LinuxProc,
    MemoryReader, ProcessDiscovery, ReadableRegion, RegionScanPriority,
};

fn write_file(root: &Path, relative: &str, contents: impl AsRef<[u8]>) {
    let path = root.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, contents).unwrap();
}

fn candidate(root: &Path, pid: u32, comm: &str, mapped_executable: &str) {
    candidate_started_at(root, pid, comm, mapped_executable, 777);
}

fn candidate_started_at(
    root: &Path,
    pid: u32,
    comm: &str,
    mapped_executable: &str,
    start_time: u64,
) {
    write_file(root, &format!("{pid}/comm"), format!("{comm}\n"));
    write_stat(root, pid, comm, start_time);
    write_file(
        root,
        &format!("{pid}/maps"),
        format!("140000000-140001000 r--p 00000000 08:01 1 {mapped_executable}\n"),
    );
}

fn write_stat(root: &Path, pid: u32, comm: &str, start_time: u64) {
    let mut fields = vec!["0".to_owned(); 18];
    fields.push(start_time.to_string());
    write_file(
        root,
        &format!("{pid}/stat"),
        format!("{pid} ({comm}) S {}\n", fields.join(" ")),
    );
}

#[test]
fn launcher_present_is_true_when_a_cef_subprocess_maps_launcher_exe() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        501,
        "CrBrowserMain",
        "/games/Warframe/Downloaded/Public/Tools/Launcher.exe",
    );

    assert!(LinuxProc::at(temp.path()).launcher_present());
}

#[test]
fn launcher_present_is_false_with_nothing_running() {
    let temp = tempfile::tempdir().unwrap();

    assert!(!LinuxProc::at(temp.path()).launcher_present());
}

#[test]
fn launcher_present_is_false_when_a_cef_process_maps_something_else() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        502,
        "CrBrowserMain",
        "/some/other/Chromium.exe",
    );

    assert!(!LinuxProc::at(temp.path()).launcher_present());
}

#[test]
fn discovers_full_and_wine_truncated_names_only_when_the_game_executable_is_mapped() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        101,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    candidate(
        temp.path(),
        102,
        "Warframe.x64.exe",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    candidate(
        temp.path(),
        103,
        "Warframe.x64.ex",
        "/games/Warframe/Tools/Launcher.exe",
    );
    candidate(
        temp.path(),
        104,
        "WarframeLauncher",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );

    let process = LinuxProc::at(temp.path()).discover().unwrap().unwrap();

    assert_eq!(process.pid(), 102);
}

#[test]
fn a_relaunch_is_discovered_from_the_new_process_rather_than_the_dying_one() {
    let temp = tempfile::tempdir().unwrap();
    let executable = "/games/Warframe/Downloaded/Public/Warframe.x64.exe";
    candidate_started_at(temp.path(), 100, "Warframe.x64.exe", executable, 777);
    candidate_started_at(temp.path(), 200, "Warframe.x64.exe", executable, 778);

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(200),
        "the replacement process has the newest start time"
    );
}

#[test]
fn executable_name_priority_outranks_a_newer_lower_priority_process() {
    let temp = tempfile::tempdir().unwrap();
    let executable = "/games/Warframe/Downloaded/Public/Warframe.x64.exe";
    candidate_started_at(temp.path(), 100, "Warframe.x64.exe", executable, 777);
    candidate_started_at(temp.path(), 200, "Warframe.x64.ex", executable, 778);

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(100),
        "the full executable name has higher priority"
    );
}

#[test]
fn equal_name_priority_and_start_time_use_the_lower_pid() {
    let temp = tempfile::tempdir().unwrap();
    let executable = "/games/Warframe/Downloaded/Public/Warframe.x64.exe";
    candidate_started_at(temp.path(), 300, "Warframe.x64.exe", executable, 777);
    candidate_started_at(temp.path(), 200, "Warframe.x64.exe", executable, 777);

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(200),
        "the lower PID is the deterministic tie-break"
    );
}

#[test]
fn discovery_ignores_vanished_and_malformed_process_entries() {
    let temp = tempfile::tempdir().unwrap();
    write_file(temp.path(), "not-a-pid/comm", "Warframe.x64.exe\n");
    write_file(temp.path(), "200/comm", "Warframe.x64.exe\n");
    candidate(
        temp.path(),
        201,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(201)
    );
}

#[test]
fn discovery_propagates_permission_and_non_vanishing_maps_failures() {
    let denied = tempfile::tempdir().unwrap();
    candidate(
        denied.path(),
        210,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    fs::set_permissions(
        denied.path().join("210/maps"),
        fs::Permissions::from_mode(0o000),
    )
    .unwrap();
    assert_eq!(
        LinuxProc::at(denied.path()).discover().unwrap_err(),
        AcquisitionError::MemoryPermissionDenied { pid: 210 }
    );

    let malformed = tempfile::tempdir().unwrap();
    candidate(
        malformed.path(),
        211,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    fs::remove_file(malformed.path().join("211/maps")).unwrap();
    fs::create_dir(malformed.path().join("211/maps")).unwrap();
    assert_eq!(
        LinuxProc::at(malformed.path()).discover().unwrap_err(),
        AcquisitionError::ProcessDiscoveryFailed
    );
}

#[test]
fn discovery_accepts_a_game_executable_mapping_beneath_a_path_with_spaces() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        202,
        "Warframe.x64.ex",
        "/games/My Warframe Install/Downloaded/Public/Warframe.x64.exe",
    );

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(202)
    );
}

#[test]
fn parses_only_nonempty_readable_ranges_and_skips_special_kernel_mappings() {
    let temp = tempfile::tempdir().unwrap();
    write_file(
        temp.path(),
        "300/maps",
        concat!(
            "1000-1800 r--p 00000000 00:00 0 /game/Warframe.x64.exe\n",
            "1800-2000 ---p 00000000 00:00 0\n",
            "2000-2800 rw-p 00000000 00:00 0 [heap]\n",
            "3000-3800 rw-p 00000000 00:01 1 /memfd:wine-shared\n",
            "2800-3000 r-xp 00000000 00:00 0 [vdso]\n",
            "5000-6000 r--p 00000000 00:00 0 [vvar]\n",
            "6000-7000 r--p 00000000 00:00 0 [vvar_vclock]\n",
            "7000-8000 r--p 00000000 00:00 0 [vsyscall]\n",
            "bad maps line\n",
            "4000-4000 r--p 00000000 00:00 0\n",
        ),
    );

    let regions = LinuxProc::at(temp.path())
        .readable_regions(&GameProcess::new(300))
        .unwrap();

    assert_eq!(
        regions,
        vec![
            // A read-only view of a named file: inert, so a page past the file's end that
            // cannot be read does not count against a scan's coverage.
            ReadableRegion::classified(0x1000, 0x800, RegionScanPriority::FileBacked)
                .marked_inert(),
            ReadableRegion::classified(0x2000, 0x800, RegionScanPriority::WritableAnonymous),
            ReadableRegion::classified(
                0x3000,
                0x800,
                RegionScanPriority::WritablePrivateFileBacked
            )
        ]
    );
}

#[test]
fn only_named_read_only_files_and_driver_memory_are_inert() {
    let temp = tempfile::tempdir().unwrap();
    write_file(
        temp.path(),
        "301/maps",
        concat!(
            // Inert: read-only views of named files, private or shared, and driver memory.
            "1000-2000 r--p 00000000 08:01 1 /game/Warframe.x64.exe\n",
            "2000-3000 r--s 00000000 08:01 2 /game/Cache.Windows/B.Font.cache\n",
            "3000-4000 rw-s 00000000 00:06 3 /dev/dri/renderD128\n",
            "4000-5000 rw-s 00000000 00:06 4 /dev/nvidiactl\n",
            "5000-6000 r--s 00000000 00:06 5 /dev/kfd\n",
            // Not inert: anything the process may have written.
            "6000-7000 rw-p 00000000 08:01 6 /game/Warframe.x64.exe\n",
            "7000-8000 r--p 00000000 00:00 0\n",
            "8000-9000 rw-p 00000000 00:00 0 [heap]\n",
            "9000-a000 r--s 00000000 00:01 7 /memfd:wine-shared\n",
            "a000-b000 r--s 00000000 00:01 8 /dev/shm/wine-synthetic\n",
            "b000-c000 rw-s 00000000 00:01 9 /dev/zero (deleted)\n",
            "c000-d000 r--s 00000000 00:01 10 /SYSV00000000 (deleted)\n",
            "d000-e000 r--p 00000000 08:01 11 /tmp/synthetic (deleted)\n",
            "e000-f000 r--s 00000000 00:06 12 /dev/synthetic\n",
            "f000-10000 r--p 00000000 00:00 0 [anon:synthetic]\n",
            // Not inert: a private, writable mapping of a driver holds the process's own copies.
            "10000-11000 rw-p 00000000 00:06 13 /dev/dri/renderD128\n",
            "11000-12000 rw-p 00000000 00:06 14 /dev/nvidiactl\n",
        ),
    );

    let inert = LinuxProc::at(temp.path())
        .readable_regions(&GameProcess::new(301))
        .unwrap()
        .into_iter()
        .map(|region| region.inert())
        .collect::<Vec<_>>();

    assert_eq!(
        inert,
        [
            true, true, true, true, true, false, false, false, false, false, false, false,
            false, false, false, false, false
        ]
    );
}

#[test]
fn bounded_reads_return_partial_data_without_touching_the_rest_of_the_buffer() {
    let temp = tempfile::tempdir().unwrap();
    let mut memory = vec![0_u8; 32];
    memory[8..15].copy_from_slice(b"payload");
    write_file(temp.path(), "400/mem", memory);
    let mut buffer = [0xaa; 12];

    let read = LinuxProc::at(temp.path())
        .read_at(&GameProcess::new(400), 8, &mut buffer)
        .unwrap();

    assert_eq!(read, 12);
    assert_eq!(&buffer[..7], b"payload");
    assert_eq!(&buffer[7..], &[0, 0, 0, 0, 0]);
}

#[test]
fn repeated_reads_reuse_one_open_memory_descriptor() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        402,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    write_file(temp.path(), "402/mem", b"first-second");
    let adapter = LinuxProc::at(temp.path());
    let process = adapter.discover().unwrap().unwrap();
    let mut first = [0_u8; 5];
    assert_eq!(adapter.read_at(&process, 0, &mut first).unwrap(), 5);
    fs::remove_file(temp.path().join("402/mem")).unwrap();
    fs::remove_file(temp.path().join("402/stat")).unwrap();

    let mut second = [0_u8; 6];
    assert_eq!(adapter.read_at(&process, 6, &mut second).unwrap(), 6);
    assert_eq!(&first, b"first");
    assert_eq!(&second, b"second");
}

#[test]
fn changed_start_time_rejects_a_reused_pid_before_maps_or_memory_access() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        403,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    write_file(temp.path(), "403/mem", b"memory");
    let adapter = LinuxProc::at(temp.path());
    let process = adapter.discover().unwrap().unwrap();
    write_stat(temp.path(), 403, "Warframe.x64.ex", 778);

    assert_eq!(
        adapter.readable_regions(&process).unwrap_err(),
        AcquisitionError::ProcessExited { pid: 403 }
    );
    assert_eq!(
        adapter.read_at(&process, 0, &mut [0_u8; 4]).unwrap_err(),
        AcquisitionError::ProcessExited { pid: 403 }
    );
}

#[test]
fn process_identity_parsing_tolerates_parentheses_inside_the_stat_name() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        404,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    write_stat(temp.path(), 404, "War(frame).x64.ex", 777);

    assert_eq!(
        LinuxProc::at(temp.path())
            .discover()
            .unwrap()
            .map(GameProcess::pid),
        Some(404)
    );
}

#[test]
fn a_read_past_the_available_memory_is_a_clean_zero_length_partial_read() {
    let temp = tempfile::tempdir().unwrap();
    write_file(temp.path(), "401/mem", b"short");
    let mut buffer = [0xaa; 8];

    let read = LinuxProc::at(temp.path())
        .read_at(&GameProcess::new(401), 100, &mut buffer)
        .unwrap();

    assert_eq!(read, 0);
    assert_eq!(buffer, [0xaa; 8]);
}

#[test]
fn missing_process_files_report_that_the_process_exited() {
    let temp = tempfile::tempdir().unwrap();
    let adapter = LinuxProc::at(temp.path());

    assert_eq!(
        adapter
            .readable_regions(&GameProcess::new(500))
            .unwrap_err(),
        AcquisitionError::ProcessExited { pid: 500 }
    );
    assert_eq!(
        adapter
            .read_at(&GameProcess::new(500), 0, &mut [0_u8; 4])
            .unwrap_err(),
        AcquisitionError::ProcessExited { pid: 500 }
    );
}

#[test]
fn denied_memory_reports_actionable_permission_guidance_without_paths() {
    let temp = tempfile::tempdir().unwrap();
    write_file(temp.path(), "600/mem", b"secret");
    let path = temp.path().join("600/mem");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();

    let error = LinuxProc::at(temp.path())
        .read_at(&GameProcess::new(600), 0, &mut [0_u8; 4])
        .unwrap_err();
    let rendered = error.to_string();

    assert_eq!(error, AcquisitionError::MemoryPermissionDenied { pid: 600 });
    assert!(rendered.contains("same user"));
    assert!(rendered.contains("Yama"));
    assert!(rendered.contains("sandbox"));
    assert!(!rendered.contains(temp.path().to_str().unwrap()));
}

#[test]
fn recently_written_regions_coalesce_only_present_soft_dirty_pages() {
    let temp = tempfile::tempdir().unwrap();
    write_file(
        temp.path(),
        "701/maps",
        concat!(
            "1000-5000 rw-p 00000000 00:00 0\n",
            "9000-a000 r--p 00000000 00:00 0\n",
        ),
    );
    let mut pagemap = vec![0_u8; 10 * 8];
    for page in [1_usize, 2, 4] {
        let entry = (1_u64 << 63) | (1_u64 << 55);
        pagemap[page * 8..page * 8 + 8].copy_from_slice(&entry.to_le_bytes());
    }
    write_file(temp.path(), "701/pagemap", pagemap);

    let regions = LinuxProc::at(temp.path())
        .recently_written_regions(&GameProcess::new(701))
        .unwrap();

    assert_eq!(
        regions,
        vec![
            ReadableRegion::classified(0x1000, 0x2000, RegionScanPriority::WritableAnonymous,),
            ReadableRegion::classified(0x4000, 0x1000, RegionScanPriority::WritableAnonymous,),
        ]
    );
}

/// Discovery runs every monitor tick. Once a process's `maps` has shown the game executable,
/// later ticks recognise it by pid and start time alone and leave its `maps` unread; a new
/// process on the same pid (a new start time) is checked from scratch.
#[test]
fn a_confirmed_game_process_is_not_re_read_every_tick() {
    let temp = tempfile::tempdir().unwrap();
    let executable = "/games/Warframe/Downloaded/Public/Warframe.x64.exe";
    candidate_started_at(temp.path(), 100, "Warframe.x64.exe", executable, 777);
    let procfs = LinuxProc::at(temp.path());
    assert_eq!(procfs.discover().unwrap().map(GameProcess::pid), Some(100));

    // Unreadable now: a tick that read it would fail the discovery.
    let maps = temp.path().join("100/maps");
    fs::remove_file(&maps).unwrap();
    fs::create_dir(&maps).unwrap();
    for _ in 0..3 {
        assert_eq!(
            procfs.discover().unwrap().map(GameProcess::pid),
            Some(100),
            "the confirmed process is kept without its maps"
        );
    }

    // The pid is reused by a process that is not the game.
    write_stat(temp.path(), 100, "Warframe.x64.exe", 900);
    fs::remove_dir(&maps).unwrap();
    write_file(
        temp.path(),
        "100/maps",
        "140000000-140001000 r--p 00000000 08:01 1 /usr/bin/something-else\n",
    );
    assert_eq!(
        procfs.discover().unwrap(),
        None,
        "a new start time is checked against its own maps"
    );
}

const GUARD_BIT: u64 = 1 << 58;
const PRESENT_BIT: u64 = 1 << 63;

/// A page is a guard page when its `pagemap` entry carries bit 58 and no present page; anything
/// else, and any failure to read the entry, answers no.
#[cfg(target_arch = "x86_64")]
#[test]
fn a_guard_page_is_told_by_its_pagemap_entry() {
    let temp = tempfile::tempdir().unwrap();
    let mut pagemap = vec![0_u8; 32 * 8];
    for (page, entry) in [
        (16_usize, GUARD_BIT),
        (17, GUARD_BIT | PRESENT_BIT),
        (19, PRESENT_BIT),
        (20, 1 << 57),
        (21, GUARD_BIT | (1 << 62)),
        (22, !GUARD_BIT),
    ] {
        pagemap[page * 8..page * 8 + 8].copy_from_slice(&entry.to_le_bytes());
    }
    // Half an entry for page 32: a short read.
    pagemap.extend_from_slice(&[0xff; 4]);
    write_file(temp.path(), "703/pagemap", pagemap);
    let procfs = LinuxProc::at(temp.path());
    let process = GameProcess::new(703);
    let page = |index: u64| index * 4096;

    assert!(procfs.guard_page(&process, page(16)));
    assert!(procfs.guard_page(&process, page(16) + 4095), "any address in the page");
    assert!(!procfs.guard_page(&process, page(16) - 1), "the page below");
    assert!(!procfs.guard_page(&process, page(17)), "present: not a guard");
    assert!(!procfs.guard_page(&process, page(18)), "an empty entry");
    assert!(!procfs.guard_page(&process, page(19)), "a present page");
    assert!(!procfs.guard_page(&process, page(20)), "the neighbouring bit alone");
    assert!(procfs.guard_page(&process, page(21)), "with the swap bit beside it");
    assert!(!procfs.guard_page(&process, page(22)), "every other bit set");
    assert!(!procfs.guard_page(&process, page(32)), "a short read");
    assert!(!procfs.guard_page(&process, page(40)), "past the end");
    assert!(
        !procfs.guard_page(&GameProcess::new(704), page(16)),
        "no pagemap to read"
    );
}

/// Pages are taken to be 4 KiB only on x86-64; elsewhere no page is told to be a guard.
#[cfg(not(target_arch = "x86_64"))]
#[test]
fn no_page_is_a_guard_page_off_x86_64() {
    let temp = tempfile::tempdir().unwrap();
    write_file(temp.path(), "703/pagemap", (GUARD_BIT).to_le_bytes().repeat(32));
    let procfs = LinuxProc::at(temp.path());
    assert!(!procfs.guard_page(&GameProcess::new(703), 4096));
}

/// A guard page is not asked about a process whose start time is not the one found: the fake
/// `stat` says another start, so the entry is not read even though it carries the guard bit.
#[test]
fn a_guard_page_of_a_replaced_process_is_not_one() {
    let temp = tempfile::tempdir().unwrap();
    candidate(
        temp.path(),
        705,
        "Warframe.x64.ex",
        "/games/Warframe/Downloaded/Public/Warframe.x64.exe",
    );
    let mut pagemap = vec![0_u8; 32 * 8];
    pagemap[16 * 8..17 * 8].copy_from_slice(&GUARD_BIT.to_le_bytes());
    write_file(temp.path(), "705/pagemap", pagemap);
    let procfs = LinuxProc::at(temp.path());
    let process = procfs.discover().unwrap().unwrap();
    if cfg!(target_arch = "x86_64") {
        assert!(procfs.guard_page(&process, 16 * 4096), "same start time: a guard");
    }
    write_stat(temp.path(), 705, "Warframe.x64.ex", 778);
    assert!(!procfs.guard_page(&process, 16 * 4096), "another start time");
}

/// Memory of this test process, mapped for one test and unmapped when dropped.
struct OwnMapping {
    start: *mut libc::c_void,
    len: usize,
}

impl OwnMapping {
    fn new(len: usize, fd: libc::c_int, flags: libc::c_int) -> Self {
        // SAFETY: a fresh mapping at an address the kernel picks; nothing else refers to it.
        let start = unsafe {
            libc::mmap(
                std::ptr::null_mut(),
                len,
                libc::PROT_READ | libc::PROT_WRITE,
                flags,
                fd,
                0,
            )
        };
        assert_ne!(start, libc::MAP_FAILED, "{}", std::io::Error::last_os_error());
        Self { start, len }
    }

    fn address(&self) -> u64 {
        self.start as u64
    }

    fn region(&self) -> ReadableRegion {
        ReadableRegion::classified(self.address(), self.len, RegionScanPriority::WritableAnonymous)
    }

    fn write(&mut self, offset: usize, bytes: &[u8]) {
        assert!(offset + bytes.len() <= self.len);
        // SAFETY: inside the mapping, which is readable and writable and owned by `self`.
        let mapped = unsafe { std::slice::from_raw_parts_mut(self.start.cast::<u8>(), self.len) };
        mapped[offset..offset + bytes.len()].copy_from_slice(bytes);
    }
}

impl Drop for OwnMapping {
    fn drop(&mut self) {
        // SAFETY: the mapping made in `new`, unmapped once.
        unsafe { libc::munmap(self.start, self.len) };
    }
}

/// The given mappings of this process, read through the real procfs reader.
struct OwnMemory<'a> {
    procfs: &'a LinuxProc,
    regions: Vec<ReadableRegion>,
}

impl MemoryReader for OwnMemory<'_> {
    fn readable_regions(
        &self,
        _process: &GameProcess,
    ) -> Result<Vec<ReadableRegion>, AcquisitionError> {
        Ok(self.regions.clone())
    }

    fn read_at(
        &self,
        process: &GameProcess,
        address: u64,
        buffer: &mut [u8],
    ) -> Result<usize, AcquisitionError> {
        self.procfs.read_at(process, address, buffer)
    }

    fn guard_page(&self, process: &GameProcess, address: u64) -> bool {
        self.procfs.guard_page(process, address)
    }
}

/// `None` when this process's `pagemap` cannot be opened or read (a restricted container).
fn own_pagemap_entry(address: u64) -> Option<u64> {
    use std::os::unix::fs::FileExt;
    let mut entry = [0_u8; 8];
    fs::File::open("/proc/self/pagemap")
        .ok()?
        .read_exact_at(&mut entry, address / 4096 * 8)
        .ok()?;
    Some(u64::from_le_bytes(entry))
}

/// A real guard region in this process (`madvise(MADV_GUARD_INSTALL)`), like the guard page of a
/// thread's stack: the scan steps over it at no cost, while a page that cannot be read and is
/// no guard still leaves a lone pair unconfirmed. Made-up values only.
#[cfg(target_arch = "x86_64")]
#[test]
fn a_real_guard_page_costs_nothing_and_any_other_hole_still_refuses_a_lone_pair() {
    const MADV_GUARD_INSTALL: libc::c_int = 102;
    const PAGE: usize = 4096;
    const ACCOUNT: &str = "00112233445566778899aabb";
    const NONCE: &str = "123456789012345678";
    // SAFETY: sysconf has no preconditions.
    if unsafe { libc::sysconf(libc::_SC_PAGESIZE) } != PAGE as libc::c_long {
        eprintln!("skipped: the page size is not 4 KiB");
        return;
    }

    let mut stack = OwnMapping::new(16 * PAGE, -1, libc::MAP_PRIVATE | libc::MAP_ANONYMOUS);
    let answer = format!(
        r#"{{"DisplayName":"ExamplePlayer","Nonce":{NONCE},"BuildLabel":"synthetic","Pad":"{}","id":"{ACCOUNT}","Rest":"synthetic"}}"#,
        "x".repeat(740)
    );
    stack.write(5 * PAGE + 100, answer.as_bytes());
    // The lowest page, where a thread's stack has its guard, and one in the middle.
    for page in [0, 9] {
        // SAFETY: a page-aligned page inside the mapping; a guard region only makes access fault.
        let result = unsafe {
            libc::madvise(
                stack.start.cast::<u8>().add(page * PAGE).cast(),
                PAGE,
                MADV_GUARD_INSTALL,
            )
        };
        if result != 0 {
            eprintln!(
                "skipped: the kernel refused MADV_GUARD_INSTALL ({})",
                std::io::Error::last_os_error()
            );
            return;
        }
    }
    let Some(entry) = own_pagemap_entry(stack.address()) else {
        eprintln!("skipped: /proc/self/pagemap cannot be opened or read");
        return;
    };
    if entry & GUARD_BIT == 0 {
        eprintln!("skipped: the kernel installed the guard page but does not report it in pagemap");
        return;
    }

    let procfs = LinuxProc::new();
    let process = GameProcess::new(std::process::id());
    let mut probe = [0_u8; 16];
    let guard = stack.address();
    assert_eq!(procfs.read_at(&process, guard, &mut probe).unwrap(), 0);
    assert!(procfs.guard_page(&process, guard));
    assert!(procfs.guard_page(&process, guard + 9 * PAGE as u64 + 123));
    assert!(!procfs.guard_page(&process, guard + PAGE as u64));

    let expected = format!("{:?}", InventoryAuthorization::new(ACCOUNT, NONCE));
    let selected = AuthorizationScanner::new(1024 * 1024)
        .scan(
            &OwnMemory {
                procfs: &procfs,
                regions: vec![stack.region()],
            },
            &process,
        )
        .expect("the lone pair beside guard pages");
    assert_eq!(format!("{selected:?}"), expected);

    // A page that cannot be read and is no guard: a private file mapping's page past the end of
    // its file.
    let file = tempfile::tempfile().unwrap();
    file.set_len(PAGE as u64).unwrap();
    let past_end = OwnMapping::new(
        2 * PAGE,
        std::os::fd::AsRawFd::as_raw_fd(&file),
        libc::MAP_PRIVATE,
    );
    let hole = past_end.address() + PAGE as u64;
    assert_eq!(procfs.read_at(&process, hole, &mut probe).unwrap(), 0);
    assert!(!procfs.guard_page(&process, hole));
    assert_eq!(
        AuthorizationScanner::new(1024 * 1024)
            .scan(
                &OwnMemory {
                    procfs: &procfs,
                    regions: vec![stack.region(), past_end.region()],
                },
                &process,
            )
            .unwrap_err(),
        AcquisitionError::AuthorizationUnconfirmed
    );
}
