import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const bytes = readFileSync('target/wasm32-unknown-unknown/release/browser_lpk.wasm');
const { instance } = await WebAssembly.instantiate(bytes);
const wasm = instance.exports;
const encoder = new TextEncoder();
const compose = 'services:\n  demo:\n    cap_add:\n      - NET_ADMIN\n';
const pieces = [
  encoder.encode('package: cloud.lazycat.app.demo\nversion: 1.0.0\n'),
  encoder.encode('application:\n  subdomain: demo\n  image: docker.io/library/nginx:stable\n'),
  new Uint8Array(),
  encoder.encode('dist/index.html'),
  encoder.encode('<h1>Hello</h1>'),
  encoder.encode('compose.override.yml'),
  encoder.encode(compose),
];
const total = pieces.reduce((sum, part) => sum + 4 + part.length, 8);
const input = new Uint8Array(total);
const view = new DataView(input.buffer);
let offset = 0;
for (let index = 0; index < 3; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
view.setUint32(offset, 1, true); offset += 4;
for (let index = 3; index < 5; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
view.setUint32(offset, 1, true); offset += 4;
for (let index = 5; index < pieces.length; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
const ptr = wasm.allocate(input.length);
assert.ok(ptr);
new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
assert.equal(wasm.build(ptr, input.length), 0);
wasm.deallocate(ptr, input.length);
const archive = Buffer.from(new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()));
const directory = mkdtempSync(join(tmpdir(), 'browser-lpk-'));
try {
  const path = join(directory, 'demo.lpk');
  writeFileSync(path, archive);
  const outer = spawnSync('tar', ['tf', path], { encoding: 'utf8' });
  assert.equal(outer.status, 0, outer.stderr);
  assert.deepEqual(outer.stdout.trim().split('\n'), ['package.yml', 'manifest.yml', 'compose.override.yml', 'content.tar']);
  const override = spawnSync('tar', ['xOf', path, 'compose.override.yml'], { encoding: 'utf8' });
  assert.equal(override.status, 0, override.stderr);
  assert.equal(override.stdout, compose);
  const nested = spawnSync('tar', ['xOf', path, 'content.tar']);
  assert.equal(nested.status, 0, nested.stderr?.toString());
  const contentPath = join(directory, 'content.tar');
  writeFileSync(contentPath, nested.stdout);
  const content = spawnSync('tar', ['tf', contentPath], { encoding: 'utf8' });
  assert.equal(content.status, 0, content.stderr);
  assert.ok(content.stdout.includes('./dist/index.html'));
  console.log('Wasm LPK v2 tar smoke test passed');
} finally { rmSync(directory, { recursive: true, force: true }); }
