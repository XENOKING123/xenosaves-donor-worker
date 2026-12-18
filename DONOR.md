# XenoSaves donor worker

Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.

This page is for people who want to lend their jailbroken PS5 to XenoSaves. Read all of it before you load anything.

## What it is

`XenoDonor.elf` (file name `xeno-donor-worker.elf`) is a small program you load onto your own jailbroken PS5.
Once it is configured it connects OUT, over your normal internet connection, to a XenoSaves server. It asks the
server "is there a job for me?", does the job on your console, and uploads the result. It is a fork of the public
garlic-worker (version 1.7.9) and uses the same volunteer-worker HTTP protocol, so a console that can only do saves
work for others can do it for XenoSaves too.

Your console is used because only a real, jailbroken PS5 can open and re-sign PS5 save files. Nothing else about your
console is used: no game is started and your own save data is not read or changed.

## What it sees and what it does (read this part)

**It decrypts other people's saves on your console.** Every job is somebody's save data, sent to your console by the
server. The worker mounts it with the console's own save-data functions, reads or changes it (decrypt, encrypt,
re-sign for another account, change region) and uploads the result. While it works, those files sit in
`/data/save_files` and `/data/xenosaves/work` on your console; they are deleted after each job.

Things you should know:

- Save files can contain the other person's PSN account id, game progress and in-game names. The program does not
  look at any of that beyond what the job needs, but it is on your console while the job runs.
- It sends progress and error messages about each job to the server (job id, step, error text). It writes the same
  kind of lines to `/data/xenosaves/log.txt` on your console.
- It runs with the same kind of elevated rights as every other save-tool payload, because mounting save images
  needs them. It is only as trustworthy as its source, which is why the source is public and the build is
  reproducible (see below).
- The program does **not** download or start code. Upstream's worker could replace itself with an ELF sent by its
  server; this build has that removed completely. The server can only send save data for jobs. To update, you load a
  new `XenoDonor.elf` yourself.
- It only asks the server for PS5 jobs (the `ps5` queue). Upstream's separate PS4 program, which also carried a
  self-update path, is not part of this project at all, and this worker never asks for the `ps4` queue, so PS4 jobs
  are never sent to your console.
- It does not open a listening port for outsiders, except the small "kill" port described under "How to stop it".
- It only ever connects to the host you write into `config.ini`. A fresh build contains no server name at all.
- A save archive from the server cannot write outside the work folder: entry names with `..` or an absolute path
  are skipped, and job ids that are not plain letters, digits, `-` and `_` are refused.
- The connection is plain HTTP. The PS5 client has no TLS, so the key and the save data are readable by anyone on
  the path between you and the server unless the server is reached over a protected link. Treat the worker key as a
  password that only gives access to the job queue, and do not reuse it anywhere.

Risks that stay with you, as with any payload on a jailbroken console: a crash can need a console restart, and
running unofficial software is against the console's terms of service. We have not been able to promise anything
about bans.

## Before you start

1. A PS5 with a jailbreak that lets you send ELF payloads (the "elf loader", normally listening on TCP port 9021 on
   your own network).
2. The ELF, its `.sha256` file, and a worker key from the person who runs the XenoSaves server. Check the hash on your PC
   before you send the file:
   `certutil -hashfile xeno-donor-worker.elf SHA256` (Windows) or `sha256sum xeno-donor-worker.elf` (Linux/macOS),
   and compare it with the number in `xeno-donor-worker.elf.sha256`. If it differs, do not load it.
3. A way to put a small text file on the console (an FTP payload or a file manager).

Firmware: the program is built with the official ps5-payload-dev SDK v0.50 and uses the same console interfaces as
garlic-worker 1.7.9 (the `/dev/pfsmgr` save-data interface and the system save library). It works on the firmware
versions where the jailbreak, the elf loader and garlic-worker work. We cannot test every firmware: this build has
been compiled and inspected, but it has **not** been run on a console by us yet. If it does nothing, or the console
misbehaves, stop it (below) and tell us your firmware version.

## Loading it

1. Jailbreak the console and start the elf loader as you normally do.
2. Send `xeno-donor-worker.elf` to the loader port (9021) from a computer on the same network, with the same tool you
   use for other payloads. (Only your own LAN. See "Never expose ports".)
3. On the first start the program has no server yet. It creates `/data/xenosaves/config.ini` with empty values, shows
   the notification "XenoSaves donor worker: NOT CONFIGURED", and then only waits. It makes no connection while the
   file is incomplete.
4. Edit `/data/xenosaves/config.ini` (see below). Within about 30 seconds the program notices the finished file and
   starts; you do not need to send it again. You will see "XenoSaves donor worker started".

## config.ini

Plain text, one `key=value` per line, lines starting with `#` or `;` are ignored. The program never uses a config
file outside `/data/xenosaves`, so a Garlic worker or the XenoSaves local helper on the same console keeps its own.

| Key | Meaning | Default |
| --- | --- | --- |
| `serverHost` | Host name or IP address of the XenoSaves server you were given. Required. | empty |
| `serverPort` | TCP port of the server. | 80 |
| `workerKey` | The donor key you were given. Required. | empty |
| `pollInterval` | Seconds between "any job for me?" checks when idle. The program never goes below 10. | 60 |
| `httpConcurrentWorkers` | Number of parallel job connections, 1 to 8. Leave at 1 on a console you also play on. | 1 |
| `killPort` | TCP port of the stop switch (see below). | 8088 |
| `workDir` | Scratch folder for jobs. | `/data/xenosaves/work` |

Example (placeholders, use the values you were given):

```
serverHost=donate.example.org
serverPort=80
workerKey=PASTE-THE-KEY-YOU-WERE-GIVEN
pollInterval=60
```

`connectionMode` and `tcpPort` exist as in upstream (a persistent TCP link instead of polling); use them only if the
server operator tells you to.

If the server operator turns your key off, the worker keeps running but gets refused ("Unexpected status 401" in the
log) and does no work. You can stop it at any time.

## How to stop it

Either of these works:

- From a computer on your network, send the single word `kill` to the console on port 8088
  (for example `echo kill | nc <console-ip> 8088`). The program stops immediately.
- Put the console to rest mode or restart it. Payloads do not survive that.

Do not forward port 8088 (or any other port) on your router: anyone who reaches it can stop your worker, and there
is no reason to let them.

## Never expose ports

The donor worker only needs one thing: an outgoing connection from the console to the server. It does not need, and
you must not create, any port forward, UPnP mapping or DMZ entry for it. The elf loader port 9021 and the stop
port 8088 are for your own network only. An elf loader that is reachable from the internet lets anyone run code on your
console.

## Files on your console

| Path | What it is |
| --- | --- |
| `/data/xenosaves/config.ini` | Your settings (including the key). Do not share it. |
| `/data/xenosaves/log.txt` | What the worker did, one line per event. Grows over time; delete it when it is large. |
| `/data/xenosaves/work/` | Temporary job files. Emptied after each job. |
| `/data/save_files/` | Temporary save images used while a job runs (shared with the other save workers). Do not keep your own files here: the worker clears it. |
| `/data/garlic_mnt*` | Mount points used for save images, as in upstream. |

Do not run this program at the same time as the stock Garlic worker or the XenoSaves local helper: they share the
save mounts and would interfere. Stop one before you start the other.

## Source code and the GPL

The program is free software under the GNU General Public License version 3. You are entitled to the complete
corresponding source of the ELF you were given, and this is the offer of it: the source is published in the same
public repository as the release you downloaded the ELF from. It is the `donor` folder; this file and
`build-windows.ps1` sit one level above it. (In the full XenoSaves source tree the same folder is `ps5-worker/donor`.)
If you got the ELF from somewhere else, ask whoever gave it to you for the source; the same files stay available from
the XenoSaves repository for at least three years after the last copy of that ELF version was handed out. The licence
text is in `LICENSE` in the `donor` folder. `NOTICE` names the original authors (earthonion and the garlic-worker
contributors; credits to c0w-ar, hzhreal and Team-Alua), and `XENO-CHANGES.md` lists every change from garlic-worker
1.7.9, line by line. `XENO-UPSTREAM-REVERSE.diff` turns our source back into the exact upstream files, and
`UPSTREAM-SOURCES.json` holds the upstream hashes.

### Building it yourself

Windows, no administrator rights needed: run `powershell -ExecutionPolicy Bypass -File build-windows.ps1 -Target donor`
from the folder that holds the script (the top folder of the source repository, or `ps5-worker` in the full XenoSaves
tree). Always pass `-Target donor`: the script's default also tries the separate local helper, whose source is not part
of the donor source repository. It downloads three pinned tools (the ps5-payload-dev SDK v0.50, LLVM/Clang 19.1.7, a
portable `make`), checks their SHA-256 values before unpacking anything, builds in a scratch folder and writes
`dist\xeno-donor-worker.elf` next to the script, with a `.sha256`, an inspection report and the build log. Linux or
macOS: install the SDK and run `make PS5_PAYLOAD_SDK=/path/to/ps5-payload-sdk` inside the `donor` folder. With the same
sources and the same tool versions you should get the same bytes as the published file.
