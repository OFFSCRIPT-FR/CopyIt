import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { detectAllAvailableBrowsers, detectAvailableBrowser } from '../crawler/browserLauncher.js';
import { createConfigStore, STORAGE_QUOTA_PRESETS, resolveUserDataDir } from '../utils/configStore.js';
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

export async function startCopyItServer({
  port = Number(process.env.PORT || 3000),
  dataDir = null,
  userDataDir = null
} = {}) {
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : process.env.COPYIT_DATA_DIR
      ? path.resolve(process.env.COPYIT_DATA_DIR)
      : path.join(ROOT_DIR, 'data');

  const resolvedUserDataDir = resolveUserDataDir(userDataDir || resolvedDataDir);

  const tempJobsDir = (dataDir || process.env.COPYIT_DATA_DIR)
    ? path.join(resolvedDataDir, 'temp', 'jobs')
    : path.join(ROOT_DIR, 'temp', 'jobs');

  await fsp.mkdir(tempJobsDir, { recursive: true });
  await fsp.mkdir(resolvedDataDir, { recursive: true });
  await fsp.mkdir(resolvedUserDataDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const configStore = createConfigStore({
    userDataDir: resolvedUserDataDir,
    defaultWorkspaceDir: resolvedDataDir
  });
  const jobQueue = createJobQueue({
    tempRoot: tempJobsDir,
    dataDir: resolvedDataDir,
    configStore
  });
  const appVersion = readPackageVersion();
  const activeChildProcesses = new Set();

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

const MCP_TOOLS_CATALOG = [
  {
    name: 'clone_site',
    summary: 'Captures a website locally (static, Next.js SPA, or WebGL), optionally crawling all same-domain routes, and outputs 1-exact-static/, 2-nextjs-app/, and SKILL.md.',
    inputSchema: '{ url: string, preset?: "static"|"nextjs"|"webgl", fullSite?: boolean }'
  },
  {
    name: 'get_site_skill',
    summary: 'Returns the architectural SKILL.md blueprint (polarity, layer stack, shape grammar, fonts, motion, and contract) from cache or fresh capture.',
    inputSchema: '{ url: string }'
  },
  {
    name: 'inspect_dom_structure',
    summary: 'Inspects extracted DOM structure, Declarative Shadow DOM templates, adoptedStyleSheets, fonts, color tokens, and Next.js components.',
    inputSchema: '{ urlOrId: string }'
  },
  {
    name: 'list_saved_clones',
    summary: 'Lists locally saved clones with source URLs, presets, asset counts, captured routes, and folder paths.',
    inputSchema: '{} (no required arguments)'
  }
];

function getMcpClientTargets(mcpServerPath) {
  const home = os.homedir();
  const entry = {
    command: 'node',
    args: [mcpServerPath],
    env: {
      COPYIT_DATA_DIR: resolvedDataDir,
      COPYIT_USER_DATA_DIR: resolvedUserDataDir
    }
  };
  const payload = JSON.stringify({ mcpServers: { copyit: entry } }, null, 2);

  return {
    claude: {
      id: 'claude',
      label: 'Claude Code',
      configPath: path.join(home, '.claude.json'),
      canAutoInject: true,
      json: payload
    },
    cursor: {
      id: 'cursor',
      label: 'Cursor',
      configPath: path.join(home, '.cursor', 'mcp.json'),
      canAutoInject: true,
      json: payload
    },
    windsurf: {
      id: 'windsurf',
      label: 'Windsurf',
      configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      canAutoInject: true,
      json: payload
    },
    antigravity: {
      id: 'antigravity',
      label: 'Antigravity / Custom MCP',
      configPath: path.join(home, '.gemini', 'config', 'mcp_config.json'),
      canAutoInject: true,
      json: payload
    }
  };
}

app.get('/api/system/status', (_req, res) => {
  const config = configStore.readConfigSync();
  const browser = detectAvailableBrowser({
    name: config.captureEngine?.preferredBrowserName,
    channel: config.captureEngine?.preferredBrowserChannel,
    executablePath: config.captureEngine?.preferredBrowserPath
  });
  const detectedBrowsers = detectAllAvailableBrowsers();
  const mcpServerPath = resolveMcpServerPath();
  return res.json({
    browserFound: browser.found,
    browserName: browser.name,
    browserChannel: browser.channel,
    browserExecutablePath: browser.executablePath,
    preferredBrowserName: config.captureEngine?.preferredBrowserName || browser.name || '',
    detectedBrowsers,
    dataDir: resolvedDataDir,
    userDataDir: resolvedUserDataDir,
    appVersion,
    mcpServerPath,
    onboardingCompleted: Boolean(config.onboardingCompleted),
    onboardingSchemaVersion: Number(config.onboardingSchemaVersion || config.onboardingVersion || 2),
    onboardingVersion: Number(config.onboardingVersion || 2),
    config
  });
});

app.get('/api/config', (_req, res) => {
  return res.json({
    config: configStore.readConfigSync(),
    quotaPresets: Object.keys(STORAGE_QUOTA_PRESETS)
  });
});

app.put('/api/config', (req, res) => {
  try {
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = configStore.saveConfigSync(patch);
    return res.json({ ok: true, config: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/onboarding/complete', (req, res) => {
  try {
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = configStore.saveConfigSync({
      ...patch,
      onboardingCompleted: true,
      onboardingSchemaVersion: 2,
      onboardingVersion: 2
    });
    return res.json({ ok: true, config: saved });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/onboarding/reset', (_req, res) => {
  try {
    const saved = configStore.saveConfigSync({
      onboardingCompleted: false,
      onboardingSchemaVersion: 2,
      onboardingVersion: 2
    });
    return res.json({ ok: true, config: saved });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/analytics', async (_req, res) => {
  try {
    const summary = await jobQueue.getAnalyticsOverview();
    return res.json(summary);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/storage', async (_req, res) => {
  try {
    const storage = await jobQueue.getStorageOverview();
    return res.json(storage);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/jobs/:jobId/regenerate-skill', async (req, res) => {
  try {
    const result = await jobQueue.regenerateSkillForJob(req.params.jobId);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/mcp/status', (_req, res) => {
  const mcpServerPath = resolveMcpServerPath();
  const config = configStore.readConfigSync();
  const enabledMap = config.mcp?.enabledTools || {};
  const universalEntry = {
    command: 'node',
    args: [mcpServerPath],
    env: {
      COPYIT_DATA_DIR: resolvedDataDir,
      COPYIT_USER_DATA_DIR: resolvedUserDataDir
    }
  };
  const universalConfig = { mcpServers: { copyit: universalEntry } };
  const universalJson = JSON.stringify(universalConfig, null, 2);
  return res.json({
    transport: 'stdio',
    status: fs.existsSync(mcpServerPath) ? 'ready' : 'missing',
    mcpServerPath,
    nodeCommand: 'node',
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    dataDir: resolvedDataDir,
    userDataDir: resolvedUserDataDir,
    universalConfig,
    universalJson,
    clients: getMcpClientTargets(mcpServerPath),
    tools: MCP_TOOLS_CATALOG.map((t) => ({
      ...t,
      enabled: enabledMap[t.name] !== false
    }))
  });
});

app.post('/api/mcp/test', async (_req, res) => {
  const mcpServerPath = resolveMcpServerPath();
  if (!fs.existsSync(mcpServerPath)) {
    return res.status(404).json({ ok: false, error: `MCP script not found at ${mcpServerPath}` });
  }

  const startMs = Date.now();
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn('node', [mcpServerPath], {
        env: {
          ...process.env,
          COPYIT_DATA_DIR: resolvedDataDir,
          COPYIT_USER_DATA_DIR: resolvedUserDataDir
        },
        stdio: ['pipe', 'pipe', 'pipe']
      });
      activeChildProcesses.add(child);

      let stdoutBuf = '';
      let stderrBuf = '';
      let initAck = false;
      let settled = false;

      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        activeChildProcesses.delete(child);
        try { child.kill(); } catch {}
        fn(val);
      };

      const timer = setTimeout(() => {
        finish(reject, new Error(`MCP handshake timed out. ${stderrBuf.trim()}`));
      }, 8000);

      child.once('error', (err) => finish(reject, err));
      child.stderr.on('data', (d) => {
        stderrBuf += d.toString();
      });

      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.id === 1 && !initAck) {
              initAck = true;
              const listReq = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
              child.stdin.write(`${listReq}\n`);
            } else if (msg.id === 2) {
              const latencyMs = Math.max(1, Date.now() - startMs);
              const tools = Array.isArray(msg.result?.tools) ? msg.result.tools.map((t) => t.name) : [];
              finish(resolve, {
                ok: true,
                latencyMs,
                pid: child.pid,
                tools,
                toolsCount: tools.length
              });
            }
          } catch {}
        }
      });

      const initReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'copyit-handshake-probe', version: appVersion }
        }
      });
      child.stdin.write(`${initReq}\n`);
    });

    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
});

app.post('/api/mcp/inject', async (req, res) => {
  try {
    const clientKey = String(req.body?.client || '').trim().toLowerCase();
    const mcpServerPath = resolveMcpServerPath();
    const targets = getMcpClientTargets(mcpServerPath);
    const target = targets[clientKey];
    if (!target || !target.canAutoInject) {
      return res.status(400).json({ error: `Unsupported MCP client target: ${clientKey}` });
    }

    const configFile = target.configPath;
    await fsp.mkdir(path.dirname(configFile), { recursive: true });
    let existing = {};
    if (fs.existsSync(configFile)) {
      try {
        existing = JSON.parse(await fsp.readFile(configFile, 'utf8'));
      } catch {
        return res.status(400).json({ error: `Existing config at ${configFile} is not valid JSON.` });
      }
    }

    const nextConfig = {
      ...existing,
      mcpServers: {
        ...(existing.mcpServers && typeof existing.mcpServers === 'object' ? existing.mcpServers : {}),
        copyit: {
          command: 'node',
          args: [mcpServerPath],
          env: {
            COPYIT_DATA_DIR: resolvedDataDir,
            COPYIT_USER_DATA_DIR: resolvedUserDataDir
          }
        }
      }
    };

    await fsp.writeFile(configFile, JSON.stringify(nextConfig, null, 2), 'utf8');
    return res.json({ ok: true, client: clientKey, configPath: configFile });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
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

  const shutdownChildren = async () => {
    try {
      jobQueue.shutdownAll?.();
    } catch {}
    for (const child of Array.from(activeChildProcesses)) {
      try {
        child.kill();
      } catch {}
      activeChildProcesses.delete(child);
    }
  };

  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`CopyIt server listening at ${url} (dataDir: ${resolvedDataDir})`);
      resolve({
        server,
        port: actualPort,
        url,
        dataDir: resolvedDataDir,
        userDataDir: resolvedUserDataDir,
        appVersion,
        configStore,
        shutdownChildren
      });
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && port !== 0) {
        const fallbackServer = app.listen(0, '127.0.0.1', () => {
          const addr = fallbackServer.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : 0;
          const url = `http://127.0.0.1:${actualPort}`;
          console.log(`CopyIt server listening at ${url} (dataDir: ${resolvedDataDir})`);
          resolve({
            server: fallbackServer,
            port: actualPort,
            url,
            dataDir: resolvedDataDir,
            userDataDir: resolvedUserDataDir,
            appVersion,
            configStore,
            shutdownChildren
          });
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
