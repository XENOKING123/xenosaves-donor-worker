# Changes from upstream (donor worker)

xeno-donor-worker is a source fork of garlic-worker v1.7.9. This file lists every difference between
this directory and the upstream tree, so anyone can check that nothing in the save engine, the
cryptography, the PFS handling, the SFO handling or the wire protocol was touched.
`XENO-UPSTREAM-REVERSE.diff` is the same list as a patch: applying it to the files here gives the exact
upstream bytes, and `tests/xeno-donor-provenance.test.js` checks that against the recorded SHA-256 values.

Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.

## Upstream reference

| Item | Value |
| --- | --- |
| Project | `earthonion/garlic-worker` (the public volunteer worker for the Garlic save service) |
| Commit used | `59dcf6472c31f0f48ac7976a38b34ac57521d416` ("Bump version to v1.7.9") |
| Our version | `v1.7.9-xeno5` |
| Licence | GNU GPL version 3 (`LICENSE`, unchanged) |
| Upstream prebuilt ELFs | `garlic-worker-ps5.elf`, `garlic-worker-ps4.elf`: deliberately NOT copied and never run |

Files are stored with LF line endings (the upstream repository stores them with CRLF).
`UPSTREAM-SOURCES.json` records, for each of the 42 upstream files (everything tracked upstream except the
two prebuilt ELFs and the CI workflow), the SHA-256 of the blob exactly as upstream stores it
(`blob_sha256`) and after CRLF to LF conversion (`lf_sha256`). The copy here equals `lf_sha256` for every file
except the eight listed below.

## What was done to the copied tree

1. Copied (CRLF converted to LF): everything under `src/` and `tests/`, `LICENSE`.
2. Renamed, content unchanged: upstream `README.md` is `README.upstream.md`, upstream `Makefile` is
   `Makefile.upstream`.
3. Not copied: `garlic-worker-ps5.elf`, `garlic-worker-ps4.elf`, `.github/workflows/build.yml`.
4. Not copied: `src/ps4/*` (upstream's PS4 build: `http.c`, `main.c`, `savedata.c`, `savedata.h`, `worker.c`). They were
   first kept here although the Makefile never compiled them; a security review found that `src/ps4/worker.c` still
   contains upstream's PS4 self-update (on HTTP 426 it downloads an ELF from the server and writes it into the
   loader listening on `127.0.0.1` port 9021) and uses a server-supplied job id in a work path that is later deleted
   recursively. Dead code that cannot be built or tested here has no place in a program that runs on a stranger's
   console, so the whole directory was removed (see "Removed: src/ps4" below). The donor ELF is PS5 only.
5. New files: `Makefile`, `NOTICE`, `README.md`, `XENO-CHANGES.md`, `XENO-SOURCES.sha256`,
   `XENO-UPSTREAM-REVERSE.diff`, `UPSTREAM-SOURCES.json`, `.gitattributes`, `tools/xeno-elf-audit.cjs`,
   `tests/xeno-donor-provenance.test.js`. (`../DONOR.md` and `../build-windows.ps1` live one level up.)

## Files modified (source edits), every one of them

Size of each change against upstream (lines added / removed): `src/config.c` +37 -6, `src/config.h` +17 -0,
`src/log.c` +9 -2, `src/log.h` +8 -1, `src/ps5/http.c` +8 -1, `src/ps5/main.c` +38 -12,
`src/ps5/worker.c` +46 -115, `src/zip.c` +32 -0. Each file also gains the same 7-line header comment (licence
and attribution) at the top; that is part of the counts above.

### Goals of the edits

- A. The ELF must never contact a host that is not in the donor's own `config.ini` (upstream defaults to the
  Garlic public server).
- B. The server must never be able to push code to a donor console (upstream can: self-update).
- C. A donor who also runs the stock Garlic worker or our local helper must not have its config clobbered.
- D. A server (or a network attacker on plain HTTP) must not be able to write files outside the work
  directory through archive entry names or job ids.
- E. XenoSaves naming.

### `Makefile` (new; replaces upstream's, which is kept as `Makefile.upstream`)

- Output `xeno-donor-worker.elf`, PS5 only, followed by `prospero-strip --strip-all` (the same strip step the
  audited local helper uses; upstream's Makefile does not strip).
- No `WORKER_KEY := $(shell python3 ... secrets.token_hex)` line. Upstream baked a random key into every
  build; this build contains no key. The key comes from `config.ini`.
- `WORKER_VERSION ?= v1.7.9-xeno5`.
- `XENO_SERVER_HOST ?=` (empty), `XENO_SERVER_PORT ?= 80`: compile-time DEFAULTS only. The `-D` for the host
  is added only when the variable is non-empty, so the default ELF contains no host name at all.
- `XENO_LOG_STREAM ?= 0`; `=1` compiles in `-DXENO_ENABLE_LOG_STREAM` (see `main.c`).
- Source list, include and library flags are upstream's PS5 list, unchanged.

### `src/config.h`

- Header comment (7 lines).
- New constants `XENO_DATA_DIR "/data/xenosaves"`, `XENO_CONFIG_PATH "/data/xenosaves/config.ini"`,
  `XENO_WORK_DIR "/data/xenosaves/work"` (goal C).
- New declaration `int config_is_ready(const worker_config_t *cfg)`.

### `src/config.c`

- Header comment (7 lines).
- Removed: `#ifndef WORKER_KEY / #define WORKER_KEY "changeme"`.
- Added: `XENO_SERVER_HOST` (default `""`), `XENO_SERVER_PORT` (default 80), `XENO_WORKER_KEY` (default `""`),
  `XENO_MIN_POLL_SECONDS 10`.
- New function `config_is_ready`: true only when host is non-empty, port is 1 to 65535 and key is non-empty.
- `config_load` defaults: host from `XENO_SERVER_HOST` instead of the literal upstream default host (goal A);
  port from `XENO_SERVER_PORT`; key from `XENO_WORKER_KEY` instead of `WORKER_KEY`; work dir `XENO_WORK_DIR`
  instead of `/data/garlic/work` (goal C).
- Value parsing: trailing blanks (space, tab) are trimmed, in addition to upstream's trailing CR.
- After parsing: `poll_interval` below 10 seconds is raised to 10. With `pollInterval=0` (or text) upstream would
  poll in a tight loop.
- Unchanged: every config key (`serverHost`, `serverPort`, `workerKey`, `pollInterval`, `connectionMode`,
  `tcpPort`, `workDir`, `killPort`, `concurrentWorkers`, `httpConcurrentWorkers`) and their meaning.

### `src/ps5/main.c`

- Header comment (7 lines, replacing upstream's 5-line description, which is kept inside it).
- Notification and log text: `[Garlic]` to `[XenoDonor]`, "Garlic Worker started" to "XenoSaves donor worker
  started" (goal E).
- Process name `garlic-worker.elf` to `XenoDonor.elf` (goal E).
- `mkdir("/data/garlic")` and `mkdir("/data/garlic/work")` to `XENO_DATA_DIR` and `XENO_WORK_DIR` (goal C).
  `mkdir("/data/save_files")` is unchanged: the save engine uses it.
- `config_load("/data/garlic/config.ini")` to `config_load(XENO_CONFIG_PATH)` (goal C).
- New startup log line with `WORKER_VERSION`.
- New block after the kill switch starts: when `config_is_ready` is false the worker sends one on-screen
  notification, then logs "not configured ... no connection made" every 30 seconds, re-reading `config.ini` each
  time, and does nothing else. It cannot reach `worker_loop` / `worker_loop_tcp` until the file is complete
  (goal A). The upstream behaviour was to fall back to its public server.
- `log_stream_start(9089)` (two call sites) is wrapped in `#ifdef XENO_ENABLE_LOG_STREAM`, so the default build
  does not open the unauthenticated log stream on TCP 9089 (upstream opens it for every client who connects).
- Unchanged: privilege handling (`kernel_set_ucred_authid`), `savedata_init`, `zip_init_crc`, order of start-up
  steps, kill switch start (local TCP port from `killPort`, default 8088).

### `src/ps5/worker.c`

- Header comment (7 lines).
- Removed: `WORKER_PLATFORM`, `UPDATE_TMP_PATH` ("/data/garlic-worker-update.elf") and the whole body of
  `worker_self_update` (upstream lines 50 to 136: download of `/api/worker/update?platform=ps5` into a file,
  ELF magic check, connection to the local ELF loader on `127.0.0.1:9021`, upload of the downloaded ELF to it,
  `kill(getpid(), SIGKILL)`) (goal B).
- Added: `worker_self_update` as a stub that only logs a line and returns. Both upstream call sites remain and
  call the stub: the HTTP 426 branch (which then sleeps `4 * pollInterval` as upstream did when an update
  failed) and the TCP `latest_version` branch.
- TCP branch: upstream disconnected, slept 5 seconds and reconnected after calling the updater. With no updater
  that would loop forever, so the `tcp_disconnect / sleep / continue` lines are removed and the worker simply
  continues with the connection it has.
- Comment in the 426 branch reworded (it described the removed behaviour).
- Poll loop: only the `ps5` queue is polled (`GET /api/worker/next?platform=ps5`). Upstream alternated between
  `platform=ps5` and `platform=ps4` and tagged a job from the second queue as a PS4 job. The queue rotation
  (`poll_paths`, `next_platform_idx`, `job_platform_idx`) is gone: an empty queue (204/404) and an unexpected
  status both sleep `pollInterval`, and `is_ps4_job` starts at 0. A server must therefore never expect a donor
  to claim anything from the `ps4` queue; PS4 saves are not offered to donors. (The save engine in `src/ps5/`
  still contains upstream's code for mounting PS4 images; it is only reachable if a job on the `ps5` queue carries
  a PS4 image, which the server decides.)
- New `static int xeno_job_id_ok(const char *id)`: accepts 1 to 63 characters of `[A-Za-z0-9_-]` (goal D). Upstream
  job ids are UUIDs.
- Used in both job loops (`worker_http_connection`, `worker_tcp_connection`) right after the job id is parsed, next
  to upstream's existing "empty id or operation" check: a bad id gives the existing "Invalid job response" log
  line (HTTP) or is skipped (TCP). Job ids go into URL paths and into the work directory name.
- v1.7.9-xeno2, faster pick-up (the only change in that version): the poll is `GET /api/worker/next?platform=ps5&wait=20`.
  A XenoSaves server that knows `wait` keeps the request open for up to 20 seconds and answers the moment a job exists,
  so work is taken at once instead of up to one `pollInterval` later. An empty answer that came after at least 3 seconds
  was held by the server, so the worker asks again straight away; a faster one (an older server, or `longPollMaxSec` 0)
  is waited out for `pollInterval` as before. The 2 second pause after a finished job is gone for the same reason. The
  minimum `pollInterval` (10 seconds) is unchanged. The read timeout of the HTTP client is 30 seconds, longer than the hold.
- v1.7.9-xeno3, faster transfers (the only change in that version, in `src/ps5/http.c`, `http_tcp_connect`): the socket gets
  bigger send and receive buffers before `connect()` (the largest of 4, 2, 1 MiB, 512, 256 KB that the kernel accepts; a
  refusal is ignored). Measured on the owner's console before this change: the input came down at about 1.2 MB/s and the
  result went up at about 0.3 MB/s while a PC on the same line moved 8 MB/s and 3.7 MB/s to the same server, which is
  what the default buffers (about 64 KB to receive, 32 KB to send) allow over a 70 ms round trip. NOT yet measured on a
  console with the new buffers. (Measured afterwards on the owner's console: the input now arrives at about 6 MB/s, but
  the result upload stayed near 0.4 MB/s, so one stream from the console is limited by something else.)
- v1.7.9-xeno4, result upload over several connections (the only change in that version, in `src/ps5/http.c`,
  `http_upload_file_chunked`): the init request also says `"chunk_size":524288`. A XenoSaves server that knows the field
  answers with `"chunk_size":524288` and then the result is sent in pieces of 512 KiB, four at a time (four connections,
  each opened by `http_post_binary` as before; pieces are read with `pread`). A server that does not answer with exactly
  that number (every older server) is sent 5 MiB pieces one after another, as upstream does. A piece is tried 3 times;
  if one fails for good the upload fails as before. Nothing else about the protocol changed (init, chunk/N, complete).
- v1.7.9-xeno5, result upload sends less (again only `http_upload_file_chunked` in `src/ps5/http.c`): the piece size is
  256 KiB over six connections, and before sending the console looks for pieces that are all zero (about half of a new
  save image is) and does not send them; it names them in the "complete" request (`"zero":"3-9,12"`). It does this only
  when the init answer says `"zero_pieces":true`; an older server gets every piece. The server writes zeros in their
  place and runs the same checks on the joined file as on any result.
- Unchanged: `version_at_least`, every job processor (`process_ppr_derive`, `process_decrypt`, `process_encrypt`,
  `process_resign`, `process_reregion`, `process_keyset`), PFS/SFO/chives handling, all HTTP paths, all JSON
  bodies, the upload protocol.

### `src/zip.c`

- Header comment (7 lines).
- New `static int zip_entry_name_safe(const char *name)`: rejects empty names, names starting with `/`, names
  containing a backslash and names with a `..` path component (goal D). `..foo`, `a..b` and `x/..y/z` are fine.
- `zip_extract_file` calls it right after reading the entry name and before the file is created: an unsafe entry is
  logged ("Skipping unsafe entry name in ZIP"), its data is skipped, extraction continues. Upstream joined the
  destination directory and the entry name without any check, so an entry named `../../x` was written outside the
  work directory by a process that holds elevated privileges.
- Unchanged: everything else in the ZIP reader and writer.

### `src/ps5/http.c`

- Header comment (7 lines).
- `User-Agent: garlic-worker/v1.7.9 (PS5; PS4-saves)` to
  `User-Agent: xeno-donor-worker/v1.7.9-xeno1 (PS5; PS4-saves; garlic-worker-protocol)`. The upstream server reads
  the version with the regular expression `worker/v?(\d+)\.(\d+)\.(\d+)` on this header, which this value still
  matches (1.7.9). Nothing else in the HTTP client changed: it still sends `X-Worker-Key`, still speaks plain
  HTTP/1.0, still follows no redirects, still connects only to the host it is handed.

### `src/log.c`, `src/log.h`

- Header comments (7 lines each).
- `LOG_PATH` default `/data/garlic/log.txt` to `/data/xenosaves/log.txt` (goal C); comment in `log.h` to match.
- Log stream banner "Garlic log stream" to "XenoSaves donor log stream" (only relevant for `XENO_LOG_STREAM=1`).

## Removed: src/ps4

Upstream ships a second program for the PS4 in `src/ps4/` (`main.c`, `http.c`, `worker.c`, `savedata.c`,
`savedata.h`). It is not part of this tree, not compiled, and the donor does not support the PS4. Reasons:

- `src/ps4/worker.c` carries upstream's PS4 self-update: when the server answers HTTP 426 it downloads
  `/api/worker/update?platform=ps4` and writes the file into the local loader on `127.0.0.1` port 9021. The PS5
  version of that code was removed in this fork (goal B); leaving the PS4 copy in the tree would keep a
  server-to-console code path in the repository that nobody builds, tests or reviews.
- The PS4 worker uses the server-supplied job id directly in a work path and then deletes that path recursively.
  The PS5 loops check it with `xeno_job_id_ok`; the PS4 copy never did.
- A file that is never compiled cannot be covered by a build, a test run on the target or a binary audit, so
  the only safe state is for it not to exist.

The five upstream hashes are kept in `UPSTREAM-SOURCES.json` under `removed_not_shipped`, so the removal can be
checked against upstream. `Makefile.upstream` still names the PS4 files because it is the unchanged upstream
original; our `Makefile` references nothing under `ps4`. The provenance test fails if a `ps4` directory returns,
if any compiled file mentions the loader port or an update download, or if any file outside the documented places
does.

## Deliberately unchanged

- The wire protocol: endpoints, headers, JSON field names, chunked upload (`/init`, `/chunk/<n>`, `/complete`),
  the `ps5` platform queue (the `ps4` queue is no longer polled, see `src/ps5/worker.c` above). A server written
  for upstream's worker works unchanged.
- The save engine, PFS and chives code, SFO code, JSON parser, utilities, TCP framing, kill switch.
- Log prefixes `[Garlic]` and `[TCP]` in the engine code (most of the log lines): changing them would
  enlarge the diff and prove nothing. Only the new and the start-up lines say `[XenoDonor]`.
- Mount points `/data/garlic_mnt` and `/data/garlic_mnt_w<N>` and the scratch folder `/data/save_files`: they are
  fixed in the save engine and shared with every other worker on a console. Because of that, a console must not
  run this ELF at the same time as the stock Garlic worker or the XenoSaves local helper (they would fight over
  the mounts, the kill port, and the PFS mount limit). See `../DONOR.md`.
- Kill switch on TCP `killPort` (default 8088): any host that can reach that port can stop the worker by sending
  the word `kill`. It cannot start, update or change anything.
- HTTP without TLS: the PS5 client has no TLS. The worker key and the job data cross the network in clear text
  unless the donor's server is reached through something that adds TLS (see `../DONOR.md`).

## Changes between the v1.6.6 base in `../src` and v1.7.9

The directory `../src` is the GarlicTransfer local helper, which is garlic-worker v1.6.6 plus the helper's own
additions and hardening. Comparing it with v1.7.9 (line endings ignored) shows two kinds of difference. The full
diff, 2,330 lines, was taken for this report and is not stored in the repository; re-create it with
`diff -r --strip-trailing-cr -u ../src <upstream v1.7.9>/src`.

Changes that come from upstream between v1.6.6 and v1.7.9:

- `config.c`, `config.h`: new keys `workDir`, `killPort`, `concurrentWorkers`, `httpConcurrentWorkers`
  (up to 8 polling connections); the default config file now contains `httpConcurrentWorkers=1`.
- `ps5/main.c`: kill port from config; log stream started on 9089; notification text includes the number of HTTP
  connections.
- `log.c`, `log.h`: log file plus a TCP log stream (up to 8 clients), identical consecutive lines collapsed.
- `ps5/http.c`: a mutex around the one-time network initialisation (several worker threads).
- `ps5/worker.c`: several worker threads, each with its own work directory and mount point; the HTTP loop polls
  the `ps5` queue and then the `ps4` queue (this fork polls `ps5` only); `version_at_least` and the self-update path (removed in this fork).
- `ps5/savedata.c`, `ps5/savedata.h`: per-worker mount points (`/data/garlic_mnt_w<N>`), thread-local state.
- `ps5/pfs_rebuild.c`, `ps5/chives_io.c`: thread-local statics, mount point taken from `save_get_mount_point()`,
  one extra log line.
- `zip.c`: stores and restores file modification times (DOS time and the `UT` extra field), reads with a
  loop-until-complete helper.
- `util.c`: copy keeps modification times and reports `mkdir`/`open` errors.

Present in the v1.6.6 base but NOT in v1.7.9 (these come from the local helper, not from upstream's public worker,
so the donor worker does not have them): JSON-escaping of log and status text sent over TCP, validation of
file and result acknowledgements, validation of stored input archives before extraction, the stricter TCP frame
size check in `tcp.c` (v1.7.9 only checks the upper bound), and the local-only functions `local_*` in `worker.c`.
The donor edits above add the entry-name and job-id checks for the same reason, in the places a donor is exposed.

## Build record (2026-12-17, Windows, no administrator rights)

Tools, each downloaded into its own new directory and checked against its SHA-256 before it was unpacked.
Nothing was installed and no system setting was changed; the build script sets PATH only inside its own process.

| Tool | Source | Bytes | SHA-256 |
| --- | --- | --- | --- |
| ps5-payload-dev SDK v0.50 (zip) | `https://github.com/ps5-payload-dev/sdk/releases/download/v0.50/ps5-payload-sdk.zip` | 8839112 | `2993a69e52fea04a32bf1753318fc60b3f918ab635bdf946870e7d1849557bb2` (the pinned value; matches) |
| LLVM/Clang 19.1.7 for Windows (`clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz`) | `https://github.com/llvm/llvm-project/releases/download/llvmorg-19.1.7/clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz` | 845236708 | `b4557b4f012161f56a2f5d9e877ab9635cafd7a08f7affe14829bd60c9d357f0` |
| w64devkit 2.12.1 (`w64devkit-x64-2.12.1.7z.exe`, read as an archive, never started) | `https://github.com/skeeto/w64devkit/releases/download/v2.12.1/w64devkit-x64-2.12.1.7z.exe` | 69548888 | `4b83a2d99084cd47a63d7845cfcf6cb21423a2b941ef59f7b17d152d82e3333a` (equals the digest GitHub shows for the asset) |

Limit of the check: GitHub publishes no digest for the LLVM 19.1.7 asset (its release metadata has an empty digest
field), so the LLVM value above was recorded from the official HTTPS download and is "trust on first use". The
download completed with exactly the byte count GitHub lists. The release also carries a detached signature
(`.sig`); it was not checked because that needs the LLVM release signing keys, a further download that was out of
scope. `clang --version` reports `clang version 19.1.7`.

How it is driven: the SDK's own `bin/prospero-clang` is a bash script that needs `llvm-config` and a Unix layout, and
its `win/prospero-clang.cmd` fails on arguments such as `-std=gnu11` (cmd.exe splits them at "="). So
`build-windows.ps1` writes a POSIX `sh` equivalent of `bin/prospero-clang` (same flags) for the make tool's busybox
`sh`, puts the SDK's `win/prospero-lld.exe` and LLVM's `ld.lld.exe` on PATH for the link step, and runs GNU make 4.4.1
from w64devkit. It adds `-Wl,--hash-style=gnu`: the SDK's Linux link script passes that, its Windows
`prospero-lld.exe` does not, and without it the output has an extra `.hash` section.

Control experiment (toolchain fidelity): upstream's GarlicTransfer local worker source (`poc/local_worker`, commit
`968de69`), built with this Windows toolchain, produced a file with SHA-256
`69d553d2c24a9152bfed9e7dcdb843c85ff63748043f7f60aaf5b41e08740f4d`, 230672 bytes, which is byte for byte upstream's
prebuilt `garlic-local-worker.elf`. Without the `--hash-style=gnu` flag the result was 64 bytes larger (extra `.hash`
section). So for that source this toolchain is the same as the one upstream used. (That control file was built in
a scratch folder and is not kept in the repository.)

Second control: garlic-worker v1.7.9 unmodified, built the same way with a dummy key, does NOT equal upstream's
prebuilt `garlic-worker-ps5.elf` (264016 bytes, unstripped). That is expected: its `.comment` section names
Ubuntu clang 18.1.3, Debian clang 18.1.8 and LLD 18.1.8, a different compiler and SDK from this build, and its key is
random per build. Program headers and libraries are identical; the section list differs only by `.llvm_jump_table_sizes`
(present here, absent upstream) and `.text` differs (116102 against 117846 bytes).

Outputs (in `ps5-worker/dist/`, not tracked by git; each has `.sha256`, `.build.log`, `.audit.json`):

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `xeno-donor-worker.elf` (this directory, `v1.7.9-xeno5`, no compiled-in host) | 231656 | `5c17a91db032489cc5e1aa598bbbfaf5710f8d5d6dc36ace7bb297f2278f75cd` |
| `xeno-donor-worker.elf` (`v1.7.9-xeno4`, four connections; still accepted by the app) | 231656 | `7508372824101801fff593ce5a15ec4bb01579663a02df81793a3b0b8c3efbba` |
| `xeno-donor-worker.elf` (`v1.7.9-xeno3`, bigger socket buffers; still accepted by the app) | 231656 | `833fe5cc421c80f65f44bb9cd4ce9fbd697cc377921be06afd3c8d48204b1795` |
| `xeno-donor-worker.elf` (`v1.7.9-xeno2`, held polls, before the buffer change; still accepted by the app) | 231656 | `41f31f8933748032d576374dd4563b57e6b941020f3decf59552769d92173895` |
| `xeno-donor-worker.elf` (`v1.7.9-xeno1`, the build before held polls; still accepted by the app) | 231656 | `8ebcace93e0209dc18a5e7a88b3e27204a3bd214e304a9836427a59a0cc632ee` |
| `xeno-ps5-worker.elf` (the local helper in `ps5-worker/`, `v1.6.6-xeno1`, source unchanged) | 230672 | `c37c7f7cb07fb5c546c8d1dabe6b8efbc345edec4300a1b4e7025ece896aca55` |

Building the donor twice from two scratch folders gave the same SHA-256 both times (rechecked after the PS5-only
poll change: two builds, `8ebcace9...632ee` both times).

Rebuild after removing `src/ps4/` and polling the `ps5` queue only (2026-12-17): the donor hash changed from
`efd87510...3480` to `8ebcace9...632ee`. The only compiled difference is in `src/ps5/worker.c` (the `ps4` queue
rotation is gone): `.text` 115798 to 115718 bytes, `.rodata` 20928 to 20896 (the `...next?platform=ps4` string),
same size on disk, same libraries and headers. Removing `src/ps4/` itself cannot change the binary (those files were
never compiled); the Makefile edit is a comment. The local helper was rebuilt from unchanged source and kept its hash
`c37c7f7c...ca55`.

What `tools/xeno-elf-audit.cjs` found (it only reads bytes, it never runs the file):

- Both outputs: ELF64, little endian, type DYN, machine x86-64, OS/ABI 0 ("UNIX - System V", the same value as upstream's
  prebuilt files), 4 program headers (3 PT_LOAD plus PT_DYNAMIC, 16384-byte alignment), the same section list as
  upstream's stripped local worker, and the same 7 needed libraries (`libkernel_sys`, `libkernel`, `libSceSystemService`,
  `libSceUserService`, `libSceFsInternalForVsh`, `libSceNet`, `libSceLibcInternal`, all `.sprx`).
- Donor against upstream's unstripped prebuilt `garlic-worker-ps5.elf`: same header fields, program headers and
  libraries; no `.comment`, `.symtab`, `.strtab` (stripped); `.text` is 115798 bytes against 117846 (self-update and
  upstream default removed), `.rodata` 20928 against 20896.
- Donor strings that look like a host name, IP address or URL: none. The strings `garlicsaves`, `changeme`,
  `api/worker/update` and `9021` do not occur. The only mentions of "garlic" are log prefixes and the two mount point
  names `/data/garlic_mnt` and `/data/garlic_mnt_w%d`.
- Local helper (`xeno-ps5-worker.elf`): it still contains `garlicsaves.com`, `127.0.0.1` and `api/worker/update`.
  Those are upstream's dead strings (the default host in `config.c` and the self-update code in `worker.c`); the
  helper's entry point never starts the code that uses them (see `../NO-CLOUD-AUDIT.md`). They are in upstream's own
  prebuilt local worker too.

Not verified: the ELF has not been run, loaded or sent anywhere (no console was contacted); C behaviour was checked
only by compiling for the PS5 target, by reading, and by a host compile of the two new pure helper functions
(`zip_entry_name_safe`, `xeno_job_id_ok`) with 25 accept/reject cases, which passed. The download steps of
`build-windows.ps1` were run by hand with the same URLs and hashes; the script itself was run with `-NoDownload`.
