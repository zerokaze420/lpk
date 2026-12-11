const $ = id => document.getElementById(id);
const status = (message, error = false) => { $('status').textContent = message; $('status').className = error ? 'error' : ''; };
const quote = value => JSON.stringify(String(value));
const safe = value => String(value).trim();

function generate() {
  const id = safe($('packageId').value);
  const version = safe($('version').value);
  const image = safe($('image').value);
  const port = Number($('port').value);
  const subdomain = safe($('subdomain').value);
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id)) throw Error('包 ID 应为小写的点分名称');
  if (!version || !image || !/^[a-z][a-z0-9-]*$/.test(subdomain) || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('请检查版本、镜像、子域名和端口');
  if (image.startsWith('embed:')) throw Error('请使用远程镜像地址');
  $('packageYaml').value = `package: ${id}\nversion: ${quote(version)}\nname: ${quote($('appName').value)}\nlocales:\n  zh-CN:\n    name: ${quote($('appName').value)}\n  en-US:\n    name: ${quote($('appName').value)}\n`;
  $('manifestYaml').value = `application:\n  subdomain: ${subdomain}\n  image: ${quote(image)}\n  routes:\n    - /=http://127.0.0.1:${port}\n`;
  status(image.startsWith('registry.lazycat.cloud/') ? '配置已生成，可直接编辑。' : '配置已生成。商店发布要求使用 registry.lazycat.cloud 镜像，请先推送镜像并更新地址。');
}

async function search() {
  const query = safe($('query').value);
  if (!query) return;
  const results = $('results');
  results.textContent = '正在搜索 Docker Hub…';
  $('search').disabled = true;
  try {
    const endpoint = `https://hub.docker.com/v2/search/repositories/?query=${encodeURIComponent(query)}&page_size=8`;
    const response = await fetch(endpoint, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const data = await response.json();
    results.replaceChildren();
    for (const item of data.results || []) {
      const name = item.repo_name || item.name;
      if (!name) continue;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'result';
      const label = document.createElement('span'); label.textContent = name;
      const info = document.createElement('small'); info.textContent = item.star_count ? `★ ${item.star_count}` : '选择';
      button.append(label, info);
      button.onclick = () => { $('image').value = `docker.io/${name.includes('/') ? name : `library/${name}`}:latest`; status(`已选择 ${name}，请确认标签和容器端口。`); };
      results.append(button);
    }
    if (!results.childElementCount) results.textContent = '未找到镜像，可直接输入地址。';
  } catch (error) { results.textContent = `搜索不可用（${error.message}）。可直接输入镜像地址。`; }
  finally { $('search').disabled = false; }
}

function write32(view, offset, value) { view.setUint32(offset, value, true); return offset + 4; }
function encodeInput(packageYaml, manifestYaml, icon, files) {
  const encoder = new TextEncoder();
  const pieces = [encoder.encode(packageYaml), encoder.encode(manifestYaml), icon];
  for (const file of files) pieces.push(encoder.encode(file.path), file.bytes);
  const total = pieces.reduce((n, piece) => n + 4 + piece.length, 4);
  if (total > 512 * 1024 * 1024) throw Error('当前版本最多处理 512 MiB 输入');
  const data = new Uint8Array(total); const view = new DataView(data.buffer);
  let offset = 0;
  for (let i = 0; i < 3; i++) { offset = write32(view, offset, pieces[i].length); data.set(pieces[i], offset); offset += pieces[i].length; }
  offset = write32(view, offset, files.length);
  for (let i = 3; i < pieces.length; i++) { offset = write32(view, offset, pieces[i].length); data.set(pieces[i], offset); offset += pieces[i].length; }
  return data;
}

async function build() {
  $('build').disabled = true;
  try {
    status('读取文件…');
    const iconFile = $('icon').files[0];
    const icon = iconFile ? new Uint8Array(await iconFile.arrayBuffer()) : new Uint8Array();
    const selected = Array.from($('content').files);
    const root = selected[0]?.webkitRelativePath.split('/')[0];
    const files = [];
    for (const file of selected) {
      const path = file.webkitRelativePath.slice(root.length + 1);
      files.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
    }
    const payload = encodeInput($('packageYaml').value, $('manifestYaml').value, icon, files);
    status('Rust/Wasm 正在制作 LPK…');
    const worker = new Worker('./worker.js', { type: 'module' });
    const bytes = await new Promise((resolve, reject) => {
      worker.onmessage = event => event.data.ok ? resolve(event.data.bytes) : reject(Error(event.data.error));
      worker.onerror = event => reject(Error(event.message));
      worker.postMessage(payload.buffer, [payload.buffer]);
    }).finally(() => worker.terminate());
    const id = $('packageYaml').value.match(/^package:\s*['"]?([^\s'"#]+)/m)?.[1] || 'app';
    const version = $('packageYaml').value.match(/^version:\s*['"]?([^\s'"#]+)/m)?.[1] || '1.0.0';
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/x-tar' }));
    link.href = url; link.download = `${id}-v${version}.lpk`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(`已生成 ${link.download}（${(bytes.byteLength / 1024).toFixed(1)} KiB）。`);
  } catch (error) { status(error.message, true); }
  finally { $('build').disabled = false; }
}

$('generate').onclick = () => { try { generate(); } catch (error) { status(error.message, true); } };
$('search').onclick = search;
$('query').onkeydown = event => { if (event.key === 'Enter') search(); };
$('build').onclick = build;
generate();
