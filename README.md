# XenoSaves donor worker

`xeno-donor-worker.elf` (it shows up on the console as `XenoDonor.elf`) is a small program for a **jailbroken
PS5**. You load it on your own console, you tell it which XenoSaves server to talk to, and from then on your console
helps that server do save work (decrypt, encrypt, re-sign, change region) for other people. It is free software
(GPL-3.0). This repository is its complete source.

Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.

Version: `v1.7.9-xeno2` (a fork of garlic-worker v1.7.9, upstream commit `59dcf6472c31f0f48ac7976a38b34ac57521d416`). Since `v1.7.9-xeno1` the only change is that the worker asks a XenoSaves server to hold its "any work?" request open, so it takes a job the moment one exists instead of up to a minute later (see `donor/XENO-CHANGES.md`).

Pre-release `v1.7.9-xeno3` (source in this repository, file attached to its own pre-release): the only change since `v1.7.9-xeno2` is bigger socket buffers in `src/ps5/http.c` (`http_tcp_connect`), because on the one console it was measured on, transfers to a server 70 ms away ran at about 1.2 MB/s down and 0.3 MB/s up with the default buffers. SHA-256 of that file: `833fe5cc421c80f65f44bb9cd4ce9fbd697cc377921be06afd3c8d48204b1795` (231656 bytes; built twice, same hash). It has not been run on a console yet, so the table below still describes `v1.7.9-xeno2`.

Status: Tested live on one jailbroken PS5 (firmware 12.40) against one XenoSaves server on the same network: three PS5 save decrypt jobs ran through it and came back byte-identical to a trusted console, pause and revoke from the server stopped it at once, and it could be stopped and replaced afterwards. Not tested: encrypt or resign through a donor, files over 3 MB, other firmware versions, other consoles, TLS or the internet, long uptime.

## How it works, in plain words

There are two kinds of people:

- The **owner** runs a XenoSaves server. The owner decides who may donate: the owner approves a donor and gives that
  donor a personal key. Nobody can join without the owner's approval, and the owner can switch a key off at any time.
- A **donor** owns a jailbroken PS5 and wants to lend it. The donor loads this ELF and writes the server address and
  the key into a small text file.

After that the ELF only makes **outgoing** connections, from the console to the server you configured, and asks over
and over "is there a job for me?". A job is somebody's save data. The console opens it with its own save functions,
does the work, uploads the result and deletes its temporary copy. Nothing else on your console is used: no game is
started, and your own saves are not read or changed.

Community consoles are off by default, at both ends: the server keeps them off until the owner switches them on, and
the XenoSaves app keeps a user's saves off them until that user allows it. The owner also has to approve each donor.

## Set it up (donor)

1. Get from the owner: the ELF (or download it from the release), and your personal **worker key**.
2. Check the file before you send it. The SHA-256 of the file in this release must be exactly:

   ```
   41f31f8933748032d576374dd4563b57e6b941020f3decf59552769d92173895
   ```

   Windows: `certutil -hashfile xeno-donor-worker.elf SHA256`. Linux or macOS: `sha256sum xeno-donor-worker.elf`.
   If the number differs, do not load it. (Size: 231656 bytes.)
3. Send the ELF to your console's payload loader the way you send any other payload (see `DONOR.md`).
4. The first start creates `/data/xenosaves/config.ini` with empty values, shows "XenoSaves donor worker: NOT
   CONFIGURED" and then only waits. It makes no connection until the file is complete.
5. Edit `/data/xenosaves/config.ini` on the console (FTP or a file manager). Plain text, one `key=value` per line:

   ```
   serverHost=donate.example.org
   serverPort=80
   workerKey=PASTE-THE-KEY-YOU-WERE-GIVEN
   pollInterval=60
   ```

   | Key | Meaning | Default |
   | --- | --- | --- |
   | `serverHost` | Host name or IP address of the XenoSaves server the owner gave you. Required. | empty (there is no built-in server) |
   | `serverPort` | TCP port of that server. | 80 |
   | `workerKey` | Your personal key. Required. Do not share it and do not reuse it anywhere. | empty |
   | `pollInterval` | Seconds between "any job for me?" checks while idle. Never below 10. | 60 |

   `DONOR.md` lists the optional keys too (`httpConcurrentWorkers`, `killPort`, `workDir`). The values above are
   examples; use what you were given.
6. Within about 30 seconds the program notices the finished file and starts: "XenoSaves donor worker started". You
   do not have to send it again.

To stop it: send the single word `kill` to the console's kill port from your own network (default 8088), or put the
console in rest mode.

## Safety notes (read these)

- **Plain HTTP only.** The PS5 side has no TLS. The worker key and the save data cross the network unencrypted
  unless the server is reached over a protected link. Treat the key as a password that only opens the job queue.
- **No default host.** A fresh build contains no server name at all. It talks only to the host you write into
  `config.ini`, and it does nothing at all until the file is complete.
- **Never expose ports.** The ELF needs one thing: an outgoing connection. Do not create a port forward, UPnP entry
  or DMZ for it, for the payload loader port, or for the kill port. A loader reachable from the internet lets
  anyone run code on your console.
- **You see other people's saves.** A job's files, which can contain a PSN account id, in-game names and progress,
  sit on your console while the job runs. Only lend your console to an owner you trust.
- **The server cannot push code to your console.** Upstream's worker could replace itself with a file sent by its
  server. That code is removed here. To update, you load a new ELF yourself. The worker polls the `ps5` job queue
  only.
- **Donors are untrusted by the owner.** The owner has no way to know what a donor's console really did. A server
  that uses donors must treat every result that comes back as untrusted data and check it before it is passed on;
  only the owner approves donors, and a key can be switched off at any time.
- Risks that come with any payload on a jailbroken console stay with you: a crash can need a restart, and running
  unofficial software is against the console's terms of service. We cannot promise anything about bans.

## What is in this repository

| Path | What it is |
| --- | --- |
| `donor/` | The complete source of the ELF: `src/`, `Makefile`, the licence, the upstream attribution (`NOTICE`), every change from upstream (`XENO-CHANGES.md`), the reverse patch to upstream's exact files (`XENO-UPSTREAM-REVERSE.diff`), upstream hashes (`UPSTREAM-SOURCES.json`), our source hashes (`XENO-SOURCES.sha256`), a read-only ELF inspector (`tools/`) and tests (`tests/`). |
| `DONOR.md` | The long guide for donors: what it sees and does, config, stopping it, files on the console, the GPL source offer. |
| `build-windows.ps1` | Builds the ELF on Windows with pinned, hash-checked tools. |
| `toolchain-provenance.json` | Record of the SDK pin (read by the provenance test). |
| `xeno-donor-worker.elf.sha256` | The SHA-256 of the released ELF. |
| `LICENSE` | GNU GPL version 3 (the same text as `donor/LICENSE`, unchanged from upstream). |

The ELF itself is not stored in the source tree; it is attached to the GitHub release.

`donor/XENO-CHANGES.md` mentions `../src` and `../NO-CLOUD-AUDIT.md` in its comparison with an older base: those belong to
XenoSaves' separate local helper for the owner's own console, which is not part of this repository and not needed to
build the donor ELF.

## Build it yourself

Windows, no administrator rights needed, about 920 MB of downloads the first time (mostly LLVM):

```
powershell -ExecutionPolicy Bypass -File build-windows.ps1 -Target donor
```

Always pass `-Target donor`. The script downloads three pinned tools into `%LOCALAPPDATA%\xeno-ps5-toolchain`,
compares each file with the SHA-256 below **before** unpacking it, checks that the sources match
`donor/XENO-SOURCES.sha256`, builds in a scratch folder and writes `dist\xeno-donor-worker.elf`, a `.sha256`, an
inspection report and the build log. Nothing is installed and no system setting is changed.

Linux or macOS: install the ps5-payload-dev SDK v0.50 and run `make PS5_PAYLOAD_SDK=/path/to/ps5-payload-sdk` inside
`donor/`. (The released file was built on Windows; a Linux build with a different compiler build may not give the
same bytes.)

Optional compiled-in defaults (config.ini always wins): `-ServerHost <host> -ServerPort <port>` on Windows, or
`make XENO_SERVER_HOST=... XENO_SERVER_PORT=...`. A build without them has no host name inside.

### Toolchain used for the released file

| Tool | Version | Source | Bytes | SHA-256 |
| --- | --- | --- | --- | --- |
| ps5-payload-dev SDK (`ps5-payload-sdk.zip`) | v0.50 | `https://github.com/ps5-payload-dev/sdk/releases/download/v0.50/ps5-payload-sdk.zip` | 8839112 | `2993a69e52fea04a32bf1753318fc60b3f918ab635bdf946870e7d1849557bb2` |
| LLVM/Clang for Windows (`clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz`) | 19.1.7 | `https://github.com/llvm/llvm-project/releases/download/llvmorg-19.1.7/clang+llvm-19.1.7-x86_64-pc-windows-msvc.tar.xz` | 845236708 | `b4557b4f012161f56a2f5d9e877ab9635cafd7a08f7affe14829bd60c9d357f0` |
| w64devkit (`w64devkit-x64-2.12.1.7z.exe`, read as an archive, never started; provides GNU make 4.4.1 and a POSIX `sh`) | 2.12.1 | `https://github.com/skeeto/w64devkit/releases/download/v2.12.1/w64devkit-x64-2.12.1.7z.exe` | 69548888 | `4b83a2d99084cd47a63d7845cfcf6cb21423a2b941ef59f7b17d152d82e3333a` |

The build log of the released file records `clang version 19.1.7`, `GNU Make 4.4.1` and the three archive hashes
above. Unpacking uses Windows' own `tar.exe`. The optional ELF inspector needs Node.js and only reads bytes.

Honest limit: GitHub publishes no digest for the LLVM 19.1.7 asset, so its hash above was recorded from the official
HTTPS download the first time ("trust on first use"); the byte count matched what GitHub lists. The release's
detached signature was not checked.

### The released file

| | |
| --- | --- |
| File | `xeno-donor-worker.elf` |
| Version | `v1.7.9-xeno2` |
| Size | 231656 bytes |
| SHA-256 | `41f31f8933748032d576374dd4563b57e6b941020f3decf59552769d92173895` |

Building it twice from two scratch folders gave this same hash both times (checked again for this version). Not checked: a build on another PC.

## Tests

`donor/tests/xeno-donor-provenance.test.js` is a [vitest](https://vitest.dev/) test file. It checks that every file
equals the recorded hashes, that applying `XENO-UPSTREAM-REVERSE.diff` gives upstream's exact files, that no PS4 code
or self-update path is present, that no host name is compiled in, and what the ELF inspector reports.

## Licence

GNU General Public License version 3. See `LICENSE`. Upstream authors and credits are in `donor/NOTICE`.
