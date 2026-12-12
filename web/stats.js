const DAY = 86_400_000;
const TOP = 100;

function dateValue(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

function ownerOf(entry) {
  return entry.owner || entry.repo?.split('/')[0] || '未知';
}

function authorOf(entry) {
  return (entry.author || '').trim() || ownerOf(entry);
}

export function computeStats(entries, now = Date.now()) {
  const sources = new Map();
  const authors = new Map();
  const years = new Map();
  const stars = { total: 0, zero: 0, under10: 0, under100: 0, atLeast100: 0 };
  const freshness = { d7: 0, d30: 0, d90: 0, older: 0, unknown: 0 };
  const topStars = [];
  for (const entry of entries) {
    const owner = ownerOf(entry);
    const author = authorOf(entry);
    const value = Number(entry.stars) || 0;
    stars.total += value;
    const source = sources.get(owner) || { name: owner, count: 0, stars: 0 };
    source.count++;
    source.stars += value;
    sources.set(owner, source);
    const writer = authors.get(author) || { name: author, count: 0, stars: 0 };
    writer.count++;
    writer.stars += value;
    authors.set(author, writer);
    if (value === 0) stars.zero++;
    else if (value < 10) stars.under10++;
    else if (value < 100) stars.under100++;
    else stars.atLeast100++;
    const pushed = dateValue(entry.pushedAt);
    if (pushed === null) freshness.unknown++;
    else {
      const days = (now - pushed) / DAY;
      if (days < 7) { freshness.d7++; freshness.d30++; freshness.d90++; }
      else if (days < 30) { freshness.d30++; freshness.d90++; }
      else if (days < 90) freshness.d90++;
      else freshness.older++;
    }
    const created = dateValue(entry.createdAt);
    if (created !== null) {
      const year = new Date(created).getUTCFullYear();
      years.set(year, (years.get(year) || 0) + 1);
    }
    topStars.push({ name: entry.name, repo: entry.repo, stars: value, pushedAt: entry.pushedAt || null });
  }
  const ranked = map => [...map.values()]
    .sort((a, b) => b.count - a.count || b.stars - a.stars || a.name.localeCompare(b.name))
    .slice(0, TOP);
  return {
    generatedAt: new Date(now).toISOString(),
    kpis: { count: entries.length, sources: sources.size, authors: authors.size, stars: stars.total },
    sources: ranked(sources),
    authors: ranked(authors),
    stars,
    freshness,
    years: [...years.entries()].sort((a, b) => a[0] - b[0]),
    topStars: topStars.sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name)).slice(0, 10),
  };
}
