const $ = id => document.getElementById(id);
const status = (message, error = false) => { $('status').textContent = message; $('status').className = error ? 'error' : ''; };
let catalogPromise;

async function catalog() {
  if (!catalogPromise) catalogPromise = fetch('./catalog.json').then(response => {
    if (!response.ok) throw Error(`索引加载失败：HTTP ${response.status}`);
    return response.json();
  }).then(data => {
    if (!Array.isArray(data.entries)) throw Error('索引格式无效');
    return data;
  });
  return catalogPromise;
}

function rank(entry, query) {
  const fields = [entry.name, entry.id, entry.repo].filter(Boolean).map(value => value.toLocaleLowerCase());
  if (fields.some(value => value === query)) return 100;
  if (fields.some(value => value.split(/[./-]/).includes(query))) return 80;
  if (fields.some(value => value.includes(query))) return 40;
  return 0;
}

async function search() {
  try {
    const data = await catalog();
    const query = $('query').value.trim().toLocaleLowerCase();
    const matches = query
      ? data.entries.map(entry => ({ entry, score: rank(entry, query) })).filter(item => item.score)
        .sort((a, b) => b.score - a.score || (b.entry.stars || 0) - (a.entry.stars || 0))
      : data.entries.map(entry => ({ entry }));
    const results = $('results'); results.replaceChildren();
    for (const { entry } of matches) results.append(resultRow(entry));
    $('listTitle').textContent = query ? '搜索结果' : '全部应用';
    $('resultCount').textContent = query ? `${matches.length} 个结果` : `${data.entries.length} 个应用`;
    status(query && !matches.length ? '没有找到匹配的 LPK v2 项目' : '');
  } catch (error) { status(error.message, true); }
}

function resultRow(entry) {
  const row = document.createElement('article'); row.className = 'catalog-row';
  const icon = document.createElement('span'); icon.className = 'app-icon';
  icon.textContent = entry.name?.[0]?.toLocaleUpperCase() || 'L';
  const info = document.createElement('div'); info.className = 'app-info';
  const title = document.createElement('div'); title.className = 'app-title';
  const name = document.createElement('h3'); name.textContent = entry.name;
  const version = document.createElement('span'); version.textContent = entry.version;
  title.append(name, version);
  const id = document.createElement('div'); id.className = 'package-id'; id.textContent = entry.id;
  const source = document.createElement('a');
  source.className = 'source-link';
  source.href = `https://github.com/${entry.repo}/tree/${entry.rev}`;
  source.target = '_blank'; source.rel = 'noopener noreferrer'; source.textContent = entry.repo;
  info.append(title, id, source);
  const button = document.createElement('button'); button.type = 'button'; button.className = 'download'; button.textContent = '下载 LPK';
  button.onclick = () => download(entry, button);
  row.append(icon, info, button);
  return row;
}

function encodeInput(packageYaml, manifestYaml, icon, files, extras) {
  const encoder = new TextEncoder();
  const pieces = [encoder.encode(packageYaml), encoder.encode(manifestYaml), icon];
  for (const file of files) pieces.push(encoder.encode(file.path), file.bytes);
  for (const file of extras) pieces.push(encoder.encode(file.path), file.bytes);
  const total = pieces.reduce((sum, piece) => sum + 4 + piece.length, 8);
  if (total > 64 * 1024 * 1024) throw Error('项目静态文件超过浏览器打包上限 64 MiB');
  const input = new Uint8Array(total), view = new DataView(input.buffer);
  let offset = 0;
  const append = piece => { view.setUint32(offset, piece.length, true); offset += 4; input.set(piece, offset); offset += piece.length; };
  pieces.slice(0, 3).forEach(append);
  view.setUint32(offset, files.length, true); offset += 4;
  pieces.slice(3, 3 + files.length * 2).forEach(append);
  view.setUint32(offset, extras.length, true); offset += 4;
  pieces.slice(3 + files.length * 2).forEach(append);
  return input;
}

async function asset(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`项目文件下载失败：HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function buildInWasm(input) {
  const worker = new Worker('./worker.js', { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = event => event.data.ok ? resolve(event.data.bytes) : reject(Error(event.data.error));
    worker.onerror = event => reject(Error(event.message));
    worker.postMessage(input.buffer, [input.buffer]);
  }).finally(() => worker.terminate());
}

async function download(entry, button) {
  button.disabled = true;
  try {
    status(`正在读取 ${entry.repo} 的清单和项目文件…`);
    const root = `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}`;
    const [packageBytes, manifestBytes, icon, deployParams, ...content] = await Promise.all([
      asset(entry.packageUrl || `${root}/package.yml`),
      asset(entry.manifestUrl || `${root}/lzc-manifest.yml`),
      entry.iconUrl ? asset(entry.iconUrl) : Promise.resolve(new Uint8Array()),
      entry.deployParamsUrl ? asset(entry.deployParamsUrl) : Promise.resolve(new Uint8Array()),
      ...(entry.contentFiles || []).map(file => asset(file.url)),
    ]);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const packageYaml = decoder.decode(packageBytes);
    const manifestYaml = decoder.decode(manifestBytes);
    const files = (entry.contentFiles || []).map((file, index) => ({ path: file.path, bytes: content[index] }));
    const extras = [];
    if (entry.deployParamsUrl) extras.push({ path: 'deploy_params.yml', bytes: deployParams });
    if (entry.composeOverrideYaml) extras.push({ path: 'compose.override.yml', bytes: new TextEncoder().encode(entry.composeOverrideYaml) });
    status(`正在用 Rust/Wasm 打包 ${entry.name}…`);
    const bytes = await buildInWasm(encodeInput(packageYaml, manifestYaml, icon, files, extras));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/x-tar' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${entry.id}-v${entry.version}.lpk`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(`已下载 ${link.download}（${(bytes.byteLength / 1024).toFixed(1)} KiB）`);
  } catch (error) { status(error instanceof TypeError ? '项目文件无法在浏览器中读取（网络或跨域限制）' : error.message, true); }
  finally { button.disabled = false; }
}

$('query').oninput = search;
status('正在加载应用索引…');
search();
