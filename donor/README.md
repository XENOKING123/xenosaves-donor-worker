# xeno-donor-worker

The XenoSaves donor worker (`XenoDonor.elf`): a PS5 save worker that connects OUT from a donor's
jailbroken console to a XenoSaves server, pulls save jobs (decrypt, encrypt, resign, re-region),
processes them on the console and uploads the results. It speaks the same volunteer-worker HTTP
protocol as garlic-worker v1.7.9 (`/api/worker/next`, `/jobs/<id>/files`, `/status`, `/log`,
`/result/...`), so the same server can serve either.

Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.

- For donors: read `../DONOR.md`.
- What differs from upstream, line by line: `XENO-CHANGES.md`.
- Upstream hashes, the reverse patch and the provenance test: `UPSTREAM-SOURCES.json`,
  `XENO-UPSTREAM-REVERSE.diff`, `tests/xeno-donor-provenance.test.js`.
- Build: `..\build-windows.ps1 -Target donor` on Windows, or `make PS5_PAYLOAD_SDK=/path/to/sdk` with the
  official ps5-payload-dev SDK. Output: `xeno-donor-worker.elf`.
- PS5 only: upstream's PS4 sources (`src/ps4/`) are not shipped (they contain a self-update path), and the worker
  polls the `ps5` queue only. See "Removed: src/ps4" in `XENO-CHANGES.md`.
- `README.upstream.md` and `Makefile.upstream` are the unchanged upstream originals.

The upstream credits are in `README.upstream.md` and `NOTICE`.
