#!/usr/bin/env node
// Append one aggregate row a day so the stats page can draw trends.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computeStats } from '../web/stats.js';

export function dayStamp(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function historyRow(catalog, date = dayStamp()) {
  const stats = catalog.stats?.kpis ? catalog.stats : computeStats(catalog.entries || []);
  return {
    date,
    count: stats.kpis.count,
    sources: stats.kpis.sources,
    authors: stats.kpis.authors,
    stars: stats.kpis.stars,
    fresh30: stats.freshness.d30,
    fresh90: stats.freshness.d90,
  };
}

export function appendHistory(text, row) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* ignore malformed lines */ }
  }
  const index = rows.findIndex(existing => existing.date === row.date);
  if (index >= 0) rows[index] = row;
  else rows.push(row);
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return `${rows.map(existing => JSON.stringify(existing)).join('\n')}\n`;
}

export function updateHistory(catalogPath, historyPath) {
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const previous = existsSync(historyPath) ? readFileSync(historyPath, 'utf8') : '';
  const row = historyRow(catalog);
  writeFileSync(historyPath, appendHistory(previous, row));
  return row;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const catalogPath = process.argv[2] || 'web/catalog.json';
  const historyPath = process.argv[3] || 'web/history.jsonl';
  const row = updateHistory(catalogPath, historyPath);
  console.error(`history ${row.date}: ${row.count} apps, ${row.sources} sources, ${row.authors} authors`);
}
