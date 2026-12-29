import assert from 'node:assert/strict';

process.env.GH_TOKEN = 'fixture';
process.env.LPK_INDEX_SKIP_LINT = '1';
process.env.LPK_INDEX_SEARCH_INTERVAL_MS = '0';
const { collect, entryFromFiles, extractComposeOverride } = await import('../tools/catalog.mjs');
const packageYaml = 'package: community.lazycat.app.adminer\nversion: 6.2.0\nname: Adminer\nauthor: Adminer Team\ndescription: 数据库管理面板\nhomepage: https://example.com\n';
const manifestYaml = 'application:\n  subdomain: adminer\nservices:\n  adminer:\n    image: docker.io/library/adminer:latest\n';
const buildYaml = 'manifest: ./lzc-manifest.yml\nicon: ./icon.png\ncontentdir: ./content\n';
const tree = [
  { path: 'icon.png', type: 'blob', mode: '100644', size: 100 },
  { path: 'content/licenses/LICENSE', type: 'blob', mode: '100644', size: 100 },
  { path: 'lzc-deploy-params.yml', type: 'blob', mode: '100644', size: 100 },
];
const base = { repo: 'lazycat-contrib/adminer-lzcapp', rev: 'a'.repeat(40), stars: 1, owner: 'lazycat-contrib', description: 'repo description', createdAt: '2024-01-01T00:00:00Z', pushedAt: '2026-12-01T00:00:00Z', packageYaml, manifestYaml, tree };
const plain = entryFromFiles({ ...base, buildYaml });
assert.equal(plain.contentFiles.length, 1);
assert.equal(plain.lpkVersion, 2);
const legacy = { ...base, packageYaml: null, manifestYaml: packageYaml + manifestYaml };
assert.equal(entryFromFiles(legacy).lpkVersion, 1);
assert.equal(entryFromFiles({ ...legacy, packageYaml: '' }), null);
assert.equal(entryFromFiles({ ...base, packageYaml: null }), null);
assert.equal(entryFromFiles({ ...legacy, manifestYaml: legacy.manifestYaml.replace('docker.io/', 'embed:') }), null);
assert.equal(plain.composeOverrideYaml, null);
assert.equal(plain.owner, 'lazycat-contrib');
assert.equal(plain.author, 'Adminer Team');
assert.equal(plain.description, '数据库管理面板');
assert.equal(plain.homepage, 'https://example.com');
assert.equal(plain.createdAt, '2024-01-01T00:00:00Z');
assert.equal(plain.pushedAt, '2026-12-01T00:00:00Z');
const bare = entryFromFiles({ ...base, packageYaml: 'package: community.lazycat.app.bare\nversion: 1.0.0\nname: Bare\n', description: 'fallback description' });
assert.equal(bare.author, 'lazycat-contrib');
assert.equal(bare.description, 'fallback description');
assert.equal(entryFromFiles({ ...base, buildYaml: buildYaml + 'buildscript: npm run build\n' }), null);
const composeYaml = `${buildYaml}compose_override:\n  services:\n    adminer:\n      devices:\n        - /dev/net/tun:/dev/net/tun\n\n# trailing comment\n`;
const withCompose = entryFromFiles({ ...base, buildYaml: composeYaml });
assert.equal(withCompose.composeOverrideYaml, 'services:\n  adminer:\n    devices:\n      - /dev/net/tun:/dev/net/tun\n');
assert.equal(entryFromFiles({ ...base, buildYaml: `${buildYaml}compose_override: { services: {} }\n` }), null);
assert.equal(entryFromFiles({ ...base, buildYaml: `${buildYaml}compose_override: null\n` }).composeOverrideYaml, null);
assert.equal(extractComposeOverride(''), '');
assert.equal(extractComposeOverride('compose_override:\n'), '');
assert.equal(extractComposeOverride('compose_override:\n\tservices: {}\n'), null);
let activeTrees = 0;
let peakTrees = 0;
let splitSearches = 0;
let searchedDailyDescription = false;
globalThis.fetch = async (url, options) => {
  const path = String(url);
  let data;
  if (path.includes('/search/repositories')) {
    const query = new URL(path).searchParams.get('q');
    const fullWindow = `lzc-app in:name created:2008-01-01..${new Date().toISOString().slice(0, 10)}`;
    if (query.includes('created:')) splitSearches++;
    if (query === '懒猫微服' && !new URL(path).searchParams.has('sort')) searchedDailyDescription = true;
    if (query === 'lzc-app in:name' || query === fullWindow) data = { items: [], total_count: 1001 };
    else if (query === '懒猫微服') data = {
      items: [
        { full_name: 'LCMD-MicroServer/mediary-scout-lazcapp', stargazers_count: 0, owner: { login: 'LCMD-MicroServer' }, description: 'mediary-scout 懒猫微服版本' },
        { full_name: 'ghost/missing-repo', stargazers_count: 0, owner: { login: 'ghost' }, description: 'deleted after indexing' },
      ],
      total_count: 2,
    };
    else data = { items: [], total_count: 0 };
  }
  else if (path.endsWith('/graphql')) {
    const entries = {};
    const errors = [];
    for (const match of JSON.parse(options.body).query.matchAll(/r(\d+): repository\(owner:"([^"]+)",name:"([^"]+)"\)/g)) {
      const repo = `${match[2]}/${match[3]}`;
      if (repo === 'ghost/missing-repo') {
        entries[`r${match[1]}`] = null;
        errors.push({ type: 'NOT_FOUND', path: [`r${match[1]}`], message: `Could not resolve to a Repository with the name '${repo}'.` });
        continue;
      }
      entries[`r${match[1]}`] = {
        defaultBranchRef: { target: { oid: 'a'.repeat(40) } },
        ...(repo.startsWith('LCMD-') ? { package: null, legacyManifest: { text: legacy.manifestYaml } }
          : { package: { text: packageYaml }, manifest: { text: manifestYaml } }),
        build: { text: repo.startsWith('LCMD-') ? buildYaml.replace('lzc-manifest.yml', 'manifest.yml') : buildYaml },
      };
    }
    data = errors.length ? { data: entries, errors } : { data: entries };
  } else if (path.includes('/git/trees/')) {
    activeTrees++;
    peakTrees = Math.max(peakTrees, activeTrees);
    await new Promise(resolve => setTimeout(resolve, 10));
    activeTrees--;
    data = { truncated: false, tree };
  }
  else throw Error(`Unexpected API call ${path}`);
  return { ok: true, status: 200, json: async () => data };
};
const catalog = await collect();
assert.equal(catalog.count, 4);
assert.equal(peakTrees, 4);
assert.equal(splitSearches, 3);
assert.equal(catalog.entries.some(entry => entry.repo === 'LCMD-MicroServer/mediary-scout-lazcapp'), true);
assert.equal(catalog.entries[0].id, 'community.lazycat.app.adminer');
assert.equal(catalog.entries[0].packageYaml, undefined);
assert.equal(catalog.entries[0].manifestYaml, undefined);
const v1 = catalog.entries.find(entry => entry.lpkVersion === 1);
assert.equal(v1.packageUrl, null);
assert.ok(v1.manifestUrl.endsWith('/manifest.yml'));
assert.equal(v1.author, 'Adminer Team');
assert.match(catalog.entries.find(entry => entry.lpkVersion === 2).packageUrl, /\/package.yml$/);
assert.match(catalog.entries.find(entry => entry.lpkVersion === 2).manifestUrl, /\/lzc-manifest.yml$/);
assert.equal(catalog.entries[0].deployParamsUrl?.includes('/lzc-deploy-params.yml'), true);
assert.equal(catalog.stats.kpis.count, 4);
assert.equal(catalog.stats.kpis.sources, 2);
assert.equal(catalog.stats.sources[0].name, 'lazycat-contrib');
assert.equal(catalog.stats.authors[0].name, 'Adminer Team');
activeTrees = 0;
peakTrees = 0;
searchedDailyDescription = false;
const incremental = await collect({ previous: catalog.entries.filter(entry => entry.repo !== 'LCMD-MicroServer/mediary-scout-lazcapp'), full: false });
assert.equal(incremental.count, 4);
assert.equal(searchedDailyDescription, true);
assert.equal(peakTrees, 1);
assert.equal(incremental.entries.some(entry => entry.repo === 'LCMD-MicroServer/mediary-scout-lazcapp'), true);
assert.equal(incremental.entries.some(entry => entry.repo === 'ghost/missing-repo'), false);
assert.equal(incremental.entries.every(entry => entry.rev === 'a'.repeat(40)), true);
assert.equal(incremental.entries[0].author, 'Adminer Team');
assert.equal(incremental.entries[0].contentFiles.length, 1);
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith('/graphql')) {
    return { ok: true, status: 200, json: async () => ({ data: {}, errors: [{ type: 'FORBIDDEN', message: 'API rate limit exceeded' }] }) };
  }
  return originalFetch(url, options);
};
await assert.rejects(() => collect({ full: false }), /API rate limit exceeded/);
console.log('Repository discovery, incremental reuse, and LPK V1/V2 filtering test passed');
