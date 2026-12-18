// Read-only inspector for PS5 payload ELF files. It only PARSES the bytes; it never executes
// the file and never contacts anything.
//
// Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
//
// Usage: node xeno-elf-audit.cjs <file.elf> [--ref <reference.elf>] [--json]
//   prints ELF header fields, program headers, sections, DT_NEEDED libraries, every host-like string
//   (domain names, IPv4 addresses, URL schemes) and, with --ref, a field by field comparison.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const OSABI = { 0: 'UNIX - System V', 3: 'GNU/Linux', 9: 'FreeBSD' };
const ETYPE = { 1: 'REL', 2: 'EXEC', 3: 'DYN', 4: 'CORE' };
const PTYPE = { 1: 'PT_LOAD', 2: 'PT_DYNAMIC', 3: 'PT_INTERP', 4: 'PT_NOTE', 6: 'PT_PHDR', 7: 'PT_TLS', 0x6474e550: 'PT_GNU_EH_FRAME', 0x6474e551: 'PT_GNU_STACK', 0x6474e552: 'PT_GNU_RELRO' };
const STYPE = { 0: 'NULL', 1: 'PROGBITS', 2: 'SYMTAB', 3: 'STRTAB', 4: 'RELA', 5: 'HASH', 6: 'DYNAMIC', 7: 'NOTE', 8: 'NOBITS', 11: 'DYNSYM', 14: 'INIT_ARRAY', 15: 'FINI_ARRAY', 0x6ffffff6: 'GNU_HASH' };

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const cstr = (buf, off) => { let e = off; while (e < buf.length && buf[e] !== 0) e++; return buf.toString('latin1', off, e); };

function parseElf(buf) {
  if (buf.length < 64 || buf.readUInt32BE(0) !== 0x7f454c46) throw new Error('not an ELF file');
  const cls = buf[4], data = buf[5];
  if (cls !== 2 || data !== 1) throw new Error(`unsupported ELF class/data ${cls}/${data} (need ELF64 little endian)`);
  const h = {
    class: 'ELF64', data: 'little endian', version: buf[6], osabi: buf[7], osabiName: OSABI[buf[7]] || `0x${buf[7].toString(16)}`, abiVersion: buf[8],
    type: ETYPE[buf.readUInt16LE(16)] || buf.readUInt16LE(16), machine: buf.readUInt16LE(18), machineName: buf.readUInt16LE(18) === 62 ? 'x86-64' : String(buf.readUInt16LE(18)),
    entry: '0x' + buf.readBigUInt64LE(24).toString(16), phoff: Number(buf.readBigUInt64LE(32)), shoff: Number(buf.readBigUInt64LE(40)), flags: buf.readUInt32LE(48),
    phentsize: buf.readUInt16LE(54), phnum: buf.readUInt16LE(56), shentsize: buf.readUInt16LE(58), shnum: buf.readUInt16LE(60), shstrndx: buf.readUInt16LE(62),
  };
  const phdrs = [];
  for (let i = 0; i < h.phnum; i++) {
    const o = h.phoff + i * h.phentsize;
    const t = buf.readUInt32LE(o);
    phdrs.push({ type: PTYPE[t] || '0x' + t.toString(16), flags: buf.readUInt32LE(o + 4), offset: Number(buf.readBigUInt64LE(o + 8)), vaddr: '0x' + buf.readBigUInt64LE(o + 16).toString(16),
      filesz: Number(buf.readBigUInt64LE(o + 32)), memsz: Number(buf.readBigUInt64LE(o + 40)), align: Number(buf.readBigUInt64LE(o + 48)) });
  }
  const sections = [];
  if (h.shoff && h.shnum) {
    const raw = [];
    for (let i = 0; i < h.shnum; i++) {
      const o = h.shoff + i * h.shentsize;
      raw.push({ nameOff: buf.readUInt32LE(o), type: buf.readUInt32LE(o + 4), flags: Number(buf.readBigUInt64LE(o + 8)), addr: Number(buf.readBigUInt64LE(o + 16)),
        offset: Number(buf.readBigUInt64LE(o + 24)), size: Number(buf.readBigUInt64LE(o + 32)), align: Number(buf.readBigUInt64LE(o + 48)) });
    }
    const strtab = raw[h.shstrndx];
    for (const s of raw) sections.push({ name: strtab ? cstr(buf, strtab.offset + s.nameOff) : '', type: STYPE[s.type] || '0x' + s.type.toString(16), addr: '0x' + s.addr.toString(16), offset: s.offset, size: s.size, flags: s.flags, align: s.align });
  }
  // DT_NEEDED via the PT_DYNAMIC segment + .dynstr
  const needed = [];
  const dynSec = sections.find(s => s.type === 'DYNAMIC');
  const dynstr = sections.find(s => s.name === '.dynstr');
  if (dynSec && dynstr) {
    for (let o = dynSec.offset; o + 16 <= dynSec.offset + dynSec.size; o += 16) {
      const tag = Number(buf.readBigInt64LE(o));
      if (tag === 0) break;
      if (tag === 1) needed.push(cstr(buf, dynstr.offset + Number(buf.readBigUInt64LE(o + 8))));
    }
  }
  return { header: h, phdrs, sections, needed };
}

// Host-like strings. A "host" here is anything the program could resolve or connect to by name or number.
const TLDS = 'com|net|org|io|dev|gg|tv|me|co|xyz|app|cloud|sh|ru|cn|uk|de|fr|eu|info|site|online|link|us|ca|au|jp|nl|se|ch|pro|club|top|live|fun|to|cc|ws|lol|so|ly|gl|im|is|it|es|br|in|kr|tk|ml|ga|cf|gq|pw|systems|network|host|store|tech|space|website|page|run|zone|ninja|rocks';
const hostRe = new RegExp(`(?<![A-Za-z0-9_.-])((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+(?:${TLDS}))(?![A-Za-z0-9_-])`, 'gi');
const ipRe = /(?<![0-9.])((?:25[0-5]|2[0-4][0-9]|1?[0-9]{1,2})(?:\.(?:25[0-5]|2[0-4][0-9]|1?[0-9]{1,2})){3})(?![0-9.])/g;
const schemeRe = /\b(?:https?|wss?|ftp):\/\/[^\s"'<>]*/gi;

function asciiStrings(buf, min = 5) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= buf.length; i++) {
    const c = i < buf.length ? buf[i] : 0;
    const printable = c >= 0x20 && c < 0x7f;
    if (printable) { if (start < 0) start = i; }
    else { if (start >= 0 && i - start >= min) out.push(buf.toString('latin1', start, i)); start = -1; }
  }
  return out;
}

function hostStrings(buf) {
  const found = new Set();
  for (const s of asciiStrings(buf, 4)) {
    for (const m of s.matchAll(hostRe)) found.add(m[1]);
    for (const m of s.matchAll(ipRe)) found.add(m[1]);
    for (const m of s.matchAll(schemeRe)) found.add(m[0]);
  }
  return [...found].sort();
}

function audit(file) {
  const buf = fs.readFileSync(file);
  const parsed = parseElf(buf);
  return { file, bytes: buf.length, sha256: sha256(buf), ...parsed, hostStrings: hostStrings(buf),
    mentions: Object.fromEntries(['garlicsaves', 'garlic', 'xenosaves', 'XenoDonor', 'XenoWorker', '/data/garlic', '/data/xenosaves', '9021', 'api/worker/update', 'changeme'].map(k => [k, asciiStrings(buf, 4).filter(s => s.includes(k)).length])) };
}

function compare(a, b) {
  const diffs = [];
  const eq = (name, x, y) => { if (JSON.stringify(x) !== JSON.stringify(y)) diffs.push({ field: name, a: x, b: y }); };
  for (const k of ['class', 'data', 'version', 'osabi', 'osabiName', 'abiVersion', 'type', 'machine', 'machineName', 'flags', 'phentsize', 'phnum', 'shentsize']) eq('header.' + k, a.header[k], b.header[k]);
  eq('program header types', a.phdrs.map(p => `${p.type}:${p.flags}:${p.align}`), b.phdrs.map(p => `${p.type}:${p.flags}:${p.align}`));
  eq('section names', a.sections.map(s => s.name), b.sections.map(s => s.name));
  eq('DT_NEEDED', a.needed, b.needed);
  const sizes = {};
  for (const s of a.sections) { const t = b.sections.find(x => x.name === s.name); if (t && t.size !== s.size) sizes[s.name] = { a: s.size, b: t.size }; }
  return { identicalBytes: a.sha256 === b.sha256, sizeA: a.bytes, sizeB: b.bytes, entryA: a.header.entry, entryB: b.header.entry, differingFields: diffs, differingSectionSizes: sizes };
}

module.exports = { parseElf, audit, compare, hostStrings, asciiStrings };

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--ref');
  const refIdx = args.indexOf('--ref');
  if (!file) { console.error('usage: node xeno-elf-audit.cjs <file.elf> [--ref <reference.elf>] [--json]'); process.exit(2); }
  const a = audit(file);
  const result = { audit: a };
  if (refIdx >= 0) { const b = audit(args[refIdx + 1]); result.reference = { file: b.file, bytes: b.bytes, sha256: b.sha256, hostStrings: b.hostStrings }; result.comparison = compare(a, b); }
  if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`${a.file}\n  bytes ${a.bytes}\n  sha256 ${a.sha256}\n  ${a.header.class} ${a.header.data} OSABI=${a.header.osabiName} type=${a.header.type} machine=${a.header.machineName} entry=${a.header.entry}`);
    console.log('  program headers:'); for (const p of a.phdrs) console.log(`    ${p.type} off=${p.offset} vaddr=${p.vaddr} filesz=${p.filesz} memsz=${p.memsz} align=${p.align} flags=${p.flags}`);
    console.log('  sections:'); for (const s of a.sections) console.log(`    ${s.name || '(null)'} ${s.type} size=${s.size}`);
    console.log('  DT_NEEDED: ' + (a.needed.join(', ') || '(none)'));
    console.log('  host-like strings: ' + (a.hostStrings.length ? a.hostStrings.join(', ') : '(none)'));
    console.log('  mentions: ' + JSON.stringify(a.mentions));
    if (result.comparison) console.log('  comparison with reference: ' + JSON.stringify(result.comparison, null, 2));
  }
}
