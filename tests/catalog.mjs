import assert from 'node:assert/strict';

process.env.GH_TOKEN = 'fixture';
process.env.LPK_INDEX_SKIP_LINT = '1';
process.env.LPK_INDEX_SEARCH_INTERVAL_MS = '0';
const { collect, entryFromFiles, extractComposeOverride } = await import('../tools/catalog.mjs');
const packageYaml = 'package: community.lazycat.app.adminer\nversion: 6.2.0\nname: Adminer\n';
const manifestYaml = 'application:\n  subdomain: adminer\nservices:\n  adminer:\n    image: docker.io/library/adminer:latest\n';
const buildYaml = 'manifest: ./lzc-manifest.yml\nicon: ./icon.png\ncontentdir: ./content\n';
const tree = [
  { path: 'icon.png', type: 'blob', mode: '100644', size: 100 },
  { path: 'content/licenses/LICENSE', type: 'blob', mode: '100644', size: 100 },
  { path: 'lzc-deploy-params.yml', type: 'blob', mode: '100644', size: 100 },
];
const base = { repo: 'lazycat-contrib/adminer-lzcapp', rev: 'a'.repeat(40), stars: 1, packageYaml, manifestYaml, tree };
assert.equal(entryFromFiles({ ...base, buildYaml }).contentFiles.length, 1);
assert.equal(entryFromFiles({ ...base, buildYaml }).composeOverrideYaml, null);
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
globalThis.fetch = async (url, options) => {
  const path = String(url);
  let data;
  if (path.includes('/search/repositories')) {
    const query = new URL(path).searchParams.get('q');
    const fullWindow = `lzc-app in:name created:2008-01-01..${new Date().toISOString().slice(0, 10)}`;
    if (query.includes('created:')) splitSearches++;
    if (query === 'lzc-app in:name' || query === fullWindow) data = { items: [], total_count: 1001 };
    else data = { items: [], total_count: 0 };
  }
  else if (path.endsWith('/graphql')) {
    const entries = {};
    for (const match of JSON.parse(options.body).query.matchAll(/r(\d+): repository\(owner:"([^"]+)",name:"([^"]+)"\)/g)) {
      const repo = `${match[2]}/${match[3]}`;
      entries[`r${match[1]}`] = {
        defaultBranchRef: { target: { oid: 'a'.repeat(40) } },
        package: { text: packageYaml }, manifest: { text: manifestYaml }, build: { text: buildYaml },
      };
    }
    data = { data: entries };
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
assert.equal(catalog.count, 3);
assert.equal(peakTrees, 3);
assert.equal(splitSearches, 3);
assert.equal(catalog.entries[0].id, 'community.lazycat.app.adminer');
assert.equal(catalog.entries[0].packageYaml, undefined);
assert.equal(catalog.entries[0].manifestYaml, undefined);
assert.match(catalog.entries[0].packageUrl, /\/package.yml$/);
assert.match(catalog.entries[0].manifestUrl, /\/lzc-manifest.yml$/);
assert.equal(catalog.entries[0].deployParamsUrl?.includes('/lzc-deploy-params.yml'), true);
console.log('Repository discovery and LPK v2 filtering test passed');
