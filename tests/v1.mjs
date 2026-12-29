import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'lpk-v1-'));
const manifest = `package: cloud.lazycat.test.lpkv1checkd47a
name: LPK V1 Check
version: 1.0.1
description: Static V1 packaging test
application:
  subdomain: lpkv1checkd47a
  public_path:
    - /check.html
  routes:
    - /=file:///lzcapp/pkg/content/
`;
const icon = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const html = '<h1>LPK V1 Wasm d47a</h1>';
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const field = value => Buffer.concat([u32(Buffer.byteLength(value)), Buffer.from(value)]);
const input = Buffer.concat([field(''), field(manifest), field(icon), u32(1),
  field('check.html'), field(html), u32(0)]);
const { instance } = await WebAssembly.instantiate(readFileSync('target/wasm32-unknown-unknown/release/browser_lpk.wasm'));
const wasm = instance.exports;
const ptr = wasm.allocate(input.length);
new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
assert.equal(wasm.build(ptr, input.length), 0);
wasm.deallocate(ptr, input.length);
const archive = Buffer.from(new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()));
try {
  mkdirSync(join(dir, 'content'));
  for (const [path, data] of Object.entries({
    'lzc-build.yml': 'manifest: ./lzc-manifest.yml\nicon: ./icon.png\ncontentdir: ./content\n',
    'lzc-manifest.yml': manifest, 'icon.png': icon, 'content/check.html': html, 'wasm.lpk': archive,
  })) writeFileSync(join(dir, path), data);
  execFileSync('lzc-cli', ['project', 'build', '-o', 'reference.lpk'], { cwd: dir, stdio: 'inherit' });
  execFileSync('python3', ['-c', `
import io, tarfile, zipfile
def unpack(path):
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        assert sorted(z.namelist()) == ['content.tar', 'icon.png', 'manifest.yml']
        assert all(f.compress_type == zipfile.ZIP_DEFLATED for f in z.infolist())
        with tarfile.open(fileobj=io.BytesIO(z.read('content.tar'))) as t:
            files = {f.name.removeprefix('./'): t.extractfile(f).read() for f in t if f.isfile()}
        assert files == {'check.html': open('content/check.html', 'rb').read()}
        return files, z.read('manifest.yml'), z.read('icon.png')
assert unpack('wasm.lpk') == unpack('reference.lpk')
`], { cwd: dir, stdio: 'inherit' });
  if (process.argv[2]) writeFileSync(process.argv[2], archive, { flag: 'wx' });
  console.log('Wasm V1 contents match lzc-cli');
} finally { rmSync(dir, { recursive: true, force: true }); }
