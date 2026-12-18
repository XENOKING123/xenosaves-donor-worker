// Checks for the XenoSaves donor worker source (ps5-worker/donor/).
//
// Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
//
// These tests cannot compile or run the PS5 ELF on the test machine. What they DO prove:
//   - every file that is not declared as modified is byte-identical to upstream garlic-worker v1.7.9
//     (SHA-256 values recorded in UPSTREAM-SOURCES.json, with line endings normalised to LF);
//   - the eight modified files turn back into the exact upstream bytes when the recorded reverse patch
//     (XENO-UPSTREAM-REVERSE.diff) is applied, so the edits are exactly the ones in XENO-CHANGES.md;
//   - nothing the entry point can reach opens a connection to any host except the one in config.ini,
//     the build contains no default host and no self-update / code-download path;
//   - the ELF inspector parses ELF bytes and finds host names, and, when a built ELF exists in
//     ps5-worker/dist (never tracked), that ELF has no host name and matches its .sha256 file.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');           // ps5-worker/donor
const worker = path.resolve(root, '..');         // ps5-worker
const audit = require('../tools/xeno-elf-audit.cjs');

const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? (entry.name === 'node_modules' ? [] : walk(full)) : [full];
});
const rel = full => path.relative(root, full).split(path.sep).join('/');

const ATTRIBUTION = 'Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.';
const upstream = JSON.parse(read('UPSTREAM-SOURCES.json'));
const MODIFIED = ['src/config.c', 'src/config.h', 'src/log.c', 'src/log.h', 'src/ps5/http.c', 'src/ps5/main.c', 'src/ps5/worker.c', 'src/zip.c'];

// ---- a small exact unified-diff applier (no fuzz): enough to run the recorded reverse patch ------------------
function parsePatch(text) {
  const files = new Map();
  let cur = null, hunk = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('--- a/')) { cur = { path: line.slice(6), hunks: [] }; files.set(cur.path, cur); hunk = null; continue; }
    if (line.startsWith('+++ b/')) continue;
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && cur) { hunk = { oldStart: +m[1], oldLen: m[2] === undefined ? 1 : +m[2], lines: [] }; cur.hunks.push(hunk); continue; }
    if (hunk && /^[ +\-\\]/.test(line)) hunk.lines.push(line);
  }
  return files;
}
function applyPatch(content, filePatch) {
  const src = content.split('\n');
  const out = [];
  let pos = 0;
  for (const h of filePatch.hunks) {
    const start = h.oldLen === 0 ? h.oldStart : h.oldStart - 1;
    while (pos < start) out.push(src[pos++]);
    for (const l of h.lines) {
      const tag = l[0], body = l.slice(1);
      if (tag === '\\') continue;
      if (tag === ' ' || tag === '-') {
        if (src[pos] !== body) throw new Error(`patch does not apply at line ${pos + 1}: expected ${JSON.stringify(body)}, found ${JSON.stringify(src[pos])}`);
        if (tag === ' ') out.push(body);
        pos++;
      } else out.push(body);
    }
  }
  while (pos < src.length) out.push(src[pos++]);
  return out.join('\n');
}

// ---- C source helpers --------------------------------------------------------------------------------------
const stripComments = c => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'])\/\/.*$/gm, '$1');
const makefile = read('Makefile');
const compiled = makefile.match(/src\/[A-Za-z0-9_\/]+\.c/g);
const compiledSources = [...new Set(compiled)].sort();

describe('donor source provenance', () => {
  it('records the upstream commit and one hash per shipped upstream file (37 files, no ELF files, the five PS4 sources recorded as not shipped)', () => {
    expect(upstream.commit).toBe('59dcf6472c31f0f48ac7976a38b34ac57521d416');
    expect(upstream.version).toBe('v1.7.9');
    expect(Object.keys(upstream.files).length).toBe(37);
    expect(Object.keys(upstream.files).filter(n => /(^|\/)ps4(\/|$)/i.test(n))).toEqual([]);
    expect(Object.keys(upstream.removed_not_shipped.files).sort()).toEqual(
      ["src/ps4/http.c", "src/ps4/main.c", "src/ps4/savedata.c", "src/ps4/savedata.h", "src/ps4/worker.c"]);
    for (const name of Object.keys(upstream.files)) expect(name.endsWith('.elf'), name).toBe(false);
  });

  it('has exactly the upstream files plus our own additions, nothing else', () => {
    const ours = new Set(['Makefile', 'NOTICE', 'README.md', 'XENO-CHANGES.md', 'XENO-SOURCES.sha256', 'XENO-UPSTREAM-REVERSE.diff',
      'UPSTREAM-SOURCES.json', '.gitattributes', 'tools/xeno-elf-audit.cjs', 'tests/xeno-donor-provenance.test.js']);
    const actual = walk(root).map(rel).sort();
    const expected = [...Object.keys(upstream.files), ...ours].sort();
    expect(actual).toEqual(expected);
  });

  it('keeps every upstream file except the eight declared ones byte-identical (LF normalised)', () => {
    const changed = [];
    for (const [file, meta] of Object.entries(upstream.files)) {
      if (sha(fs.readFileSync(path.join(root, file))) !== meta.lf_sha256) changed.push(file);
    }
    expect(changed.sort()).toEqual(MODIFIED);
  });

  it('turns each modified file back into the upstream bytes with the recorded reverse patch', () => {
    const patch = parsePatch(read('XENO-UPSTREAM-REVERSE.diff'));
    expect([...patch.keys()].sort()).toEqual(MODIFIED);
    for (const file of MODIFIED) {
      const restored = applyPatch(read(file), patch.get(file));
      expect(sha(Buffer.from(restored, 'utf8')), file).toBe(upstream.files[file].lf_sha256);
    }
  });

  it('has XENO-SOURCES.sha256 matching the current src tree and Makefile exactly', () => {
    const lines = read('XENO-SOURCES.sha256').split('\n').filter(Boolean);
    const listed = new Map(lines.map(line => {
      const m = /^([0-9a-f]{64}) {1,2}\*?(.+)$/.exec(line);
      expect(m, line).not.toBeNull();
      return [m[2], m[1]];
    }));
    const actual = walk(path.join(root, 'src')).map(rel).concat('Makefile').sort();
    expect([...listed.keys()].sort()).toEqual(actual);
    for (const file of actual) expect(sha(fs.readFileSync(path.join(root, file))), file).toBe(listed.get(file));
  });

  it('carries the exact attribution line in every edited or new file that needs one', () => {
    for (const file of [...MODIFIED, 'Makefile', 'NOTICE', 'README.md', 'XENO-CHANGES.md', 'tools/xeno-elf-audit.cjs', 'tests/xeno-donor-provenance.test.js']) {
      expect(read(file).includes(ATTRIBUTION), file).toBe(true);
    }
    expect(fs.readFileSync(path.join(worker, 'build-windows.ps1'), 'utf8')).toContain(ATTRIBUTION);
    expect(fs.readFileSync(path.join(worker, 'DONOR.md'), 'utf8')).toContain(ATTRIBUTION);
    expect(read('LICENSE').startsWith('                    GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007')).toBe(true);
  });

  it('contains no prebuilt ELF and no file that starts with the ELF signature', () => {
    for (const full of walk(root)) {
      expect(path.extname(full)).not.toBe('.elf');
      const head = Buffer.alloc(4);
      const fd = fs.openSync(full, 'r');
      fs.readSync(fd, head, 0, 4, 0);
      fs.closeSync(fd);
      expect(head.readUInt32BE(0) === 0x7f454c46, rel(full)).toBe(false);
    }
  });

  it('keeps every text file on LF line endings', () => {
    for (const full of walk(root)) expect(fs.readFileSync(full).includes(Buffer.from('\r\n')), rel(full)).toBe(false);
    expect(read('.gitattributes')).toContain('eol=lf');
  });

  it('does not mention any assistant or code-generation tool in the new or edited files', () => {
    const banned = new RegExp(['cla' + 'ude', 'anthro' + 'pic', 'chat' + 'gpt', 'open' + 'ai', 'co' + 'pilot',
      'gem' + 'ini', 'large language', 'A' + 'I-generated', 'generated by (an )?A' + 'I'].join('|'), 'i');
    for (const file of [...MODIFIED, 'Makefile', 'NOTICE', 'README.md', 'XENO-CHANGES.md', 'XENO-SOURCES.sha256', 'tools/xeno-elf-audit.cjs']) {
      expect(banned.test(read(file)), file).toBe(false);
    }
    for (const file of ['DONOR.md', 'build-windows.ps1']) expect(banned.test(fs.readFileSync(path.join(worker, file), 'utf8')), file).toBe(false);
  });
});

describe('the donor build never contacts a host that is not in the donor config', () => {
  const code = Object.fromEntries(compiledSources.map(f => [f, stripComments(read(f))]));
  const all = Object.values(code).join('\n');

  it('compiles the same source list as upstream minus the PS4 files', () => {
    const upstreamMake = read('Makefile.upstream');
    const upstreamPs5 = [...new Set(upstreamMake.match(/src\/(?!ps4)[A-Za-z0-9_\/]+\.c/g))].sort();
    expect(compiledSources).toEqual(upstreamPs5);
  });

  it('has no default server: empty host and key defaults, upstream default host removed', () => {
    expect(code['src/config.c']).toContain('#define XENO_SERVER_HOST ""');
    expect(code['src/config.c']).toContain('#define XENO_WORKER_KEY ""');
    expect(all.toLowerCase()).not.toContain('garlicsaves');
    expect(all).not.toContain('changeme');
    expect(makefile).not.toMatch(/^XENO_SERVER_HOST \?= *\S/m);
    expect(makefile).not.toContain('WORKER_KEY');
  });

  it('contains no domain name, IPv4 address or URL in any compiled source (comments removed)', () => {
    const literals = [...all.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map(m => m[1]);
    const hostLike = literals.filter(s => /\bhttps?:\/\//i.test(s) || /(^|[^A-Za-z0-9_.])(?:\d{1,3}\.){3}\d{1,3}($|[^0-9])/.test(s)
      || /(^|[^A-Za-z0-9_.-])(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|gg|tv|me|co|xyz|app|cloud|sh|ru|cn)($|[^A-Za-z0-9_-])/i.test(s));
    expect(hostLike).toEqual([]);
  });

  it('only ever connects to cfg->server_host (every network call in worker.c passes it)', () => {
    const w = code['src/ps5/worker.c'];
    // the host is the first argument of every call, except tcp_connect_server(conn, host, port)
    const calls = [...w.matchAll(/\b(http_get|http_post_json|http_post_binary|http_download_to_file|http_upload_file_chunked|tcp_connect_server|http_tcp_connect)\s*\(\s*([^,]+),\s*([^,]+),/g)];
    expect(calls.length).toBeGreaterThanOrEqual(6);
    for (const c of calls) expect((c[1] === 'tcp_connect_server' ? c[3] : c[2]).trim(), c[0]).toBe('cfg->server_host');
    for (const f of ['src/ps5/main.c', 'src/config.c', 'src/killswitch.c', 'src/log.c', 'src/util.c', 'src/zip.c', 'src/json.c']) {
      expect(code[f], f).not.toMatch(/\b(http_get|http_post_json|http_post_binary|http_download_to_file|http_upload_file_chunked|tcp_connect_server|http_tcp_connect|connect)\s*\(/);
    }
    // tcp.c hands the host it is given straight to the one connect helper; http.c resolves only the name it is given
    expect(code['src/tcp.c'].match(/http_tcp_connect\s*\(/g).length).toBe(1);
    expect(code['src/ps5/http.c']).not.toMatch(/Location:|getaddrinfo|gethostby/);
  });

  it('waits and connects to nothing until host, port and key are configured', () => {
    const main = code['src/ps5/main.c'];
    expect(code['src/config.c']).toMatch(/int config_is_ready[\s\S]*server_host\[0\] == '\\0'[\s\S]*worker_key\[0\] == '\\0'/);
    const ready = main.indexOf('config_is_ready(&cfg)');
    const loop = main.indexOf('worker_loop(&cfg)');
    const loopTcp = main.indexOf('worker_loop_tcp(&cfg)');
    expect(ready).toBeGreaterThan(0);
    expect(ready).toBeLessThan(loop);
    expect(ready).toBeLessThan(loopTcp);
    expect(main).toMatch(/NOT CONFIGURED/);
    // the poll interval can never be configured below 10 seconds
    expect(code['src/config.c']).toMatch(/XENO_MIN_POLL_SECONDS 10/);
  });

  it('cannot download or start code: no self-update, no loader port, no exec family', () => {
    expect(all).not.toContain('9021');
    expect(all).not.toContain('worker/update');
    expect(all.toLowerCase()).not.toContain('elfldr');
    expect(all).not.toMatch(/\b(execv|execve|execl|execlp|execvp|fexecve|system|popen|fork|vfork|posix_spawn|rfork)\s*\(/);
    // the only dlopen is the system library the save engine needs; upstream's was identical
    const dl = [...all.matchAll(/dlopen\s*\(\s*([^,)]+)/g)].map(m => m[1].trim());
    expect(dl).toEqual(['"libSceFsInternalForVsh.sprx"']);
    const stub = code['src/ps5/worker.c'].match(/static void worker_self_update\(worker_config_t \*cfg\) \{[\s\S]*?\n\}/)[0];
    expect(stub).not.toMatch(/http_|open\(|write\(|kill\(|connect/);
    expect(read('src/ps5/worker.c')).not.toContain('UPDATE_TMP_PATH');
  });

  it('ships no PS4 sources: no ps4 directory or file anywhere, nothing in the Makefile refers to ps4', () => {
    expect(fs.existsSync(path.join(root, 'src', 'ps4'))).toBe(false);
    const all = walk(root).map(rel);
    expect(all.filter(f => /(^|\/)ps4(\/|$)/i.test(f))).toEqual([]);
    for (const dir of fs.readdirSync(path.join(root, 'src'), { withFileTypes: true })) expect(dir.name.toLowerCase(), dir.name).not.toContain('ps4');
    expect(makefile).not.toMatch(/src\/ps4|PS4_SRCS|PS4_CFLAGS|-Isrc\/ps4/);
    expect(compiledSources.filter(f => /ps4/i.test(f))).toEqual([]);
    // the reverse patch is for the eight edited files only; none of them is a PS4 file
    expect([...parsePatch(read('XENO-UPSTREAM-REVERSE.diff')).keys()].filter(f => /ps4/i.test(f))).toEqual([]);
    // the recorded hashes of the removed files let a reviewer check they were upstream's
    for (const meta of Object.values(upstream.removed_not_shipped.files)) expect(meta.lf_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('mentions the loader port or an update download only in the documented stub comment and in documentation', () => {
    // documentation, the recorded reverse patch (it shows upstream's removed lines) and this test and the ELF
    // inspector (which look for the strings) may name them; nothing else under donor/ may.
    const documented = new Set(['XENO-CHANGES.md', 'XENO-UPSTREAM-REVERSE.diff', 'UPSTREAM-SOURCES.json',
      'tests/xeno-donor-provenance.test.js', 'tools/xeno-elf-audit.cjs']);
    const pattern = /9021|worker\/update|elfldr|self[_-]?update|127\.0\.0\.1/i;
    const offenders = [];
    for (const full of walk(root)) {
      const f = rel(full);
      if (documented.has(f)) continue;
      let text = fs.readFileSync(full, 'utf8');
      if (f === 'src/ps5/worker.c') {
        // the one allowed place: the comment block above the stub declaration, plus the stub itself and its two call sites
        const block = text.match(/\/\* XenoSaves: self-update is removed at compile time\.[\s\S]*?\*\/\nstatic void worker_self_update\(worker_config_t \*cfg\);/);
        expect(block, 'documented stub comment').not.toBeNull();
        expect(block[0]).toContain('9021');
        text = text.replace(block[0], '');
        // what is left may only call or define the stub, or say in a comment that the update is disabled
        text = text.split('\n').filter(line => !/worker_self_update\(cfg\);|static void worker_self_update\(worker_config_t \*cfg\) \{|Self-update is disabled|self-update is disabled|see worker_self_update|self_update returned|^\s*\/?\*.*self-update/.test(line)).join('\n');
      }
      // the Makefile and README may say in one sentence that self-update is not compiled in, but never name a port, host or update URL
      if ((['Makefile', 'README.md'].includes(f) ? /9021|worker\/update|elfldr|127\.0\.0\.1/i : pattern).test(text)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
    // and the source that is compiled (comments removed) never has any of them
    for (const f of compiledSources) expect(/9021|worker\/update|elfldr|127\.0\.0\.1/i.test(stripComments(read(f))), f).toBe(false);
  });

  it('polls the ps5 job queue only and never asks for the ps4 queue', () => {
    const w = code['src/ps5/worker.c'];
    expect(w).toContain('"/api/worker/next?platform=ps5"');
    expect(w).not.toMatch(/platform=ps4|poll_paths|next_platform_idx|job_platform_idx/);
    expect(all).not.toMatch(/platform=ps4/);
    expect((w.match(/\/api\/worker\/next/g) || []).length).toBe(1);
    // every job is treated as a ps5 queue job unless the save itself says otherwise
    expect(w).toMatch(/int is_ps4_job = 0;/);
  });

  it('refuses unsafe archive entry names and job ids before using them as paths', () => {
    const zip = code['src/zip.c'];
    expect(zip).toContain('static int zip_entry_name_safe');
    expect(zip.indexOf('zip_entry_name_safe(name)')).toBeGreaterThan(0);
    expect(zip.indexOf('zip_entry_name_safe(name)')).toBeLessThan(zip.indexOf('"%s/%s", dest_dir, name'));
    const w = code['src/ps5/worker.c'];
    expect((w.match(/xeno_job_id_ok\(job_id\)/g) || []).length).toBe(2);
  });

  it('keeps config, log and work files under /data/xenosaves and the process name XenoDonor.elf', () => {
    expect(stripComments(read('src/config.h'))).toContain('#define XENO_CONFIG_PATH "/data/xenosaves/config.ini"');
    expect(code['src/log.c']).toContain('#define LOG_PATH "/data/xenosaves/log.txt"');
    expect(code['src/ps5/main.c']).toContain('"XenoDonor.elf"');
    expect(all).not.toContain('/data/garlic/');
    expect(all).not.toContain('garlic-worker.elf');
  });

  it('does not open the upstream log stream or any listening port except the local kill port, unless built with XENO_LOG_STREAM=1', () => {
    const main = read('src/ps5/main.c');
    const calls = [...main.matchAll(/log_stream_start\(9089\);/g)];
    expect(calls.length).toBe(2);
    for (const c of calls) expect(main.slice(Math.max(0, c.index - 40), c.index)).toContain('#ifdef XENO_ENABLE_LOG_STREAM');
    expect(makefile).toMatch(/XENO_LOG_STREAM \?= 0/);
  });
});

describe('Windows build script pins', () => {
  const script = fs.readFileSync(path.join(worker, 'build-windows.ps1'), 'utf8');
  const prov = JSON.parse(fs.readFileSync(path.join(worker, 'toolchain-provenance.json'), 'utf8'));
  it('pins the SDK to the same SHA-256 as toolchain-provenance.json and downloads only the three tools', () => {
    expect(script).toContain(prov.sdk.sha256);
    expect(script).toContain('2993a69e52fea04a32bf1753318fc60b3f918ab635bdf946870e7d1849557bb2');
    const urls = [...script.matchAll(/url = '(https:\/\/[^']+)'/g)].map(m => m[1]);
    expect(urls.length).toBe(3);
    expect(urls[0]).toMatch(/^https:\/\/github\.com\/ps5-payload-dev\/sdk\/releases\/download\/v0\.50\//);
    expect(urls[1]).toMatch(/^https:\/\/github\.com\/llvm\/llvm-project\/releases\/download\/llvmorg-19\.1\.7\//);
    expect(urls[2]).toMatch(/^https:\/\/github\.com\/skeeto\/w64devkit\/releases\/download\//);
    for (const m of script.matchAll(/sha256 = '([0-9a-f]{64})'/g)) expect(m[1]).toMatch(/^[0-9a-f]{64}$/);
  });
  it('verifies each hash before unpacking and never starts a downloaded program except the toolchain it unpacked', () => {
    expect(script.indexOf('SHA-256 mismatch')).toBeLessThan(script.indexOf('Expand-Archive'));
    expect(script.indexOf('SHA-256 mismatch')).toBeLessThan(script.indexOf('& $bsdtar -xf'));
    expect(script).not.toMatch(/Start-Process[^\n]*\$a\.archive|& \$archive|Invoke-Item|\.7z\.exe['"]?\s*(\/|-)(s|y)\b/);
    expect(script).not.toMatch(/\[Environment\]::SetEnvironmentVariable|setx |Machine'\)|\/M\b/);
  });
});

// ---- the ELF inspector --------------------------------------------------------------------------------------
function miniElf(strings) {
  // one PT_LOAD, one section (.rodata), a section header string table; just enough for parseElf
  const shstr = Buffer.from('\0.rodata\0.shstrtab\0', 'latin1');
  const body = Buffer.from(strings.join('\0') + '\0', 'latin1');
  const phoff = 64, dataOff = 64 + 56;
  const shstrOff = dataOff + body.length;
  const shoff = shstrOff + shstr.length;
  const buf = Buffer.alloc(shoff + 64 * 3);
  buf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0], 0);
  buf.writeUInt16LE(3, 16); buf.writeUInt16LE(62, 18); buf.writeUInt32LE(1, 20);
  buf.writeBigUInt64LE(0x1000n, 24); buf.writeBigUInt64LE(BigInt(phoff), 32); buf.writeBigUInt64LE(BigInt(shoff), 40);
  buf.writeUInt16LE(64, 52); buf.writeUInt16LE(56, 54); buf.writeUInt16LE(1, 56); buf.writeUInt16LE(64, 58); buf.writeUInt16LE(3, 60); buf.writeUInt16LE(2, 62);
  buf.writeUInt32LE(1, phoff); buf.writeUInt32LE(5, phoff + 4);
  body.copy(buf, dataOff); shstr.copy(buf, shstrOff);
  const sh = (i, name, type, off, size) => { const o = shoff + i * 64; buf.writeUInt32LE(name, o); buf.writeUInt32LE(type, o + 4); buf.writeBigUInt64LE(BigInt(off), o + 24); buf.writeBigUInt64LE(BigInt(size), o + 32); };
  sh(1, 1, 1, dataOff, body.length); sh(2, 9, 3, shstrOff, shstr.length);
  return buf;
}

describe('xeno-elf-audit', () => {
  it('parses ELF64 headers and sections', () => {
    const p = audit.parseElf(miniElf(['hello']));
    expect(p.header.class).toBe('ELF64');
    expect(p.header.machineName).toBe('x86-64');
    expect(p.header.type).toBe('DYN');
    expect(p.sections.map(s => s.name)).toEqual(['', '.rodata', '.shstrtab']);
    expect(() => audit.parseElf(Buffer.from('not an elf at all, just text, long enough to pass the size check....................'))).toThrow(/not an ELF/);
  });
  it('finds domain names, IPv4 addresses and URLs but not file names such as result.zip', () => {
    const hosts = audit.hostStrings(miniElf(['garlicsaves.com', 'result.zip', 'files.zip', '127.0.0.1', 'http://example.org/x', '/data/xenosaves/config.ini', 'libkernel.sprx', 'a.example.net', 'src/zip.c']));
    expect(hosts).toEqual(['127.0.0.1', 'a.example.net', 'example.org', 'garlicsaves.com', 'http://example.org/x']);
  });
});

const dist = path.join(worker, 'dist');
const donorElf = path.join(dist, 'xeno-donor-worker.elf');
describe.skipIf(!fs.existsSync(donorElf))('built donor ELF in ps5-worker/dist (untracked build output)', () => {
  it('matches its .sha256 file and is a PS5 style ELF64 x86-64 payload', () => {
    const bytes = fs.readFileSync(donorElf);
    expect(fs.readFileSync(donorElf + '.sha256', 'utf8').trim()).toBe(`${sha(bytes)} *xeno-donor-worker.elf`);
    const a = audit.audit(donorElf);
    expect(a.header.class).toBe('ELF64');
    expect(a.header.machineName).toBe('x86-64');
    expect(a.header.type).toBe('DYN');
    expect(a.needed).toEqual(['libkernel_sys.sprx', 'libkernel.sprx', 'libSceSystemService.sprx', 'libSceUserService.sprx', 'libSceFsInternalForVsh.sprx', 'libSceNet.sprx', 'libSceLibcInternal.sprx']);
  });
  it('contains no host name, no IP address, no URL, no default key and no self-update path', () => {
    const a = audit.audit(donorElf);
    expect(a.hostStrings).toEqual([]);
    expect(a.mentions.garlicsaves).toBe(0);
    expect(a.mentions['api/worker/update']).toBe(0);
    expect(a.mentions.changeme).toBe(0);
    expect(a.mentions['9021']).toBe(0);
    // PS5 queue only: the ps4 queue is never asked for, and no loader address or update URL is in the binary
    const bytes = fs.readFileSync(donorElf).toString('latin1');
    expect(bytes).toContain('/api/worker/next?platform=ps5');
    expect(bytes).not.toContain('platform=ps4');
    expect(bytes).not.toContain('127.0.0.1');
    expect(bytes.toLowerCase()).not.toContain('elfldr');
    expect(a.mentions['/data/xenosaves']).toBeGreaterThan(0);
  });
});
