import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HISTORY_PATH = path.resolve('stats/uniques-history.json');
const MARKDOWN_PATH = path.resolve('stats/UNIQUES.md');

function toDateKey(isoTimestamp) {
  return String(isoTimestamp || '').slice(0, 10);
}

export function computeExeDownloads(releases) {
  if (!Array.isArray(releases)) return 0;
  let total = 0;
  for (const rel of releases) {
    const assets = Array.isArray(rel?.assets) ? rel.assets : [];
    for (const asset of assets) {
      const name = String(asset?.name || '').toLowerCase();
      if (name.endsWith('.exe')) {
        total += Number(asset?.download_count || 0);
      }
    }
  }
  return total;
}

export function createEmptyHistory(repo) {
  return {
    repository: repo,
    updated_at: null,
    all_time_sum_unique_cloners: 0,
    all_time_sum_total_clones: 0,
    all_time_sum_unique_visitors: 0,
    all_time_sum_total_views: 0,
    latest_total_exe_downloads: 0,
    days: {}
  };
}

export function mergeTrafficData(
  prevHistory,
  { repo, clonesPayload, viewsPayload, totalExeDownloads, todayUtc = new Date().toISOString().slice(0, 10), nowIso = new Date().toISOString() }
) {
  const prev = prevHistory && typeof prevHistory === 'object' ? prevHistory : createEmptyHistory(repo);
  const prevDays = prev.days && typeof prev.days === 'object' ? prev.days : {};

  // Clone existing day entries untouched first so older dates are never lost or lowered
  const mergedDays = {};
  for (const [dateKey, entry] of Object.entries(prevDays)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !entry || typeof entry !== 'object') continue;
    mergedDays[dateKey] = {
      unique_cloners: Number(entry.unique_cloners || 0),
      total_clones: Number(entry.total_clones || 0),
      unique_visitors: Number(entry.unique_visitors || 0),
      total_views: Number(entry.total_views || 0),
      ...(entry.cumulative_exe_downloads !== undefined
        ? { cumulative_exe_downloads: Number(entry.cumulative_exe_downloads || 0) }
        : {})
    };
  }

  let dataChanged = !prevHistory;

  const ensureDay = (dateKey) => {
    if (!mergedDays[dateKey]) {
      mergedDays[dateKey] = {
        unique_cloners: 0,
        total_clones: 0,
        unique_visitors: 0,
        total_views: 0
      };
      dataChanged = true;
    }
    return mergedDays[dateKey];
  };

  for (const item of Array.isArray(clonesPayload?.clones) ? clonesPayload.clones : []) {
    const key = toDateKey(item?.timestamp);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const target = ensureDay(key);
    const nextUniques = Math.max(target.unique_cloners, Number(item?.uniques || 0));
    const nextCount = Math.max(target.total_clones, Number(item?.count || 0));
    if (nextUniques !== target.unique_cloners || nextCount !== target.total_clones) {
      target.unique_cloners = nextUniques;
      target.total_clones = nextCount;
      dataChanged = true;
    }
  }

  for (const item of Array.isArray(viewsPayload?.views) ? viewsPayload.views : []) {
    const key = toDateKey(item?.timestamp);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const target = ensureDay(key);
    const nextUniques = Math.max(target.unique_visitors, Number(item?.uniques || 0));
    const nextCount = Math.max(target.total_views, Number(item?.count || 0));
    if (nextUniques !== target.unique_visitors || nextCount !== target.total_views) {
      target.unique_visitors = nextUniques;
      target.total_views = nextCount;
      dataChanged = true;
    }
  }

  const exeTotal = Number(totalExeDownloads || 0);
  if (exeTotal !== Number(prev.latest_total_exe_downloads || 0)) {
    dataChanged = true;
  }

  if (mergedDays[todayUtc] || exeTotal > 0 || !prevHistory) {
    const todayEntry = ensureDay(todayUtc);
    const nextExeSnap = Math.max(Number(todayEntry.cumulative_exe_downloads || 0), exeTotal);
    if (todayEntry.cumulative_exe_downloads !== nextExeSnap) {
      todayEntry.cumulative_exe_downloads = nextExeSnap;
      dataChanged = true;
    }
  }

  // Re-sort days chronologically and calculate running totals
  const sortedDays = {};
  let sumUniqueCloners = 0;
  let sumTotalClones = 0;
  let sumUniqueVisitors = 0;
  let sumTotalViews = 0;

  for (const key of Object.keys(mergedDays).sort()) {
    const d = mergedDays[key];
    sortedDays[key] = d;
    sumUniqueCloners += d.unique_cloners;
    sumTotalClones += d.total_clones;
    sumUniqueVisitors += d.unique_visitors;
    sumTotalViews += d.total_views;
  }

  const nextHistory = {
    repository: repo || prev.repository || 'OFFSCRIPT-FR/CopyIt',
    updated_at: dataChanged ? nowIso : prev.updated_at || nowIso,
    all_time_sum_unique_cloners: sumUniqueCloners,
    all_time_sum_total_clones: sumTotalClones,
    all_time_sum_unique_visitors: sumUniqueVisitors,
    all_time_sum_total_views: sumTotalViews,
    latest_total_exe_downloads: exeTotal,
    days: sortedDays
  };

  return { history: nextHistory, changed: dataChanged };
}

export function renderStatsMarkdown(history) {
  const days = history?.days && typeof history.days === 'object' ? history.days : {};
  const keysDesc = Object.keys(days).sort().reverse();

  const lines = [
    `# ${history.repository} — Unique Traffic & Download History`,
    '',
    `> Automatically preserved beyond GitHub's 14-day rolling traffic window. Last updated: \`${history.updated_at || 'N/A'}\``,
    '',
    '## Running Totals',
    '',
    '| Metric | Value |',
    '| :--- | ---: |',
    `| **All-Time Unique Cloners (sum of daily uniques)** | ${Number(history.all_time_sum_unique_cloners || 0).toLocaleString('en-US')} |`,
    `| **All-Time Total Clones** | ${Number(history.all_time_sum_total_clones || 0).toLocaleString('en-US')} |`,
    `| **All-Time Unique Visitors (sum of daily uniques)** | ${Number(history.all_time_sum_unique_visitors || 0).toLocaleString('en-US')} |`,
    `| **All-Time Total Views** | ${Number(history.all_time_sum_total_views || 0).toLocaleString('en-US')} |`,
    `| **Latest Cumulative \`.exe\` Downloads (all releases)** | ${Number(history.latest_total_exe_downloads || 0).toLocaleString('en-US')} |`,
    '',
    '## Daily Log',
    '',
    '| Date (UTC) | Unique Cloners | Total Clones | Unique Visitors | Total Views | Cumulative `.exe` Downloads |',
    '| :--- | ---: | ---: | ---: | ---: | ---: |'
  ];

  if (keysDesc.length === 0) {
    lines.push('| _No daily traffic recorded yet_ | 0 | 0 | 0 | 0 | 0 |');
  } else {
    for (const dateKey of keysDesc) {
      const d = days[dateKey];
      const exeCell =
        d.cumulative_exe_downloads !== undefined
          ? Number(d.cumulative_exe_downloads).toLocaleString('en-US')
          : '—';
      lines.push(
        `| \`${dateKey}\` | ${Number(d.unique_cloners || 0).toLocaleString('en-US')} | ${Number(d.total_clones || 0).toLocaleString('en-US')} | ${Number(d.unique_visitors || 0).toLocaleString('en-US')} | ${Number(d.total_views || 0).toLocaleString('en-US')} | ${exeCell} |`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

async function githubGetJson(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'copyit-track-stats'
    }
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status} for ${url}: ${body}`);
  }
  const data = await res.json();
  return { data, link: res.headers.get('link') || '' };
}

async function fetchAllReleases(repo, token) {
  const releases = [];
  let nextUrl = `https://api.github.com/repos/${repo}/releases?per_page=100`;
  while (nextUrl) {
    const { data, link } = await githubGetJson(nextUrl, token);
    if (Array.isArray(data)) releases.push(...data);
    const match = link.match(/<([^>]+)>;\s*rel="next"/);
    nextUrl = match ? match[1] : null;
  }
  return releases;
}

async function main() {
  const token = process.env.TRAFFIC_TOKEN || '';
  const repo = process.env.GITHUB_REPOSITORY || 'OFFSCRIPT-FR/CopyIt';

  if (!token) {
    console.error(
      'ERROR: TRAFFIC_TOKEN environment variable / secret is missing.\n' +
        'Create a Fine-grained PAT with Administration: Read-only on OFFSCRIPT-FR/CopyIt and save it as repository secret TRAFFIC_TOKEN.'
    );
    process.exit(1);
  }

  const [{ data: clonesPayload }, { data: viewsPayload }, releases] = await Promise.all([
    githubGetJson(`https://api.github.com/repos/${repo}/traffic/clones`, token),
    githubGetJson(`https://api.github.com/repos/${repo}/traffic/views`, token),
    fetchAllReleases(repo, token)
  ]);

  const totalExeDownloads = computeExeDownloads(releases);

  let prevHistory = null;
  if (fs.existsSync(HISTORY_PATH)) {
    prevHistory = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
  }

  const { history, changed } = mergeTrafficData(prevHistory, {
    repo,
    clonesPayload,
    viewsPayload,
    totalExeDownloads
  });

  const mdContent = renderStatsMarkdown(history);
  const mdExists = fs.existsSync(MARKDOWN_PATH);
  const prevMd = mdExists ? fs.readFileSync(MARKDOWN_PATH, 'utf8') : '';

  if (!changed && prevHistory && prevMd === mdContent) {
    console.log('No new traffic or release download changes detected; keeping existing stats files untouched.');
    return;
  }

  fs.mkdirSync(path.dirname(HISTORY_PATH), { recursive: true });
  fs.writeFileSync(HISTORY_PATH, `${JSON.stringify(history, null, 2)}\n`, 'utf8');
  fs.writeFileSync(MARKDOWN_PATH, mdContent, 'utf8');

  console.log(
    `Updated stats for ${repo}: ${Object.keys(history.days).length} days archived, ` +
      `${history.all_time_sum_unique_cloners} unique cloners, ` +
      `${history.all_time_sum_unique_visitors} unique visitors, ` +
      `${history.latest_total_exe_downloads} total .exe downloads.`
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
