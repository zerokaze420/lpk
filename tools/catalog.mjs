#!/usr/bin/env node
// Collect public LPK v1/v2 source projects. Only index layouts the browser packer supports.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeStats } from '../web/stats.js';

const queries = ['lazycat lpk', 'lzcapp', 'lzc-app in:name', '懒猫微服', '懒猫应用', 'topic:lazycat', 'topic:lzcapp', 'topic:lazycat-app'];
const dailyQueries = ['lzcapp', 'lzc-app in:name', '懒猫应用', 'topic:lazycat'];
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'browser-lpk-indexer' };
if (token) headers.Authorization = `Bearer ${token}`;
const MAX_CONTENT_BYTES = 20 * 1024 * 1024;
const MAX_CONTENT_FILES = 100;
const MAX_CANDIDATES = 5000;
const SEARCH_INTERVAL_MS = Number(process.env.LPK_INDEX_SEARCH_INTERVAL_MS ?? 2100);

async function github(path, options = {}) {
  const url = `https://api.github.com${path}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(30_000) });
      if (response.status === 403 || response.status === 429 || response.status >= 500) {
        if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 2000)); continue; }
      }
      if (!response.ok) throw Error(`${response.status} ${url}`);
      return response.json();
    } catch (error) {
      if (attempt === 2 || /^\d{3} https:\/\//.test(error.message)) throw error;
      console.error(`retry ${attempt + 1}/2 ${path}: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 2000));
    }
  }
}

function rootScalar(yaml, key) {
  const line = yaml.split('\n').find(line => !/^\s/.test(line) && line.startsWith(`${key}:`));
  if (!line) return '';
  const value = line.slice(key.length + 1).trim();
  if (!value || value === 'null' || value === '~' || value.startsWith('[') || value.startsWith('{')) return '';
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return ''; }
  }
  return value.replace(/^'|'$/g, '').split(/\s+#/)[0].trim();
}

function safeRelative(value) {
  const path = value.replace(/^\.\//, '').replace(/\/$/, '');
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..')) return '';
  return path;
}

function rawUrl(repo, rev, path) {
  return `https://raw.githubusercontent.com/${repo}/${rev}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

// lzc-cli copies the compose_override block into compose.override.yml verbatim.
// Return null when the block uses YAML we cannot reproduce safely.
export function extractComposeOverride(yaml) {
  const lines = yaml.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => /^compose_override\s*:(?:\s|$)/.test(line));
  if (start < 0) return '';
  const inline = lines[start].slice(lines[start].indexOf(':') + 1).replace(/\s+#.*$/, '').trim();
  if (inline) return ['null', '~', '{}'].includes(inline) ? '' : null;
  const body = [];
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.length) { body.push(line); continue; }
    if (/^[ \t]/.test(line)) {
      if (/^\t/.test(line)) return null;
      body.push(line);
      continue;
    }
    break;
  }
  while (body.length && !body.at(-1).trim()) body.pop();
  if (!body.length) return '';
  const indent = Math.min(...body.filter(line => line.trim()).map(line => line.match(/^ */)[0].length));
  if (!indent) return null;
  const block = body.map(line => line.length ? line.slice(indent) : '');
  const first = block.find(line => line.trim() && !line.trim().startsWith('#'));
  if (!first || !/^[^\s#-][^:]*:/.test(first)) return null;
  return `${block.join('\n').trimEnd()}\n`;
}

function manifestFile(buildYaml) {
  const path = safeRelative(rootScalar(buildYaml, 'manifest') || 'lzc-manifest.yml');
  return path === 'lzc-manifest.yml' || path === 'manifest.yml' ? path : null;
}

export function entryFromFiles({ repo, rev, stars, owner, description = '', createdAt = null, pushedAt = null, packageYaml, manifestYaml, buildYaml = '', tree = [] }) {
  if (!manifestYaml || !rev) return null;
  const lpkVersion = packageYaml == null ? 1 : 2;
  const metadata = packageYaml ?? manifestYaml;
  const id = rootScalar(metadata, 'package');
  const version = rootScalar(metadata, 'version');
  const name = rootScalar(metadata, 'name') || id.split('.').at(-1);
  const author = rootScalar(metadata, 'author') || owner || repo.split('/')[0];
  const summary = rootScalar(metadata, 'description') || description;
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id) || !/^[a-zA-Z0-9.+_-]+$/.test(version) || !name) return null;
  if (!/^application:\s*$/m.test(manifestYaml) || !/^\s+subdomain:\s*\S+/m.test(manifestYaml)) return null;
  if (/^\s*image:\s*['"]?embed:/m.test(manifestYaml)) return null;
  if (/#@build\b/.test(manifestYaml)) return null;
  if (/^(buildscript|images|resource_exports|browser-extension|ai-pod-service|envs|pkg_id):/m.test(buildYaml)) return null;
  const composeOverrideYaml = extractComposeOverride(buildYaml);
  if (composeOverrideYaml === null) return null;
  const manifestPath = manifestFile(buildYaml);
  if (!manifestPath) return null;
  const contentdir = rootScalar(buildYaml, 'contentdir');
  const icon = rootScalar(buildYaml, 'icon');
  const contentPath = contentdir ? safeRelative(contentdir) : '';
  const iconPath = icon ? safeRelative(icon) : '';
  if ((contentdir && !contentPath) || (icon && !iconPath)) return null;
  const paths = new Map(tree.filter(file => file.type === 'blob' && file.mode !== '120000').map(file => [file.path, file]));
  if (iconPath && (!paths.has(iconPath) || (paths.get(iconPath).size || 0) > 200_000)) return null;
  const content = contentPath ? [...paths.values()].filter(file => file.path.startsWith(`${contentPath}/`)) : [];
  if (contentdir && !content.length) return null;
  if (content.length > MAX_CONTENT_FILES || content.reduce((sum, file) => sum + (file.size || 0), 0) > MAX_CONTENT_BYTES) return null;
  if (content.some(file => !safeRelative(file.path.slice(contentPath.length + 1)))) return null;
  return {
    id, name, version, repo, rev, stars,
    owner: owner || repo.split('/')[0],
    author,
    description: summary,
    homepage: rootScalar(metadata, 'homepage') || null,
    createdAt,
    pushedAt,
    lpkVersion, packageYaml: packageYaml ?? '', manifestYaml,
    packageUrl: lpkVersion === 2 ? rawUrl(repo, rev, 'package.yml') : null,
    manifestUrl: rawUrl(repo, rev, manifestPath),
    iconUrl: iconPath ? rawUrl(repo, rev, iconPath) : null,
    contentFiles: content.map(file => ({ path: file.path.slice(contentPath.length + 1), url: rawUrl(repo, rev, file.path), size: file.size || 0 })),
    deployParamsUrl: paths.has('lzc-deploy-params.yml') ? rawUrl(repo, rev, 'lzc-deploy-params.yml') : null,
    composeOverrideYaml: composeOverrideYaml || null,
  };
}

function passesLzcLint(entry) {
  const dir = mkdtempSync(join(tmpdir(), 'lpk-index-'));
  try {
    if (entry.lpkVersion === 2) writeFileSync(join(dir, 'package.yml'), entry.packageYaml);
    writeFileSync(join(dir, 'lzc-manifest.yml'), entry.manifestYaml);
    writeFileSync(join(dir, 'lzc-build.yml'), 'manifest: ./lzc-manifest.yml\n');
    const result = spawnSync('lzc-cli', ['project', 'lint', dir], { encoding: 'utf8', timeout: 15_000 });
    if (result.error) throw result.error;
    return result.status === 0;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function passesIndexLint(entry) {
  if (process.env.LPK_INDEX_SKIP_LINT === '1') return true;
  const binary = fileURLToPath(new URL('../target/release/catalog-lint', import.meta.url));
  const input = Buffer.concat([Buffer.from(entry.packageYaml), Buffer.from([0]), Buffer.from(entry.manifestYaml)]);
  const result = spawnSync(binary, [], { input, encoding: 'utf8', timeout: 2_000 });
  if (!result.error && result.status === 0) return true;
  if (!result.error && result.status === 1) return false;
  console.error(`lzc-cli fallback for ${entry.repo}: ${result.error?.message || result.stderr.trim()}`);
  return passesLzcLint(entry);
}

async function searchCandidates(previous = [], full = true) {
  const candidates = new Map();
  let lastSearch = 0;
  const day = 24 * 60 * 60 * 1000;
  const date = value => new Date(value).toISOString().slice(0, 10);

  function remember(repo, metadata) {
    const key = repo.toLowerCase();
    const existing = candidates.get(key);
    const previous = existing?.previous || metadata.previous;
    candidates.set(key, { ...existing, ...metadata, ...(previous ? { previous } : {}) });
  }

  // Known repositories stay in the pool even when a daily search misses them.
  for (const entry of previous) {
    if (!entry.repo) continue;
    remember(entry.repo, {
      repo: entry.repo,
      stars: entry.stars || 0,
      owner: entry.owner,
      description: entry.description,
      createdAt: entry.createdAt,
      pushedAt: entry.pushedAt,
      previous: entry,
    });
  }

  async function searchPage(query, page, sort = '') {
    const wait = SEARCH_INTERVAL_MS - (Date.now() - lastSearch);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    lastSearch = Date.now();
    const order = sort ? `&sort=${sort}&order=desc` : '';
    return github(`/search/repositories?q=${encodeURIComponent(query)}&per_page=100&page=${page}${order}`);
  }
  function addItem(item) {
    remember(item.full_name, {
      repo: item.full_name,
      stars: item.stargazers_count || 0,
      owner: item.owner?.login || item.full_name.split('/')[0],
      description: item.description || '',
      createdAt: item.created_at || null,
      pushedAt: item.pushed_at || null,
    });
  }
  async function searchSlice(query, from = 0, to = 0) {
    const sliced = from ? `${query} created:${date(from)}..${date(to)}` : query;
    const first = await searchPage(sliced, 1);
    if ((first.total_count || 0) > 1000 && from < to) {
      const middle = from + Math.floor((to - from) / day / 2) * day;
      await searchSlice(query, from, middle);
      await searchSlice(query, middle + day, to);
      return;
    }
    if ((first.total_count || 0) > 1000 && !from) {
      await searchSlice(query, Date.UTC(2008, 0, 1), Math.floor(Date.now() / day) * day);
      return;
    }
    if (first.incomplete_results || (first.total_count || 0) > 1000) console.error(`GitHub search may be incomplete: ${sliced}`);
    let data = first;
    for (let page = 1; page <= 10; page++) {
      for (const item of data.items || []) addItem(item);
      if ((data.items || []).length < 100) break;
      if (page < 10) data = await searchPage(sliced, page + 1);
    }
    console.error(`discovered ${candidates.size} candidates after ${sliced}`);
  }
  if (full) for (const query of queries) await searchSlice(query);
  else {
    for (const query of dailyQueries) {
      const data = await searchPage(query, 1, 'updated');
      for (const item of data.items || []) addItem(item);
      console.error(`discovered ${candidates.size} candidates after recent ${query}`);
    }
    // Descriptions such as "懒猫微服版本" may have no lzcapp name or topic.
    // Fetch every page so older repositories are not lost behind the top 100.
    await searchSlice('懒猫微服');
  }
  for (const line of readFileSync(new URL('./manual.txt', import.meta.url), 'utf8').split('\n')) {
    const repo = line.trim();
    if (repo && !repo.startsWith('#') && /^[\w.-]+\/[\w.-]+$/.test(repo) && !candidates.has(repo.toLowerCase())) {
      remember(repo, { repo, stars: 0, owner: repo.split('/')[0], description: '', createdAt: null, pushedAt: null });
    }
  }
  const sorted = [...candidates.values()].sort((a, b) => b.stars - a.stars);
  if (sorted.length > MAX_CANDIDATES) console.error(`candidate limit ${MAX_CANDIDATES} dropped ${sorted.length - MAX_CANDIDATES} repositories`);
  return sorted.slice(0, MAX_CANDIDATES);
}

async function blobs(batch) {
  const fields = batch.map(({ repo }, index) => {
    const [owner, name] = repo.split('/');
    return `r${index}: repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) { defaultBranchRef { target { oid } } owner { login } description createdAt pushedAt stargazerCount package:object(expression:"HEAD:package.yml") {... on Blob { text }} manifest:object(expression:"HEAD:lzc-manifest.yml") {... on Blob { text }} legacyManifest:object(expression:"HEAD:manifest.yml") {... on Blob { text }} build:object(expression:"HEAD:lzc-build.yml") {... on Blob { text }} }`;
  });
  const data = await github('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `query { ${fields.join(' ')} }` }) });
  if (data.errors?.length) {
    const fatal = data.errors.filter(error => error.type !== 'NOT_FOUND');
    for (const error of data.errors) {
      if (error.type === 'NOT_FOUND') console.error(`skipping missing repository: ${error.message}`);
    }
    if (fatal.length || !data.data) throw Error((fatal.length ? fatal : data.errors).map(error => error.message).join('; '));
  }
  return data.data || {};
}

export async function collect({ previous = [], full = true } = {}) {
  if (!token) throw Error('GH_TOKEN or GITHUB_TOKEN is required for GitHub GraphQL');
  const candidates = await searchCandidates(previous, full);
  const catalog = [];
  let reused = 0;
  for (let start = 0; start < candidates.length; start += 30) {
    const batch = candidates.slice(start, start + 30);
    const result = await blobs(batch);
    const entries = new Array(batch.length);
    const concurrency = Math.min(8, batch.length);
    let processed = 0;
    await Promise.all(Array.from({ length: concurrency }, async (_, worker) => {
      for (let index = worker; index < batch.length; index += concurrency) {
        try {
          const source = result[`r${index}`];
          if (!source) continue;
          const buildYaml = source.build?.text || '';
          const path = manifestFile(buildYaml);
          const manifestYaml = path === 'manifest.yml' ? source.legacyManifest?.text : source.manifest?.text;
          if (!path || !manifestYaml || (source.package != null && !source.package.text)) continue;
          // Skip unrelated manifests before spending a GitHub tree request.
          if (!source.package && !rootScalar(manifestYaml, 'package')) continue;
          const rev = source.defaultBranchRef?.target?.oid;
          if (!rev) continue;
          const metadata = {
            owner: source.owner?.login || batch[index].owner,
            description: source.description || batch[index].description,
            createdAt: source.createdAt || batch[index].createdAt,
            pushedAt: source.pushedAt || batch[index].pushedAt,
            stars: source.stargazerCount ?? batch[index].stars,
          };
          const cached = batch[index].previous;
          if (cached && cached.rev === rev) {
            const entry = {
              ...cached,
              lpkVersion: cached.lpkVersion ?? 2,
              stars: metadata.stars ?? cached.stars ?? 0,
              owner: metadata.owner || cached.owner || cached.repo.split('/')[0],
              description: cached.description || metadata.description || '',
              createdAt: metadata.createdAt || cached.createdAt || null,
              pushedAt: metadata.pushedAt || cached.pushedAt || null,
            };
            if (!entry.author) entry.author = entry.owner;
            entries[index] = entry;
            reused++;
            continue;
          }
          const tree = await github(`/repos/${batch[index].repo}/git/trees/${rev}?recursive=1`);
          if (tree.truncated) continue;
          const entry = entryFromFiles({ ...batch[index], ...metadata, rev, packageYaml: source.package?.text, manifestYaml, buildYaml, tree: tree.tree });
          if (entry && passesIndexLint(entry)) entries[index] = entry;
        } catch (error) { console.error(`skip ${batch[index].repo}: ${error.message}`); }
        finally {
          processed++;
          if (processed % 5 === 0) console.error(`processing ${start + processed}/${candidates.length}; reused ${reused}; indexed ${catalog.length + entries.filter(Boolean).length}`);
        }
      }
    }));
    catalog.push(...entries.filter(Boolean));
    console.error(`checked ${Math.min(start + 30, candidates.length)}/${candidates.length}; reused ${reused}; indexed ${catalog.length}`);
  }
  catalog.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const entries = catalog.map(({ packageYaml, manifestYaml, ...entry }) => entry);
  console.error(`reused ${reused} unchanged repositories of ${candidates.length} candidates`);
  return { generatedAt: new Date().toISOString(), count: entries.length, entries, stats: computeStats(entries) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = process.argv[2] || 'web/catalog.json';
  let previous = [];
  if (existsSync(output)) {
    try { previous = JSON.parse(readFileSync(output, 'utf8')).entries || []; } catch { console.error(`${output} is not a valid catalog; running full discovery`); }
  }
  const full = process.env.LPK_INDEX_FULL === '1' || !previous.length || previous.every(entry => entry.lpkVersion == null) || new Date().getUTCDay() === 0;
  console.error(`${full ? 'full' : 'incremental'} discovery with ${previous.length} known entries`);
  collect({ previous, full }).then(catalog => { writeFileSync(output, `${JSON.stringify(catalog)}\n`); console.error(`wrote ${catalog.count} entries to ${output}`); }).catch(error => { console.error(error); process.exitCode = 1; });
}
