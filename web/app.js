import { computeStats } from './stats.js';

const $ = id => document.getElementById(id);
const DAY = 86_400_000;
const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'hot', label: '热门' },
  { id: 'new', label: '最近创建' },
  { id: 'recent', label: '最近更新' },
  { id: 'v1', label: 'LPK V1' },
  { id: 'v2', label: 'LPK V2' },
];
let activeFilter = 'all';
let catalogPromise;
let historyPromise;

const status = (message, error = false) => {
  const node = $('status');
  node.textContent = message;
  node.className = error ? 'error' : '';
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function sourceLink(href, className, text) {
  const link = el('a', className, text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function formatNumber(value) {
  return (Number(value) || 0).toLocaleString('zh-CN');
}

function formatDate(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '未知';
}

function relativeDate(value) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return '未知';
  const days = Math.max(0, Math.floor((Date.now() - time) / DAY));
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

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

async function history() {
  if (!historyPromise) historyPromise = fetch('./history.jsonl')
    .then(response => response.ok ? response.text() : '')
    .then(text => text.split('\n').filter(line => line.trim()).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean))
    .catch(() => []);
  return historyPromise;
}

function rank(entry, query) {
  const fields = [entry.name, entry.id, entry.repo, entry.author, entry.owner, entry.description]
    .filter(Boolean).map(value => String(value).toLocaleLowerCase());
  if (fields.some(value => value === query)) return 100;
  if (fields.some(value => value.split(/[./\s-]/).includes(query))) return 80;
  if (fields.some(value => value.includes(query))) return 40;
  return 0;
}

function withinDays(value, days) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) && Date.now() - time < days * DAY;
}

function passesFilter(entry) {
  if (activeFilter === 'v1' || activeFilter === 'v2') return activeFilter === `v${entry.lpkVersion ?? 2}`;
  if (activeFilter === 'hot') return (entry.stars || 0) > 0;
  if (activeFilter === 'new') return withinDays(entry.createdAt, 30);
  if (activeFilter === 'recent') return withinDays(entry.pushedAt, 30);
  return true;
}

function sortEntries(entries, query) {
  const sorted = [...entries];
  if (query) {
    return sorted.map(entry => ({ entry, score: rank(entry, query) })).filter(item => item.score)
      .sort((a, b) => b.score - a.score || (b.entry.stars || 0) - (a.entry.stars || 0))
      .map(item => item.entry);
  }
  if (activeFilter === 'recent') return sorted.sort((a, b) => (Date.parse(b.pushedAt || '') || 0) - (Date.parse(a.pushedAt || '') || 0));
  if (activeFilter === 'new') return sorted.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
  if (activeFilter === 'hot') return sorted.sort((a, b) => (b.stars || 0) - (a.stars || 0) || a.name.localeCompare(b.name));
  return sorted.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function appIcon(entry) {
  const box = el('span', 'app-icon');
  box.textContent = entry.name?.[0]?.toLocaleUpperCase() || 'L';
  if (entry.iconUrl) {
    const image = el('img');
    image.src = entry.iconUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.onerror = () => { image.style.display = 'none'; };
    box.append(image);
  }
  return box;
}

function appCard(entry) {
  const card = el('article', 'app-card');
  const head = el('div', 'app-card-head');
  head.append(appIcon(entry));
  const title = el('div', 'app-card-title');
  const nameRow = el('div', 'app-name-row');
  nameRow.append(el('h3', '', entry.name), el('span', 'version', `v${entry.version} · LPK V${entry.lpkVersion ?? 2}`));
  title.append(nameRow, el('span', 'package-id', entry.id));
  head.append(title);

  const description = el('p', 'app-description', entry.description || '暂无描述');
  const meta = el('div', 'app-meta');
  meta.append(sourceLink(`https://github.com/${entry.repo}/tree/${entry.rev}`, 'source-link', entry.repo));
  meta.append(el('span', 'meta-dot', '·'));
  meta.append(el('span', 'meta-item', `${formatNumber(entry.stars)} 星`));
  meta.append(el('span', 'meta-dot', '·'));
  meta.append(el('span', 'meta-item', `更新于 ${relativeDate(entry.pushedAt)}`));
  if (entry.author) {
    meta.append(el('span', 'meta-dot', '·'));
    meta.append(el('span', 'meta-item', `作者 ${entry.author}`));
  }

  const actions = el('div', 'app-actions');
  const button = el('button', 'download', '下载 LPK');
  button.type = 'button';
  button.onclick = () => download(entry, button);
  actions.append(button);

  card.append(head, description, meta, actions);
  return card;
}

export async function search() {
  try {
    const data = await catalog();
    if (!$('heroStats').children.length) renderHero(data);
    const query = $('query').value.trim().toLocaleLowerCase();
    const entries = sortEntries(data.entries.filter(entry => passesFilter(entry)), query);
    const results = $('results');
    results.replaceChildren();
    for (const entry of entries) results.append(appCard(entry));
    const filterLabel = FILTERS.find(filter => filter.id === activeFilter)?.label || '全部';
    $('listTitle').textContent = query ? '搜索结果' : filterLabel;
    $('resultCount').textContent = `${entries.length} 个应用`;
    status(query && !entries.length ? '没有找到匹配的 LPK 项目' : '');
  } catch (error) { status(error.message, true); }
}

function ensureStats(data) {
  const stats = data.stats?.kpis ? data.stats : computeStats(data.entries);
  return {
    ...stats,
    sources: stats.sources || [],
    authors: stats.authors || [],
    freshness: stats.freshness || { d7: 0, d30: 0, d90: 0, older: 0, unknown: 0 },
    stars: stats.stars || { total: 0, zero: 0, under10: 0, under100: 0, atLeast100: 0 },
    years: stats.years || [],
    topStars: stats.topStars || [],
  };
}

function renderHero(data) {
  const stats = ensureStats(data);
  const box = $('heroStats');
  box.replaceChildren();
  for (const [value, label] of [
    [stats.kpis.count, '个应用'],
    [stats.kpis.sources, '个来源'],
    [stats.kpis.authors, '位作者'],
    [stats.kpis.stars, '颗星标'],
  ]) {
    const item = el('div', 'hero-stat');
    item.append(el('strong', '', formatNumber(value)), el('span', '', label));
    box.append(item);
  }
  $('generatedAt').textContent = `索引更新于 ${formatDate(data.generatedAt)}`;
}

function renderFilters() {
  const box = $('filters');
  box.replaceChildren();
  for (const filter of FILTERS) {
    const button = el('button', `filter${filter.id === activeFilter ? ' active' : ''}`, filter.label);
    button.type = 'button';
    button.onclick = () => {
      activeFilter = filter.id;
      renderFilters();
      search();
    };
    box.append(button);
  }
}

function rankingRow(row, max, total, hrefFor) {
  const item = el('div', 'rank-row');
  const name = hrefFor ? sourceLink(hrefFor(row.name), 'rank-name', row.name) : el('span', 'rank-name', row.name);
  const track = el('span', 'rank-track');
  const fill = el('span', 'rank-fill');
  fill.style.width = `${Math.max(2, (100 * row.count) / max)}%`;
  track.append(fill);
  const value = el('span', 'rank-value');
  value.append(el('strong', '', formatNumber(row.count)));
  value.append(el('span', '', `${Math.round((100 * row.count) / Math.max(1, total))}%`));
  item.append(name, track, value);
  return item;
}

function rankingPanel(title, rows, total, hrefFor, note = `${formatNumber(rows.length)} 个`) {
  const panel = el('section', 'panel ranking-panel');
  const head = el('div', 'panel-head');
  head.append(el('h2', '', title), el('span', 'panel-note', note));
  const list = el('div', 'rank-list');
  const max = Math.max(1, ...rows.map(row => row.count));
  let shown = 15;
  const draw = () => {
    list.replaceChildren();
    for (const row of rows.slice(0, shown)) list.append(rankingRow(row, max, total, hrefFor));
  };
  draw();
  panel.append(head, list);
  if (rows.length > shown) {
    const more = el('button', 'more', `显示更多 · 还剩 ${rows.length - shown} 个`);
    more.type = 'button';
    more.onclick = () => {
      shown += 15;
      draw();
      if (shown >= rows.length) more.remove(); else more.textContent = `显示更多 · 还剩 ${rows.length - shown} 个`;
    };
    panel.append(more);
  }
  return panel;
}

function barSection(title, rows) {
  const section = el('section', 'panel');
  section.append(el('h2', '', title));
  const list = el('div', 'bar-list');
  const max = Math.max(1, ...rows.map(([, value]) => value));
  for (const [label, value] of rows) {
    const item = el('div', 'bar-row');
    const track = el('span', 'bar-track');
    const fill = el('span', 'bar-fill');
    fill.style.width = `${Math.max(1, (100 * value) / max)}%`;
    track.append(fill);
    item.append(el('span', 'bar-name', label), track, el('span', 'bar-value', formatNumber(value)));
    list.append(item);
  }
  section.append(list);
  return section;
}

function svgEl(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function trendChart(title, rows, pick, format) {
  const values = rows.map(pick).filter(value => Number.isFinite(value));
  if (values.length < 2) return null;
  const card = el('section', 'trend-card');
  const first = values[0];
  const last = values.at(-1);
  const delta = last - first;
  card.append(el('h3', '', title));
  card.append(el('p', 'trend-delta', delta === 0 ? '与首日持平' : `${delta > 0 ? '+' : '−'}${format(Math.abs(delta))}（较首日）`));
  const W = 640, H = 150, PAD = { left: 54, right: 14, top: 14, bottom: 24 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = index => PAD.left + (index / (values.length - 1)) * (W - PAD.left - PAD.right);
  const y = value => PAD.top + (1 - (value - min) / span) * (H - PAD.top - PAD.bottom);
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('');
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title });
  svg.append(svgEl('path', { d: path, class: 'trend-line' }));
  for (const [index, value] of [[0, first], [values.length - 1, last]]) {
    const label = svgEl('text', { x: x(index), y: H - 4, 'text-anchor': index ? 'end' : 'start' });
    label.textContent = format(value);
    svg.append(label);
  }
  card.append(svg);
  return card;
}

function renderStats(data, rows) {
  const stats = ensureStats(data);
  const root = $('stats');
  root.replaceChildren();

  const kpis = el('div', 'kpi-grid');
  for (const [value, label] of [
    [stats.kpis.count, '应用'],
    [stats.kpis.sources, '来源 / 组织'],
    [stats.kpis.authors, '作者'],
    [stats.kpis.stars, '总星标'],
  ]) {
    const card = el('div', 'kpi');
    card.append(el('strong', '', formatNumber(value)), el('span', '', label));
    kpis.append(card);
  }
  root.append(kpis);

  const columns = el('div', 'stats-columns');
  columns.append(rankingPanel('来源 / 组织', stats.sources, stats.kpis.count, owner => `https://github.com/${owner}`, `${formatNumber(stats.kpis.sources)} 个`));
  columns.append(rankingPanel('作者', stats.authors, stats.kpis.count, null, `${formatNumber(stats.kpis.authors)} 位`));
  root.append(columns);

  const distributions = el('div', 'stats-columns');
  distributions.append(barSection('最近更新', [
    ['7 天内', stats.freshness.d7],
    ['30 天内', stats.freshness.d30],
    ['90 天内', stats.freshness.d90],
    ['更早', stats.freshness.older],
    ['未知', stats.freshness.unknown],
  ]));
  distributions.append(barSection('星标分布', [
    ['0 星', stats.stars.zero],
    ['1–9 星', stats.stars.under10],
    ['10–99 星', stats.stars.under100],
    ['100+ 星', stats.stars.atLeast100],
  ]));
  root.append(distributions);

  const bottom = el('div', 'stats-columns');
  bottom.append(barSection('创建年份', stats.years.map(([year, count]) => [String(year), count])));
  const popular = el('section', 'panel');
  popular.append(el('h2', '', '最受欢迎仓库'));
  const list = el('div', 'popular-list');
  for (const row of stats.topStars) {
    const item = el('div', 'popular-row');
    item.append(sourceLink(`https://github.com/${row.repo}`, 'rank-name', row.repo));
    item.append(el('span', 'popular-stars', `${formatNumber(row.stars)} 星`));
    list.append(item);
  }
  popular.append(list);
  bottom.append(popular);
  root.append(bottom);

  const trends = el('section', 'trends');
  trends.append(el('h2', '', '每日趋势'));
  if (rows.length < 2) {
    trends.append(el('p', 'muted', '历史数据积累中。索引每天自动记录一次，至少两天后开始显示趋势。'));
  } else {
    const grid = el('div', 'trend-grid');
    for (const chart of [
      trendChart('应用总数', rows, row => row.count, formatNumber),
      trendChart('来源 / 组织', rows, row => row.sources, formatNumber),
      trendChart('作者', rows, row => row.authors, formatNumber),
      trendChart('总星标', rows, row => row.stars, formatNumber),
    ]) if (chart) grid.append(chart);
    trends.append(grid);
  }
  root.append(trends);
}

export async function renderStatsRoute() {
  const root = $('stats');
  root.replaceChildren(el('p', 'muted', '正在加载统计…'));
  try {
    const [data, rows] = await Promise.all([catalog(), history()]);
    renderStats(data, rows);
    renderHero(data);
  } catch (error) {
    root.replaceChildren(el('p', 'error', error.message));
  }
}

export function renderRoute() {
  const stats = globalThis.location?.hash === '#stats';
  $('appsView').hidden = stats;
  $('statsView').hidden = !stats;
  $('navApps').classList.toggle('active', !stats);
  $('navStats').classList.toggle('active', stats);
  if (stats) renderStatsRoute(); else search();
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

export async function download(entry, button) {
  button.disabled = true;
  try {
    status(`正在读取 ${entry.repo} 的清单和项目文件…`);
    const root = `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}`;
    const [packageBytes, manifestBytes, icon, deployParams, ...content] = await Promise.all([
      entry.lpkVersion === 1 ? null : asset(entry.packageUrl || `${root}/package.yml`),
      asset(entry.manifestUrl || `${root}/lzc-manifest.yml`),
      entry.iconUrl ? asset(entry.iconUrl) : Promise.resolve(new Uint8Array()),
      entry.deployParamsUrl ? asset(entry.deployParamsUrl) : Promise.resolve(new Uint8Array()),
      ...(entry.contentFiles || []).map(file => asset(file.url)),
    ]);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const packageYaml = packageBytes === null ? '' : decoder.decode(packageBytes);
    if (packageBytes !== null && !packageYaml.trim()) throw Error('package.yml 为空');
    const manifestYaml = decoder.decode(manifestBytes);
    const files = (entry.contentFiles || []).map((file, index) => ({ path: file.path, bytes: content[index] }));
    const extras = [];
    if (entry.deployParamsUrl) extras.push({ path: 'deploy_params.yml', bytes: deployParams });
    if (entry.composeOverrideYaml) extras.push({ path: 'compose.override.yml', bytes: new TextEncoder().encode(entry.composeOverrideYaml) });
    status(`正在用 Rust/Wasm 打包 ${entry.name}…`);
    const bytes = await buildInWasm(encodeInput(packageYaml, manifestYaml, icon, files, extras));
    const url = URL.createObjectURL(new Blob([bytes], { type: entry.lpkVersion === 1 ? 'application/zip' : 'application/x-tar' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${entry.id}-v${entry.version}.lpk`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(`已下载 ${link.download}（${(bytes.byteLength / 1024).toFixed(1)} KiB）`);
  } catch (error) { status(error instanceof TypeError ? '项目文件无法在浏览器中读取（网络或跨域限制）' : error.message, true); }
  finally { button.disabled = false; }
}

$('query').oninput = search;
if (typeof window !== 'undefined') window.addEventListener('hashchange', renderRoute);
renderFilters();
status('正在加载应用索引…');
renderRoute();
