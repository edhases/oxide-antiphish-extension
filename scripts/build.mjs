// Zero-dependency build: assembles dist/<variant>/ for the four targets
// (chrome-mv3, chrome-mv2, firefox-mv2, firefox-mv3) and zips each with
// SHA-256 checksums. Run: node scripts/build.mjs [--version 1.0.1]
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VARIANTS = ['chrome-mv3', 'chrome-mv2', 'firefox-mv2', 'firefox-mv3'];
const SRC_DIRS = ['src', '_locales', 'icons'];

const argVersion = (() => {
  const i = process.argv.indexOf('--version');
  return i >= 0 ? process.argv[i + 1] : null;
})();

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files) {
  // files: [{name (posix), data:Buffer}] -> zip Buffer (deflate, fixed date 1980-01-01 for reproducibility)
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files.slice().sort((a, b) => a.name.localeCompare(b.name))) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);
    const comp = deflateRawSync(f.data, { level: 9 });
    const lh = Buffer.alloc(30);
    lh.writeUInt32BE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(8, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32BE(crc, 14); lh.writeUInt32BE(comp.length, 18); lh.writeUInt32BE(f.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32BE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(8, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32BE(crc, 16); ch.writeUInt32BE(comp.length, 20); ch.writeUInt32BE(f.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32BE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32BE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32BE(cdSize, 12); end.writeUInt32BE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function listFiles(dir, base, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listFiles(p, base, out);
    else out.push({ name: relative(base, p).split('\\').join('/'), data: readFileSync(p) });
  }
  return out;
}

if (!existsSync(join(root, 'icons', 'icon128.png'))) {
  execFileSync(process.execPath, [join(root, 'scripts', 'gen-icons.mjs')], { stdio: 'inherit' });
}

for (const variant of VARIANTS) {
  const manifestSrc = join(root, 'manifests', variant + '.json');
  const manifest = JSON.parse(readFileSync(manifestSrc, 'utf8'));
  if (argVersion) manifest.version = argVersion;
  const outDir = join(root, 'dist', variant);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const d of SRC_DIRS) cpSync(join(root, d), join(outDir, d), { recursive: true });
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const files = listFiles(outDir, outDir, []);
  const zipped = zip(files);
  const zipName = `oxide-antiphish-extension-${variant}-v${manifest.version}.zip`;
  writeFileSync(join(root, 'dist', zipName), zipped);
  const sha = createHash('sha256').update(zipped).digest('hex');
  writeFileSync(join(root, 'dist', zipName + '.sha256'), sha + '  ' + zipName + '\n');
  const total = files.reduce((s, f) => s + f.data.length, 0);
  console.log(`${variant}: ${files.length} files, ${total} bytes unpacked, ${zipped.length} bytes zip, sha256 ${sha.slice(0, 16)}…`);
}
console.log('Build OK -> dist/');
