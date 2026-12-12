import assert from 'node:assert/strict';
import { computeStats } from '../web/stats.js';
import { appendHistory, historyRow } from '../tools/history.mjs';

const now = Date.parse('2026-12-12T00:00:00Z');
const entries = [
  { name: 'Alpha', id: 'cloud.lazycat.app.alpha', repo: 'lazycat-contrib/alpha', owner: 'lazycat-contrib', author: 'Alice', stars: 120, createdAt: '2020-05-01T00:00:00Z', pushedAt: '2026-12-10T00:00:00Z' },
  { name: 'Beta', id: 'community.lazycat.app.beta', repo: 'lazycat-contrib/beta', owner: 'lazycat-contrib', author: 'Bob', stars: 4, createdAt: '2021-06-01T00:00:00Z', pushedAt: '2026-11-20T00:00:00Z' },
  { name: 'Gamma', id: 'community.lazycat.app.gamma', repo: 'someone/gamma', owner: 'someone', author: 'Alice', stars: 0, createdAt: '2021-07-01T00:00:00Z', pushedAt: '2026-08-01T00:00:00Z' },
  { name: 'Delta', id: 'community.lazycat.app.delta', repo: 'elsewhere/delta', stars: 0, pushedAt: null },
];
const stats = computeStats(entries, now);
assert.equal(stats.kpis.count, 4);
assert.equal(stats.kpis.sources, 3);
assert.equal(stats.kpis.authors, 3);
assert.equal(stats.kpis.stars, 124);
assert.deepEqual(stats.sources.map(row => [row.name, row.count, row.stars]), [
  ['lazycat-contrib', 2, 124],
  ['elsewhere', 1, 0],
  ['someone', 1, 0],
]);
assert.deepEqual(stats.authors.map(row => [row.name, row.count]), [
  ['Alice', 2],
  ['Bob', 1],
  ['elsewhere', 1],
]);
assert.deepEqual(stats.stars, { total: 124, zero: 2, under10: 1, under100: 0, atLeast100: 1 });
assert.deepEqual(stats.freshness, { d7: 1, d30: 2, d90: 2, older: 1, unknown: 1 });
assert.deepEqual(stats.years, [[2020, 1], [2021, 2]]);
assert.equal(stats.topStars[0].name, 'Alpha');
assert.equal(stats.topStars[0].stars, 120);

const row = historyRow({ entries, stats }, '2026-12-12');
assert.deepEqual(row, { date: '2026-12-12', count: 4, sources: 3, authors: 3, stars: 124, fresh30: 2, fresh90: 2 });
let text = appendHistory('', row);
assert.equal(text, `${JSON.stringify(row)}\n`);
const newer = { ...row, date: '2026-12-13', count: 5 };
text = appendHistory(text, newer);
assert.deepEqual(text.trim().split('\n').map(line => JSON.parse(line).date), ['2026-12-12', '2026-12-13']);
const replaced = { ...row, count: 6 };
text = appendHistory(text, replaced);
const rows = text.trim().split('\n').map(line => JSON.parse(line));
assert.equal(rows.length, 2);
assert.equal(rows[0].count, 6);
assert.equal(rows[1].count, 5);
assert.equal(appendHistory('not json\n', row).trim(), JSON.stringify(row));
console.log('Stats aggregation and history append tests passed');
