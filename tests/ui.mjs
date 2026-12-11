import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const elements = new Map();
for (const id of ['appName','build','details','status','resolvedImage','resolvedPort','resolvedId','packageYaml','manifestYaml']) {
  elements.set(id, { value: id === 'appName' ? 'nginx' : '', textContent: '', hidden: id === 'details', disabled: false, className: '' });
}
globalThis.document = {
  getElementById: id => elements.get(id),
  createElement: () => ({ click() { globalThis.downloaded = this.download; } }),
};
globalThis.fetch = async url => {
  const endpoint = String(url);
  let body;
  if (endpoint.includes('/v2/search/repositories/')) body = { results: [{ repo_name: 'nginx', star_count: 1000, is_official: true }] };
  else if (endpoint.includes('/tags/')) body = { results: [{ name: 'latest' }] };
  else if (endpoint.includes('auth.docker.io/token')) body = { token: 'test' };
  else if (endpoint.includes('/manifests/')) body = { config: { digest: 'sha256:abc' } };
  else if (endpoint.includes('/blobs/')) body = { config: { ExposedPorts: { '80/tcp': {} } } };
  else throw Error(`Unexpected request ${endpoint}`);
  return { ok: true, json: async () => body };
};
const moduleBytes = readFileSync('target/wasm32-unknown-unknown/release/browser_lpk.wasm');
globalThis.Worker = class {
  postMessage(buffer) {
    WebAssembly.instantiate(moduleBytes).then(({ instance }) => {
      const wasm = instance.exports;
      const data = new Uint8Array(buffer);
      const ptr = wasm.allocate(data.length);
      new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
      wasm.build(ptr, data.length);
      wasm.deallocate(ptr, data.length);
      const bytes = new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()).slice();
      this.onmessage({ data: wasm.result_error()
        ? { ok: false, error: new TextDecoder().decode(bytes) }
        : { ok: true, bytes: bytes.buffer } });
    }).catch(error => this.onerror({ message: error.message }));
  }
  terminate() {}
};
const originalCreate = URL.createObjectURL;
URL.createObjectURL = () => 'blob:test';
globalThis.setTimeout = callback => callback();
await import('../web/app.js');
await elements.get('build').onclick();
assert.equal(globalThis.downloaded, 'cloud.lazycat.app.zerokaze420.nginx-v1.0.0.lpk');
assert.equal(elements.get('resolvedImage').textContent, 'docker.io/library/nginx:latest');
assert.equal(elements.get('resolvedPort').textContent, '80');
assert.equal(elements.get('details').hidden, false);
assert.ok(elements.get('manifestYaml').textContent.includes('image: "docker.io/library/nginx:latest"'));
URL.createObjectURL = originalCreate;
console.log('Single-name UI to Wasm test passed');
