import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function element(tag = 'div') {
  return {
    tag, children: [], value: '', textContent: '', hidden: false, disabled: false, className: '', style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    remove() {},
    setAttribute(name, value) { this[name] = value; },
    click() { if (tag === 'a') globalThis.downloaded = this.download; },
  };
}
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
}
function textOf(node) {
  return `${node.textContent || ''} ${(node.children || []).map(textOf).join(' ')}`;
}

const elements = new Map();
for (const id of ['query','status','listTitle','resultCount','results','appsView','statsView','stats','heroStats','filters','navApps','navStats','generatedAt']) {
  elements.set(id, element());
}
globalThis.document = {
  getElementById: id => elements.get(id),
  createElement: element,
  createElementNS: (namespace, tag) => element(tag),
};
globalThis.location = { hash: '' };
globalThis.window = { addEventListener() {} };

const sources = JSON.parse(readFileSync('tests/fixtures/catalog.json', 'utf8'));
const catalog = {
  ...sources,
  entries: sources.entries.map(({ packageYaml, manifestYaml, ...entry }) => ({
    ...entry,
    owner: entry.repo.split('/')[0],
    author: entry.name,
    description: `${entry.name} fixture description`,
    stars: entry.name === 'Adminer' ? 5 : 0,
    createdAt: '2024-01-01T00:00:00Z',
    pushedAt: '2026-12-01T00:00:00Z',
    ...(entry.name === 'Adminer' ? { composeOverrideYaml: 'services:\n  adminer:\n    cap_add:\n      - NET_ADMIN\n' } : {}),
    packageUrl: `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}/package.yml`,
    manifestUrl: `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}/lzc-manifest.yml`,
  })),
};
const pinry = catalog.entries.find(entry => entry.name === 'Pinry');
pinry.lpkVersion = 1;
pinry.packageUrl = null;
const adminer = sources.entries.find(entry => entry.name === 'Adminer');
let assetFetches = 0;
globalThis.fetch = async url => {
  if (url === './catalog.json') return { ok: true, json: async () => catalog };
  if (url === './history.jsonl') {
    return { ok: true, text: async () => [
      { date: '2026-12-11', count: 2, sources: 1, authors: 2, stars: 10, fresh30: 1, fresh90: 2 },
      { date: '2026-12-12', count: 3, sources: 1, authors: 3, stars: 15, fresh30: 2, fresh90: 3 },
    ].map(row => JSON.stringify(row)).join('\n') + '\n' };
  }
  if (String(url).startsWith('https://raw.githubusercontent.com/')) {
    assetFetches++;
    if (String(url).startsWith(pinry.manifestUrl.slice(0, -'lzc-manifest.yml'.length))) {
      assert.ok(!url.endsWith('/package.yml'));
      if (url === pinry.manifestUrl) {
        const source = sources.entries.find(entry => entry.name === 'Pinry');
        return { ok: true, arrayBuffer: async () => new TextEncoder().encode(source.packageYaml + source.manifestYaml).buffer };
      }
    }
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
globalThis.setTimeout = callback => { callback(); return 0; };

const app = await import('../web/app.js');
await app.search();
assert.equal(elements.get('results').children.length, 3);
assert.equal(assetFetches, 0);
assert.equal(elements.get('heroStats').children.length, 4);
assert.deepEqual(elements.get('filters').children.map(button => button.textContent), ['全部', '热门', '最近创建', '最近更新', 'LPK V1', 'LPK V2']);
elements.get('filters').children[4].onclick();
await app.search();
assert.equal(elements.get('results').children.length, 1);
assert.match(textOf(elements.get('results')), /LPK V1/);
await find(elements.get('results'), node => node.className === 'download').onclick();
assert.equal(globalThis.downloadedBlob.type, "application/zip");
const legacy = Buffer.from(await globalThis.downloadedBlob.arrayBuffer());
assert.equal(legacy.readUInt32LE(0), 0x04034b50);
assert.ok(!legacy.includes('package.yml'));
elements.get('filters').children[5].onclick();
await app.search();
assert.equal(elements.get('results').children.length, 2);

elements.get('filters').children[1].onclick();
await app.search();
assert.equal(elements.get('results').children.length, 1);
elements.get('filters').children[0].onclick();
await app.search();
assert.equal(elements.get('results').children.length, 3);

elements.get('query').value = '不存在的项目';
await app.search();
assert.equal(elements.get('results').children.length, 0);
assert.match(elements.get('status').textContent, /没有找到/);

globalThis.location.hash = '#stats';
app.renderRoute();
await app.renderStatsRoute();
assert.equal(elements.get('appsView').hidden, true);
assert.equal(elements.get('statsView').hidden, false);
const statsText = textOf(elements.get('stats'));
assert.match(statsText, /来源 \/ 组织/);
assert.match(statsText, /作者/);
assert.match(statsText, /每日趋势/);
assert.match(statsText, /应用总数/);

globalThis.location.hash = '';
app.renderRoute();
elements.get('query').value = 'Adminer';
await app.search();
assert.equal(elements.get('results').children.length, 1);
const button = find(elements.get('results').children[0], node => node.className === 'download');
assert.ok(button, 'download button should exist');
await button.onclick();
assert.ok(assetFetches >= 2);
assert.equal(globalThis.downloaded, 'community.lazycat.app.adminer-v6.2.0.lpk');
assert.equal(globalThis.downloadedBlob.type, "application/x-tar");
const lpk = Buffer.from(await globalThis.downloadedBlob.arrayBuffer());
assert.ok(lpk.includes('deploy_params.yml'));
assert.ok(lpk.includes('compose.override.yml'));
assert.ok(lpk.includes('NET_ADMIN'));
assert.ok(lpk.includes('content.tar'));
URL.createObjectURL = originalCreate;
console.log('Search, stats view, and indexed LPK download tests passed');
