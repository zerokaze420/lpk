#!/usr/bin/env node
// Collect public LPK v2 source projects. Only index layouts the browser packer supports.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const queries = ['lazycat lpk', 'lzcapp', 'topic:lazycat', 'topic:lzcapp', 'topic:lazycat-app'];
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'browser-lpk-indexer' };
if (token) headers.Authorization = `Bearer ${token}`;
const MAX_CONTENT_BYTES = 20 * 1024 * 1024;
const MAX_CONTENT_FILES = 100;
const MAX_CANDIDATES = 1500;

async function github(path, options = {}) {
  const url = `https://api.github.com${path}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
    if (response.status === 403 || response.status === 429 || response.status >= 500) {
      if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 2000)); continue; }
    }
    if (!response.ok) throw Error(`${response.status} ${url}`);
    return response.json();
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

export function entryFromFiles({ repo, rev, stars, packageYaml, manifestYaml, buildYaml = '', tree = [] }) {
  if (!packageYaml || !manifestYaml || !rev) return null;
  const id = rootScalar(packageYaml, 'package');
  const version = rootScalar(packageYaml, 'version');
  const name = rootScalar(packageYaml, 'name') || id.split('.').at(-1);
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id) || !version || !name) return null;
  if (!/^application:\s*$/m.test(manifestYaml) || !/^\s+subdomain:\s*\S+/m.test(manifestYaml)) return null;
  if (/^\s*image:\s*['"]?embed:/m.test(manifestYaml)) return null;
  if (/#@build\b/.test(manifestYaml)) return null;
  if (/^(buildscript|images|resource_exports|browser-extension|ai-pod-service|envs|pkg_id|compose_override):/m.test(buildYaml)) return null;
  const manifestPath = rootScalar(buildYaml, 'manifest');
  if (manifestPath && safeRelative(manifestPath) !== 'lzc-manifest.yml') return null;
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
    packageYaml, manifestYaml,
    iconUrl: iconPath ? rawUrl(repo, rev, iconPath) : null,
    contentFiles: content.map(file => ({ path: file.path.slice(contentPath.length + 1), url: rawUrl(repo, rev, file.path), size: file.size || 0 })),
    deployParamsUrl: paths.has('lzc-deploy-params.yml') ? rawUrl(repo, rev, 'lzc-deploy-params.yml') : null,
  };
}

function passesLzcLint(entry) {
  if (process.env.LPK_INDEX_SKIP_LINT === '1') return true;
  const dir = mkdtempSync(join(tmpdir(), 'lpk-index-'));
  try {
    writeFileSync(join(dir, 'package.yml'), entry.packageYaml);
    writeFileSync(join(dir, 'lzc-manifest.yml'), entry.manifestYaml);
    writeFileSync(join(dir, 'lzc-build.yml'), 'manifest: ./lzc-manifest.yml\n');
    const result = spawnSync('lzc-cli', ['project', 'lint', dir], { encoding: 'utf8', timeout: 15_000 });
    if (result.error) throw result.error;
    return result.status === 0;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function searchCandidates() {
  const candidates = new Map();
  for (const query of queries) {
    for (let page = 1; page <= 10; page++) {
      const data = await github(`/search/repositories?q=${encodeURIComponent(query)}&per_page=100&page=${page}`);
      for (const item of data.items || []) candidates.set(item.full_name.toLowerCase(), { repo: item.full_name, stars: item.stargazers_count || 0 });
      if ((data.items || []).length < 100) break;
    }
  }
  for (const line of readFileSync(new URL('./manual.txt', import.meta.url), 'utf8').split('\n')) {
    const repo = line.trim();
    if (repo && !repo.startsWith('#') && /^[\w.-]+\/[\w.-]+$/.test(repo)) candidates.set(repo.toLowerCase(), { repo, stars: 0 });
  }
  return [...candidates.values()].sort((a, b) => b.stars - a.stars).slice(0, MAX_CANDIDATES);
}

async function blobs(batch) {
  const fields = batch.map(({ repo }, index) => {
    const [owner, name] = repo.split('/');
    return `r${index}: repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) { defaultBranchRef { target { oid } } package:object(expression:"HEAD:package.yml") {... on Blob { text }} manifest:object(expression:"HEAD:lzc-manifest.yml") {... on Blob { text }} build:object(expression:"HEAD:lzc-build.yml") {... on Blob { text }} }`;
  });
  const data = await github('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `query { ${fields.join(' ')} }` }) });
  if (data.errors?.length) throw Error(data.errors.map(error => error.message).join('; '));
  return data.data || {};
}

export async function collect() {
  if (!token) throw Error('GH_TOKEN or GITHUB_TOKEN is required for GitHub GraphQL');
  const candidates = await searchCandidates();
  const catalog = [];
  for (let start = 0; start < candidates.length; start += 30) {
    const batch = candidates.slice(start, start + 30);
    const result = await blobs(batch);
    for (let index = 0; index < batch.length; index++) {
      const source = result[`r${index}`];
      if (!source?.package?.text || !source?.manifest?.text) continue;
      const rev = source.defaultBranchRef?.target?.oid;
      if (!rev) continue;
      try {
        const tree = await github(`/repos/${batch[index].repo}/git/trees/${rev}?recursive=1`);
        if (tree.truncated) continue;
        const entry = entryFromFiles({ ...batch[index], rev, packageYaml: source.package.text, manifestYaml: source.manifest.text, buildYaml: source.build?.text || '', tree: tree.tree });
        if (entry && passesLzcLint(entry)) catalog.push(entry);
      } catch (error) { console.error(`skip ${batch[index].repo}: ${error.message}`); }
    }
    console.error(`checked ${Math.min(start + 30, candidates.length)}/${candidates.length}; indexed ${catalog.length}`);
  }
  catalog.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { generatedAt: new Date().toISOString(), count: catalog.length, entries: catalog };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const output = process.argv[2] || 'web/catalog.json';
  collect().then(catalog => { writeFileSync(output, `${JSON.stringify(catalog)}\n`); console.error(`wrote ${catalog.count} entries to ${output}`); }).catch(error => { console.error(error); process.exitCode = 1; });
}
