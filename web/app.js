const $ = id => document.getElementById(id);
const status = (message, error = false) => { $('status').textContent = message; $('status').className = error ? 'error' : ''; };
const quote = value => JSON.stringify(String(value));
const request = async (url, options) => {
  const response = await fetch(url, options);
  if (!response.ok) throw Error(`${new URL(url).hostname} 返回 HTTP ${response.status}`);
  return response.json();
};

function slugify(value) {
  const slug = value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) {
    const hash = Array.from(new TextEncoder().encode(value)).reduce((value, byte) => Math.imul(value ^ byte, 16777619) >>> 0, 2166136261);
    return `app-${hash.toString(16)}`;
  }
  return /^[a-z]/.test(slug) ? slug : `app-${slug}`;
}

async function findImage(name) {
  status('正在搜索 Docker Hub…');
  const search = await request(`https://hub.docker.com/v2/search/repositories/?query=${encodeURIComponent(name)}&page_size=25`);
  const results = (search.results || []).map(item => ({
    name: item.repo_name || item.name,
    stars: item.star_count || 0,
    official: item.is_official || false,
  })).filter(item => item.name);
  if (!results.length) throw Error(`Docker Hub 没有找到“${name}”对应的镜像`);
  const query = name.toLowerCase().trim();
  results.sort((a, b) => {
    const score = item => (item.name.toLowerCase() === query ? 10000 : 0) +
      (item.name.toLowerCase() === `library/${query}` ? 10000 : 0) +
      (item.official ? 1000 : 0) + Math.min(item.stars, 999);
    return score(b) - score(a);
  });
  const repository = results[0].name.includes('/') ? results[0].name : `library/${results[0].name}`;
  const tags = await request(`https://hub.docker.com/v2/repositories/${repository}/tags/?page_size=25`);
  const tag = tags.results?.find(item => item.name === 'latest')?.name || tags.results?.[0]?.name;
  if (!tag) throw Error(`镜像 ${repository} 没有可用标签`);
  return { repository, tag, reference: `docker.io/${repository}:${tag}` };
}

async function imagePort({ repository, tag }) {
  status('正在读取镜像端口…');
  const token = await request(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repository}:pull`);
  const headers = { Authorization: `Bearer ${token.token}`, Accept: [
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
  ].join(', ') };
  const base = `https://registry-1.docker.io/v2/${repository}/manifests/`;
  let manifest = await request(base + encodeURIComponent(tag), { headers });
  if (manifest.manifests) {
    const target = manifest.manifests.find(item => item.platform?.os === 'linux' && item.platform?.architecture === 'amd64');
    if (!target) throw Error('镜像缺少 linux/amd64 平台');
    manifest = await request(base + encodeURIComponent(target.digest), { headers });
  }
  if (!manifest.config?.digest) throw Error('无法读取镜像配置');
  const config = await request(`https://registry-1.docker.io/v2/${repository}/blobs/${encodeURIComponent(manifest.config.digest)}`, { headers });
  const ports = Object.keys(config.config?.ExposedPorts || {}).filter(value => value.endsWith('/tcp')).map(value => Number(value.split('/')[0]));
  const preferred = [80, 8080, 3000, 8000, 5000, 4173, 8081, 9000];
  const port = preferred.find(value => ports.includes(value));
  if (!port) throw Error(`镜像未声明常见 HTTP 端口（EXPOSE: ${ports.join(', ') || '无'}），无法自动生成可用入口`);
  return port;
}

function encodeInput(packageYaml, manifestYaml) {
  const encoder = new TextEncoder();
  const pieces = [encoder.encode(packageYaml), encoder.encode(manifestYaml), new Uint8Array()];
  const total = pieces.reduce((n, piece) => n + 4 + piece.length, 4);
  const data = new Uint8Array(total); const view = new DataView(data.buffer);
  let offset = 0;
  for (const piece of pieces) {
    view.setUint32(offset, piece.length, true); offset += 4;
    data.set(piece, offset); offset += piece.length;
  }
  view.setUint32(offset, 0, true);
  return data;
}

async function makeLpk(payload) {
  status('Rust/Wasm 正在制作 LPK…');
  const worker = new Worker('./worker.js', { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = event => event.data.ok ? resolve(event.data.bytes) : reject(Error(event.data.error));
    worker.onerror = event => reject(Error(event.message));
    worker.postMessage(payload.buffer, [payload.buffer]);
  }).finally(() => worker.terminate());
}

async function build() {
  $('build').disabled = true;
  $('details').hidden = true;
  try {
    const name = $('appName').value.trim();
    if (!name) throw Error('请输入应用名');
    const slug = slugify(name);
    const image = await findImage(name);
    const port = await imagePort(image);
    const id = `cloud.lazycat.app.zerokaze420.${slug}`;
    const packageYaml = `package: ${id}\nversion: "1.0.0"\nname: ${quote(name)}\nlocales:\n  zh-CN:\n    name: ${quote(name)}\n  en-US:\n    name: ${quote(name)}\n`;
    const manifestYaml = `application:\n  subdomain: ${slug}\n  image: ${quote(image.reference)}\n  routes:\n    - /=http://127.0.0.1:${port}\n`;
    const bytes = await makeLpk(encodeInput(packageYaml, manifestYaml));
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/x-tar' }));
    link.href = url; link.download = `${id}-v1.0.0.lpk`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    $('resolvedImage').textContent = image.reference;
    $('resolvedPort').textContent = String(port);
    $('resolvedId').textContent = id;
    $('packageYaml').textContent = packageYaml;
    $('manifestYaml').textContent = manifestYaml;
    $('details').hidden = false;
    status(`已下载 ${link.download}。`);
  } catch (error) {
    const network = error instanceof TypeError ? '浏览器无法直接访问镜像服务（网络或 CORS 限制）。' : error.message;
    status(network, true);
  } finally { $('build').disabled = false; }
}

$('build').onclick = build;
$('appName').onkeydown = event => { if (event.key === 'Enter') build(); };
