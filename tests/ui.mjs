import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function element(tag = 'div') {
  return { tag, children: [], value: '', textContent: '', hidden: false, disabled: false, className: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    click() { if (tag === 'a') globalThis.downloaded = this.download; },
  };
}
const elements = new Map();
for (const id of ['query','status','listTitle','resultCount','results']) elements.set(id, element());
globalThis.document = { getElementById: id => elements.get(id), createElement: element };
const sources = JSON.parse(readFileSync('web/catalog.json', 'utf8'));
const catalog = { ...sources, entries: sources.entries.map(({ packageYaml, manifestYaml, ...entry }) => ({
  ...entry,
  ...(entry.repo === 'lazycat-contrib/adminer-lzcapp'
    ? { composeOverrideYaml: 'services:\n  adminer:\n    cap_add:\n      - NET_ADMIN\n' }
    : {}),
  packageUrl: `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}/package.yml`,
  manifestUrl: `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}/lzc-manifest.yml`,
})) };
let assetFetches = 0;
globalThis.fetch = async url => {
  if (url === './catalog.json') return { ok: true, json: async () => catalog };
  if (String(url).startsWith('https://raw.githubusercontent.com/')) {
    assetFetches++;
    const adminer = sources.entries.find(entry => entry.name === 'Adminer');
    const value = String(url).endsWith('/package.yml') ? new TextEncoder().encode(adminer.packageYaml)
      : String(url).endsWith('/lzc-manifest.yml') ? new TextEncoder().encode(adminer.manifestYaml)
      : String(url).endsWith('.png') ? new Uint8Array([137,80,78,71,13,10,26,10])
      : new TextEncoder().encode('fixture');
    return { ok: true, arrayBuffer: async () => value.buffer };
  }
  throw Error(`Unexpected request ${url}`);
};
const moduleBytes = readFileSync('target/wasm32-unknown-unknown/release/browser_lpk.wasm');
globalThis.Worker = class {
  postMessage(buffer) {
    WebAssembly.instantiate(moduleBytes).then(({ instance }) => {
      const wasm = instance.exports, data = new Uint8Array(buffer), ptr = wasm.allocate(buffer.byteLength);
      new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
      wasm.build(ptr, data.length); wasm.deallocate(ptr, data.length);
      const bytes = new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()).slice();
      this.onmessage({ data: wasm.result_error() ? { ok: false, error: new TextDecoder().decode(bytes) } : { ok: true, bytes: bytes.buffer } });
    }).catch(error => this.onerror({ message: error.message }));
  }
  terminate() {}
};
const originalCreate = URL.createObjectURL;
URL.createObjectURL = blob => { globalThis.downloadedBlob = blob; return 'blob:test'; };
globalThis.setTimeout = callback => callback();
await import('../web/app.js');
await elements.get('query').oninput();
assert.equal(elements.get('results').children.length, 3);
assert.equal(assetFetches, 0);
elements.get('query').value = '不存在的项目';
await elements.get('query').oninput();
assert.equal(elements.get('results').children.length, 0);
assert.match(elements.get('status').textContent, /没有找到/);
elements.get('query').value = 'Adminer';
await elements.get('query').oninput();
assert.equal(elements.get('results').children.length, 1);
const row = elements.get('results').children[0];
assert.equal(row.children[1].children[2].textContent, 'lazycat-contrib/adminer-lzcapp');
await row.children[2].onclick();
assert.ok(assetFetches >= 2);
assert.equal(globalThis.downloaded, 'community.lazycat.app.adminer-v6.2.0.lpk');
const lpk = Buffer.from(await globalThis.downloadedBlob.arrayBuffer());
assert.ok(lpk.includes('deploy_params.yml'));
assert.ok(lpk.includes('compose.override.yml'));
assert.ok(lpk.includes('NET_ADMIN'));
assert.ok(lpk.includes('content.tar'));
URL.createObjectURL = originalCreate;
console.log('Search, no match, and indexed LPK download tests passed');
