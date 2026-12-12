import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { detectAvailableBrowser } from '../crawler/browserLauncher.js';
import { createJobQueue } from './jobQueue.js';
import { createPreviewRouter } from './previewServer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export async function startCopyItServer({ port = Number(process.env.PORT || 3000), dataDir = null } = {}) {
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : process.env.COPYIT_DATA_DIR
      ? path.resolve(process.env.COPYIT_DATA_DIR)
      : path.join(ROOT_DIR, 'data');

  const tempJobsDir = (dataDir || process.env.COPYIT_DATA_DIR)
    ? path.join(resolvedDataDir, 'temp', 'jobs')
    : path.join(ROOT_DIR, 'temp', 'jobs');

  await fsp.mkdir(tempJobsDir, { recursive: true });
  await fsp.mkdir(resolvedDataDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const jobQueue = createJobQueue({ tempRoot: tempJobsDir, dataDir: resolvedDataDir });
  const appVersion = readPackageVersion();

function spawnDetachedCommand(cmd, args, options = {}) {
  return new Promise((resolve) => {
    let settled = false;
    try {
      const child = spawn(cmd, args, {
        detached: true,
        stdio: 'ignore',
        ...options
      });
      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: err.message });
      });
      child.unref();
      setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: true });
      }, 150);
    } catch (err) {
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: err.message });
      }
    }
  });
}

app.use(express.static(PUBLIC_DIR));
app.use('/preview', createPreviewRouter(jobQueue));

function resolveMcpServerPath() {
  if (process.resourcesPath) {
    const packaged = path.join(process.resourcesPath, 'mcp-server.js');
    if (fs.existsSync(packaged)) return packaged;
  }
  return path.join(ROOT_DIR, 'mcp-server.js');
}

app.get('/api/system/status', (_req, res) => {
  const browser = detectAvailableBrowser();
  const mcpServerPath = resolveMcpServerPath();
  return res.json({
    browserFound: browser.found,
    browserName: browser.name,
    browserChannel: browser.channel,
    dataDir: resolvedDataDir,
    appVersion,
    mcpServerPath
  });
});

app.post('/api/clone', (req, res) => {
  const { url, headful, waitForManualStart, scrollStepDelayMs, snapshotDomFallback, crawlMode, maxPages, staticPreview } =
    req.body || {};

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Please provide a valid URL.' });
  }

  let parsed;
  try {
    parsed = new URL(url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only HTTP/HTTPS URLs are supported.');
    }
  } catch (err) {
    return res.status(400).json({ error: `Invalid URL: ${err.message}` });
  }

  const effectiveCrawlMode = crawlMode === 'full' || Number(maxPages) > 1 ? 'full' : 'single';
  const normalizedMaxPages = effectiveCrawlMode === 'full'
    ? Math.max(2, Math.min(500, Number(maxPages) || 100))
    : 1;

  const job = jobQueue.createJob(parsed.toString(), {
    headful: Boolean(headful),
    waitForManualStart: Boolean(waitForManualStart),
    scrollStepDelayMs: Number(scrollStepDelayMs) || 450,
    snapshotDomFallback: Boolean(snapshotDomFallback),
    crawlMode: effectiveCrawlMode,
    maxPages: normalizedMaxPages,
    staticPreview: staticPreview === undefined ? true : Boolean(staticPreview)
  });

  return res.status(202).json(job);
});

app.get('/api/queue', (_req, res) => {
  return res.json(jobQueue.getQueueStatus());
});

app.get('/api/history', async (_req, res) => {
  try {
    const history = await jobQueue.getHistory();
    return res.json(history);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/storage/purge-temp', async (_req, res) => {
  try {
    const result = await jobQueue.purgeTemp();
    const history = await jobQueue.getHistory();
    return res.json({ ...result, history });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/jobs/:jobId', async (req, res) => {
  const snap = jobQueue.getJobSnapshot(req.params.jobId);
  if (!snap) {
    return res.status(404).json({ error: 'Job not found.' });
  }
  const [skillMarkdown, components] = await Promise.all([
    jobQueue.readSkillMarkdown(req.params.jobId),
    jobQueue.listNextComponents(req.params.jobId)
  ]);
  const liveJob = jobQueue.getJob(req.params.jobId);
  return res.json({
    ...snap,
    skillMarkdown,
    components,
    logs: liveJob?.logs || []
  });
});

app.get('/api/jobs/:jobId/skill', async (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Clone not found.' });
  }
  const content = await jobQueue.readSkillMarkdown(req.params.jobId);
  if (!content) {
    return res.status(404).json({ error: 'SKILL.md not generated for this clone.' });
  }

  const filename = `${job.host || 'site'}-SKILL.md`;
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  if (req.query.inline !== '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  }
  return res.send(content);
});

app.put('/api/jobs/:jobId/skill', async (req, res) => {
  const { content } = req.body || {};
  if (typeof content !== 'string') {
    return res.status(400).json({ error: 'Request body must include a string "content" field.' });
  }
  const result = await jobQueue.saveSkillMarkdown(req.params.jobId, content);
  if (!result.ok) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }
  return res.json(result);
});

app.get('/api/jobs/:jobId/fonts.css', async (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  if (!job) {
    res.setHeader('Content-Type', 'text/css; charset=utf-8');
    return res.send('');
  }
  const baseDir = job.outputDir || job.jobDir;
  const nextDir = job.nextDir || (baseDir ? path.join(baseDir, '2-nextjs-app') : null);
  const globalsPath = nextDir ? path.join(nextDir, 'app', 'globals.css') : null;
  let cssSource = '';
  if (globalsPath && fs.existsSync(globalsPath)) {
    cssSource = await fsp.readFile(globalsPath, 'utf8').catch(() => '');
  } else {
    cssSource = (await jobQueue.readSkillMarkdown(req.params.jobId)) || '';
  }

  const fontFaceBlocks = cssSource.match(/@font-face\s*\{[\s\S]*?\}/gi) || [];
  const jobIdEnc = encodeURIComponent(req.params.jobId);
  const rewritten = fontFaceBlocks
    .map((block) =>
      block
        .replace(/url\(\s*(['"]?)\/fonts\/([^'")]+)\1\s*\)/gi, (_, q, file) => `url(${q}/api/jobs/${jobIdEnc}/font-file/${file}${q})`)
        .replace(/url\(\s*(['"]?)\/_assets\/([^'")]+)\1\s*\)/gi, (_, q, rest) => `url(${q}/preview/${jobIdEnc}/_assets/${rest}${q})`)
    )
    .join('\n\n');

  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  return res.send(rewritten);
});

app.get('/api/jobs/:jobId/font-file/:filename', (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  if (!job) {
    return res.status(404).end();
  }
  const baseDir = job.outputDir || job.jobDir;
  const nextDir = job.nextDir || (baseDir ? path.join(baseDir, '2-nextjs-app') : null);
  const fontsDir = nextDir ? path.join(nextDir, 'public', 'fonts') : null;
  if (!fontsDir || !fs.existsSync(fontsDir)) {
    return res.status(404).end();
  }
  const safeName = path.basename(req.params.filename || '');
  const absPath = path.join(fontsDir, safeName);
  if (!absPath.startsWith(path.resolve(fontsDir)) || !fs.existsSync(absPath)) {
    return res.status(404).end();
  }
  return res.sendFile(absPath);
});

app.post('/api/jobs/:jobId/open-folder', async (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  const targetDir = job?.outputDir || job?.jobDir;
  if (!job || !targetDir || !fs.existsSync(targetDir)) {
    return res.status(404).json({ error: 'Clone output folder not found on disk.' });
  }

  const cmd =
    process.platform === 'win32'
      ? 'explorer'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';

  const result = await spawnDetachedCommand(cmd, [path.resolve(targetDir)]);
  if (!result.ok) {
    return res.status(500).json({ error: `Could not open folder: ${result.error}` });
  }
  return res.json({ ok: true, path: targetDir });
});

app.post('/api/jobs/:jobId/open-editor', async (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Clone not found.' });
  }
  const baseDir = job.outputDir || job.jobDir;
  const candidates = [
    job.nextDir,
    baseDir ? path.join(baseDir, '2-nextjs-app') : null,
    baseDir ? path.join(baseDir, 'nextjs') : null
  ].filter(Boolean);

  const nextDir = candidates.find((dir) => fs.existsSync(dir));
  if (!nextDir) {
    return res.status(404).json({ error: '2-nextjs-app/ directory not found on disk.' });
  }

  const result = await spawnDetachedCommand('code', [path.resolve(nextDir)], {
    shell: process.platform === 'win32'
  });
  if (!result.ok) {
    return res.status(500).json({ error: `Could not launch VS Code (code): ${result.error}` });
  }
  return res.json({ ok: true, path: nextDir });
});

app.delete('/api/jobs/:jobId', async (req, res) => {
  const result = await jobQueue.deleteJob(req.params.jobId);
  if (!result.ok) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }
  return res.json({ ok: true });
});

app.get('/api/jobs/:jobId/events', (req, res) => {
  const ok = jobQueue.subscribe(req.params.jobId, res);
  if (!ok) {
    res.status(404).json({ error: 'Job not found.' });
  }
});

app.post('/api/jobs/:jobId/start-capture', (req, res) => {
  const triggered = jobQueue.triggerManualStart(req.params.jobId);
  if (!triggered) {
    return res.status(409).json({ error: 'Job is not currently waiting for a manual trigger.' });
  }
  return res.json({ ok: true });
});

app.post('/api/jobs/:jobId/focus-browser', async (req, res) => {
  const focused = await jobQueue.focusJobBrowser(req.params.jobId);
  if (!focused) {
    return res.status(409).json({ error: 'No active visible browser window for this job.' });
  }
  return res.json({ ok: true });
});

app.post('/api/jobs/:jobId/cancel', (req, res) => {
  const result = jobQueue.cancelJob(req.params.jobId);
  if (!result.ok) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }
  return res.json({ ok: true, job: result.job });
});

app.get('/api/jobs/:jobId/download', (req, res) => {
  const job = jobQueue.getJob(req.params.jobId);
  if (!job || job.status !== 'completed' || !fs.existsSync(job.zipPath)) {
    return res.status(404).json({ error: 'Clone archive not available yet.' });
  }

  const filename = `${job.host}-clone.zip`;
  return res.download(job.zipPath, filename);
});

  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`CopyIt server listening at ${url} (dataDir: ${resolvedDataDir})`);
      resolve({ server, port: actualPort, url, dataDir: resolvedDataDir, appVersion });
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        const fallbackServer = app.listen(0, '127.0.0.1', () => {
          const addr = fallbackServer.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : 0;
          const url = `http://127.0.0.1:${actualPort}`;
          console.log(`CopyIt server listening at ${url} (dataDir: ${resolvedDataDir})`);
          resolve({ server: fallbackServer, port: actualPort, url, dataDir: resolvedDataDir, appVersion });
        });
        fallbackServer.on('error', reject);
      } else {
        reject(err);
      }
    });
  });
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await startCopyItServer();
}
