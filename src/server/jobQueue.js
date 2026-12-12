import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { captureWebsite } from '../crawler/index.js';
import { generateFrameworkExports } from '../packager/frameworkExporter.js';
import { writeOfflineLaunchers } from '../packager/launcherTemplates.js';
import { buildZipArchive } from '../packager/zipBuilder.js';
import { rewriteCapturedSite } from '../rewriter/index.js';

const TRANSIENT_FAILURE_TTL_MS = 24 * 60 * 60 * 1000;

function inferLogLevel(rawLine) {
  const lower = String(rawLine || '').toLowerCase();
  if (lower.includes('error') || lower.includes('failed') || lower.includes('cancelled')) return 'err';
  if (lower.includes('warning') || lower.includes('paused') || lower.includes('timeout')) return 'warn';
  if (lower.includes('complete') || lower.includes('ready')) return 'done';
  if (lower.includes('captured') || lower.includes('asset') || lower.includes('stream')) return 'asset';
  return 'info';
}

function normalizeLogEntry(entry) {
  if (entry && typeof entry === 'object' && typeof entry.message === 'string') {
    const cleanMsg = entry.message;
    return {
      time: String(entry.time || new Date().toTimeString().slice(0, 8)).slice(0, 8),
      level: entry.level || inferLogLevel(cleanMsg),
      message: cleanMsg
    };
  }
  const raw = String(entry || '');
  const prefixMatch = raw.match(/^\[([^\]]+)\]\s*(.*)$/);
  const time = prefixMatch ? prefixMatch[1].slice(0, 8) : new Date().toTimeString().slice(0, 8);
  const message = prefixMatch ? prefixMatch[2] : raw;
  return {
    time,
    level: inferLogLevel(message),
    message
  };
}

async function getDirectoryBytes(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await getDirectoryBytes(full);
      } else if (entry.isFile()) {
        const st = await fsp.stat(full).catch(() => null);
        if (st) total += st.size;
      }
    }
  } catch {
    return 0;
  }
  return total;
}

export function createJobQueue({ tempRoot, dataDir = null, configStore = null, captureFn = captureWebsite }) {
  const jobs = new Map();
  const historyRecords = new Map(); // id -> persistent metadata record
  const queue = [];
  let activeJobId = null;
  let saveChain = Promise.resolve();

  const historyFile = dataDir ? path.join(dataDir, 'history.json') : null;
  const clonesRoot = dataDir ? path.join(dataDir, 'clones') : tempRoot;
  const persistentProfileDir = dataDir ? path.join(dataDir, 'browser-profile') : null;
  if (dataDir) {
    try {
      fs.mkdirSync(clonesRoot, { recursive: true });
    } catch {}
  }

  function loadHistorySync() {
    if (!historyFile || !fs.existsSync(historyFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.clones) ? raw.clones : [];
      for (const item of list) {
        if (!item || !item.id || !item.url) continue;
        const outputDir =
          item.outputDir ||
          (fs.existsSync(path.join(clonesRoot, item.id))
            ? path.join(clonesRoot, item.id)
            : path.join(tempRoot, item.id));
        const siteDir =
          item.siteDir ||
          (fs.existsSync(path.join(outputDir, '1-exact-static'))
            ? path.join(outputDir, '1-exact-static')
            : path.join(outputDir, 'site'));
        const nextDir =
          item.nextDir ||
          (fs.existsSync(path.join(outputDir, '2-nextjs-app'))
            ? path.join(outputDir, '2-nextjs-app')
            : path.join(outputDir, 'nextjs'));
        const skillPath =
          item.skillPath ||
          (fs.existsSync(path.join(outputDir, 'SKILL.md'))
            ? path.join(outputDir, 'SKILL.md')
            : path.join(nextDir, 'SKILL.md'));

        const recordLogs = Array.isArray(item.logs) ? item.logs.map(normalizeLogEntry) : [];
        const record = {
          id: item.id,
          url: item.url,
          title: item.title || item.domain || 'Cloned Site',
          domain: item.domain || 'site',
          createdAt: item.createdAt || Date.now(),
          assetCount: item.assetCount || 0,
          totalBytes: item.totalBytes || 0,
          zipBytes: item.zipBytes || 0,
          diskBytes: item.diskBytes || (item.totalBytes || 0) + (item.zipBytes || 0),
          detectedTech: Array.isArray(item.detectedTech) ? item.detectedTech : [],
          capturedRoutes: Array.isArray(item.capturedRoutes) ? item.capturedRoutes : [],
          designTokens: item.designTokens || { colors: [], fonts: [], borderRadii: [], cssVars: [] },
          logs: recordLogs,
          outputDir,
          siteDir,
          nextDir,
          zipPath: item.zipPath || path.join(outputDir, 'clone.zip'),
          skillPath
        };
        historyRecords.set(record.id, record);
        jobs.set(record.id, {
          id: record.id,
          targetUrl: record.url,
          title: record.title,
          host: record.domain,
          jobDir: outputDir,
          outputDir,
          siteDir,
          nextDir,
          zipPath: record.zipPath,
          skillPath,
          status: 'completed',
          message: 'Saved in Recent Clones.',
          assetCount: record.assetCount,
          totalBytes: record.totalBytes,
          zipSize: record.zipBytes,
          diskBytes: record.diskBytes,
          detectedTech: record.detectedTech,
          capturedRoutes: record.capturedRoutes,
          designTokens: record.designTokens,
          error: null,
          logs: recordLogs,
          subscribers: new Set(),
          abortController: new AbortController(),
          manualTriggerResolver: null,
          manualTriggerRejecter: null,
          createdAt: record.createdAt,
          options: {}
        });
      }
    } catch {
      // Ignore corrupt history file on startup
    }
  }

  function saveHistory() {
    if (!historyFile) return Promise.resolve();
    const sorted = Array.from(historyRecords.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    saveChain = saveChain
      .then(async () => {
        await fsp.mkdir(path.dirname(historyFile), { recursive: true });
        await fsp.writeFile(historyFile, JSON.stringify(sorted, null, 2), 'utf8');
      })
      .catch(() => {});
    return saveChain;
  }

  loadHistorySync();

  function emit(job, eventName, payload) {
    const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of job.subscribers) {
      try {
        res.write(serialized);
      } catch {
        job.subscribers.delete(res);
      }
    }
  }

  function snapshot(job) {
    return {
      id: job.id,
      targetUrl: job.targetUrl,
      title: job.title || job.host,
      host: job.host,
      domain: job.host,
      status: job.status,
      message: job.message,
      assetCount: job.assetCount,
      totalBytes: job.totalBytes,
      zipSize: job.zipSize,
      zipBytes: job.zipSize,
      diskBytes: job.diskBytes || 0,
      detectedTech: job.detectedTech || [],
      capturedRoutes: job.capturedRoutes || [],
      designTokens: job.designTokens || { colors: [], fonts: [], borderRadii: [], cssVars: [] },
      outputDir: job.outputDir || job.jobDir,
      hasSkill: Boolean(job.skillPath && fs.existsSync(job.skillPath)),
      error: job.error,
      blockingJobId: job.status === 'queued' && activeJobId && activeJobId !== job.id ? activeJobId : null,
      options: job.options,
      createdAt: job.createdAt
    };
  }

  function appendLog(job, line) {
    const message = String(line || '');
    const entry = {
      time: new Date().toTimeString().slice(0, 8),
      level: inferLogLevel(message),
      message
    };
    job.logs.push(entry);
    emit(job, 'log', { line: entry });
  }

  function setStatus(job, status, message) {
    job.status = status;
    job.message = message;
    emit(job, 'status', snapshot(job));
  }

  function throwIfCancelled(job) {
    if (job.abortController.signal.aborted || job.status === 'cancelled') {
      const err = new Error(job.error || 'Job cancelled by user.');
      err.name = 'AbortError';
      throw err;
    }
  }

  async function processNext() {
    if (activeJobId || queue.length === 0) return;

    let job = null;
    while (queue.length > 0) {
      const nextId = queue.shift();
      const candidate = jobs.get(nextId);
      if (candidate && candidate.status !== 'cancelled' && !candidate.abortController.signal.aborted) {
        job = candidate;
        break;
      }
    }
    if (!job) return;

    activeJobId = job.id;

    try {
      await fsp.mkdir(job.siteDir, { recursive: true });
      throwIfCancelled(job);

      const cfg = configStore?.readConfigSync?.() || {};
      const engineCfg = cfg.captureEngine || {};
      job.startedAtMs = Date.now();

      const captureResult = await captureFn({
        targetUrl: job.targetUrl,
        siteDir: job.siteDir,
        options: {
          viewportWidth: engineCfg.viewportWidth || 1440,
          viewportHeight: engineCfg.viewportHeight || 900,
          shadowDomDeepCapture: engineCfg.shadowDomDeepCapture !== false,
          networkIdleTimeoutMs: Number(engineCfg.networkIdleTimeoutMs) || 1400,
          preferredBrowser:
            engineCfg.preferredBrowserPath || engineCfg.preferredBrowserChannel || engineCfg.preferredBrowserName
              ? {
                  name: engineCfg.preferredBrowserName || '',
                  channel: engineCfg.preferredBrowserChannel || '',
                  executablePath: engineCfg.preferredBrowserPath || ''
                }
              : null,
          ...job.options,
          persistentProfileDir: job.options?.headful || job.options?.usePersistentProfile ? persistentProfileDir : null
        },
        signal: job.abortController.signal,
        onStatus: (status, msg) => {
          if (job.status !== 'cancelled') setStatus(job, status, msg);
        },
        onLog: (line) => appendLog(job, line),
        onProgress: ({ assetCount, totalBytes }) => {
          job.assetCount = assetCount;
          job.totalBytes = totalBytes;
          emit(job, 'progress', { assetCount, totalBytes });
        },
        onRegisterFocusBrowser: (fn) => {
          job.focusBrowserFn = fn;
        },
        waitForManualTrigger: () =>
          new Promise((resolve, reject) => {
            job.manualTriggerResolver = resolve;
            job.manualTriggerRejecter = reject;
          })
      });

      throwIfCancelled(job);

      await rewriteCapturedSite({
        siteDir: job.siteDir,
        htmlContent: captureResult.htmlContent,
        baseUrl: captureResult.baseUrl,
        pages: captureResult.pages,
        manifest: captureResult.manifest,
        onStatus: (status, msg) => setStatus(job, status, msg),
        onLog: (line) => appendLog(job, line)
      });

      throwIfCancelled(job);

      await writeOfflineLaunchers({
        siteDir: job.siteDir,
        originalUrl: captureResult.baseUrl
      });

      throwIfCancelled(job);

      const exportResult = await generateFrameworkExports({
        jobDir: job.jobDir,
        siteDir: job.siteDir,
        targetUrl: captureResult.baseUrl,
        hydratedHtml: captureResult.hydratedHtml,
        pages: captureResult.pages,
        manifest: captureResult.manifest,
        computedDesignSystem: captureResult.computedDesignSystem || null,
        onStatus: (status, msg) => setStatus(job, status, msg),
        onLog: (line) => appendLog(job, line)
      });

      throwIfCancelled(job);

      const { zipSize } = await buildZipArchive({
        siteDir: job.siteDir,
        nextDir: exportResult.nextDir,
        instructionsPath: exportResult.instructionsPath,
        skillPath: exportResult.skillPath,
        zipPath: job.zipPath,
        onStatus: (status, msg) => setStatus(job, status, msg),
        onLog: (line) => appendLog(job, line)
      });

      job.zipSize = zipSize;
      job.title = exportResult.title || job.host;
      job.nextDir = exportResult.nextDir;
      job.skillPath = exportResult.skillPath;
      job.detectedTech = exportResult.detectedTech || [];
      job.capturedRoutes = exportResult.capturedRoutes || [];
      job.designTokens = exportResult.designTokens || { colors: [], fonts: [], borderRadii: [], cssVars: [] };
      job.outputDir = job.jobDir;
      const [totalJobBytes, rawSiteBytes, rawAssetsBytes, rawNextBytes] = await Promise.all([
        getDirectoryBytes(job.jobDir),
        getDirectoryBytes(job.siteDir),
        getDirectoryBytes(path.join(job.siteDir, '_assets')),
        getDirectoryBytes(exportResult.nextDir)
      ]);
      const skillBytes = exportResult.skillPath && fs.existsSync(exportResult.skillPath)
        ? (await fsp.stat(exportResult.skillPath).catch(() => ({ size: 0 }))).size
        : 0;
      const staticOnlyBytes = Math.max(0, rawSiteBytes - rawAssetsBytes);
      const rawHtmlBytes = Buffer.byteLength(captureResult.hydratedHtml || captureResult.htmlContent || '', 'utf8');
      const durationMs = Math.max(100, Date.now() - (job.startedAtMs || Date.now()));

      job.diskBytes = totalJobBytes || job.totalBytes + zipSize;
      job.breakdown = {
        staticBytes: staticOnlyBytes,
        assetsBytes: rawAssetsBytes,
        nextBytes: rawNextBytes,
        skillBytes
      };
      appendLog(job, 'Clone complete! Preview locally, copy AI Skill, or open in VS Code.');

      historyRecords.set(job.id, {
        id: job.id,
        url: job.targetUrl,
        title: job.title,
        domain: job.host,
        createdAt: job.createdAt,
        durationMs,
        assetCount: job.assetCount,
        totalBytes: job.totalBytes,
        zipBytes: job.zipSize,
        diskBytes: job.diskBytes,
        breakdown: job.breakdown,
        detectedTech: job.detectedTech,
        capturedRoutes: job.capturedRoutes,
        designTokens: job.designTokens,
        logs: [...job.logs],
        outputDir: job.jobDir,
        siteDir: job.siteDir,
        nextDir: job.nextDir,
        zipPath: job.zipPath,
        skillPath: job.skillPath
      });
      await saveHistory();

      await configStore?.recordCaptureAnalytics?.({
        domain: job.host,
        durationMs,
        rawHtmlBytes,
        skillBytes,
        staticBytes: staticOnlyBytes,
        nextBytes: rawNextBytes,
        assetsBytes: rawAssetsBytes
      });

      // Only trigger auto-cleanup if explicitly enabled by the user (off by default)
      const latestCfg = configStore?.readConfigSync?.();
      if (latestCfg?.autoCleanupEnabled && Number(latestCfg.storageQuotaBytes) > 0) {
        await purgeTemp().catch(() => {});
      }

      setStatus(job, 'completed', 'Clone complete! Preview locally, copy AI Skill, or open in VS Code.');
    } catch (err) {
      if (job.abortController.signal.aborted || err?.name === 'AbortError' || job.status === 'cancelled') {
        if (job.status !== 'cancelled') {
          const reason = err?.message || 'Job cancelled.';
          job.error = reason;
          appendLog(job, reason);
          setStatus(job, 'cancelled', reason);
        }
      } else {
        job.error = err.message;
        appendLog(job, `ERROR: ${err.message}`);
        setStatus(job, 'failed', `Capture failed: ${err.message}`);
      }
    } finally {
      job.manualTriggerResolver = null;
      job.manualTriggerRejecter = null;
      job.focusBrowserFn = null;
      activeJobId = null;
      setImmediate(processNext);
    }
  }

  function createJob(targetUrl, options = {}) {
    const parsed = new URL(targetUrl);
    const id = crypto.randomBytes(6).toString('hex');
    const jobDir = path.join(clonesRoot, id);
    const activeJob = activeJobId ? jobs.get(activeJobId) : null;

    const job = {
      id,
      targetUrl: parsed.toString(),
      title: parsed.hostname.replace(/^www\./, ''),
      host: parsed.hostname.replace(/[^a-z0-9.-]/gi, '_'),
      jobDir,
      outputDir: jobDir,
      siteDir: path.join(jobDir, '1-exact-static'),
      nextDir: path.join(jobDir, '2-nextjs-app'),
      zipPath: path.join(jobDir, 'clone.zip'),
      skillPath: path.join(jobDir, 'SKILL.md'),
      status: 'queued',
      message: activeJob
        ? `Queued behind active capture job (${activeJob.host}: ${activeJob.status.replace(/_/g, ' ')})...`
        : 'Starting job...',
      assetCount: 0,
      totalBytes: 0,
      zipSize: 0,
      diskBytes: 0,
      detectedTech: [],
      capturedRoutes: [],
      designTokens: { colors: [], fonts: [], borderRadii: [], cssVars: [] },
      error: null,
      logs: [],
      subscribers: new Set(),
      abortController: new AbortController(),
      manualTriggerResolver: null,
      manualTriggerRejecter: null,
      createdAt: Date.now(),
      options: {
        headful: Boolean(options.headful),
        waitForManualStart: Boolean(options.headful && options.waitForManualStart),
        scrollStepDelayMs: Number(options.scrollStepDelayMs) || 450,
        snapshotDomFallback: Boolean(options.snapshotDomFallback),
        crawlMode: options.crawlMode === 'full' || Number(options.maxPages) > 1 ? 'full' : 'single',
        maxPages:
          options.crawlMode === 'full' || Number(options.maxPages) > 1
            ? Math.max(2, Math.min(500, Number(options.maxPages) || 100))
            : 1
      }
    };

    jobs.set(id, job);
    queue.push(id);
    setImmediate(processNext);
    return snapshot(job);
  }

  async function focusJobBrowser(jobId) {
    const job = jobs.get(jobId);
    if (!job || typeof job.focusBrowserFn !== 'function') {
      return false;
    }
    await job.focusBrowserFn().catch(() => {});
    return true;
  }

  function cancelJob(jobId, reason = 'Job cancelled by user.') {
    const job = jobs.get(jobId);
    if (!job) {
      return { ok: false, statusCode: 404, error: 'Job not found.' };
    }
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return { ok: false, statusCode: 409, error: `Job is already ${job.status}.` };
    }

    const qIdx = queue.indexOf(jobId);
    if (qIdx !== -1) {
      queue.splice(qIdx, 1);
    }

    job.error = reason;
    appendLog(job, reason);
    setStatus(job, 'cancelled', reason);

    if (job.manualTriggerRejecter) {
      const reject = job.manualTriggerRejecter;
      job.manualTriggerResolver = null;
      job.manualTriggerRejecter = null;
      const err = new Error(reason);
      err.name = 'AbortError';
      reject(err);
    }

    job.abortController.abort(new Error(reason));
    return { ok: true, job: snapshot(job) };
  }

  function getQueueStatus() {
    const activeJob = activeJobId ? jobs.get(activeJobId) : null;
    return {
      activeJobId,
      activeJob: activeJob ? snapshot(activeJob) : null,
      queuedJobIds: [...queue],
      queuedCount: queue.length
    };
  }

  function triggerManualStart(jobId) {
    const job = jobs.get(jobId);
    if (!job || !job.manualTriggerResolver) {
      return false;
    }
    const resolve = job.manualTriggerResolver;
    job.manualTriggerResolver = null;
    job.manualTriggerRejecter = null;
    resolve();
    return true;
  }

  function subscribe(jobId, res) {
    const job = jobs.get(jobId);
    if (!job) return false;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    job.subscribers.add(res);
    res.write(`event: status\ndata: ${JSON.stringify(snapshot(job))}\n\n`);
    for (const line of job.logs) {
      res.write(`event: log\ndata: ${JSON.stringify({ line })}\n\n`);
    }

    res.on('close', () => {
      job.subscribers.delete(res);
    });
    return true;
  }

  async function getHistory() {
    const savedDirs = new Set();
    let changedDiskSizes = false;

    const rawRecords = Array.from(historyRecords.values()).sort(
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );

    const clones = await Promise.all(
      rawRecords.map(async (rec) => {
        const liveJob = jobs.get(rec.id);
        const dirPath = rec.outputDir || path.join(clonesRoot, rec.id);
        if (dirPath) savedDirs.add(path.resolve(dirPath).toLowerCase());

        const actualDiskBytes = await getDirectoryBytes(dirPath);
        if (actualDiskBytes !== rec.diskBytes) {
          rec.diskBytes = actualDiskBytes;
          if (liveJob) liveJob.diskBytes = actualDiskBytes;
          changedDiskSizes = true;
        }

        return {
          ...rec,
          logs: Array.isArray(rec.logs) ? rec.logs : (liveJob?.logs || []),
          diskBytes: actualDiskBytes,
          hasSkill: Boolean(rec.skillPath && fs.existsSync(rec.skillPath)),
          hasZip: Boolean(rec.zipPath && fs.existsSync(rec.zipPath)),
          hasStatic: Boolean((rec.siteDir || liveJob?.siteDir) && fs.existsSync(rec.siteDir || liveJob?.siteDir)),
          hasNext: Boolean((rec.nextDir || liveJob?.nextDir) && fs.existsSync(rec.nextDir || liveJob?.nextDir))
        };
      })
    );

    if (changedDiskSizes) {
      await saveHistory();
    }

    const savedBytes = clones.reduce((sum, item) => sum + Number(item.diskBytes || 0), 0);

    // Measure unreferenced / temp job folders on disk (temp/jobs + orphaned dirs in clonesRoot)
    let tempBytes = 0;
    const scanDirs = clonesRoot === tempRoot ? [tempRoot] : [tempRoot, clonesRoot];
    for (const root of scanDirs) {
      if (!root || !fs.existsSync(root)) continue;
      try {
        const entries = await fsp.readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(root, entry.name);
          const resolved = path.resolve(full).toLowerCase();
          if (savedDirs.has(resolved)) continue;
          if (entry.isDirectory()) {
            tempBytes += await getDirectoryBytes(full);
          } else if (entry.isFile()) {
            const st = await fsp.stat(full).catch(() => null);
            if (st) tempBytes += st.size;
          }
        }
      } catch {}
    }

    const cfg = configStore?.readConfigSync?.() || {};
    const quotaBytes = cfg.storageQuotaBytes !== undefined ? Number(cfg.storageQuotaBytes) : 10 * 1024 * 1024 * 1024;
    const quotaLabel = cfg.storageQuotaLabel || '10 GB';

    return {
      clones,
      savedBytes,
      tempBytes,
      totalDiskBytes: savedBytes + tempBytes,
      count: clones.length,
      quotaBytes,
      quotaLabel,
      autoCleanupEnabled: Boolean(cfg.autoCleanupEnabled),
      autoCleanupThresholdPct: Number(cfg.autoCleanupThresholdPct) || 90
    };
  }

  async function getStorageOverview() {
    const base = await getHistory();
    let totalStatic = 0;
    let totalNext = 0;
    let totalAssets = 0;
    let totalSkill = 0;

    const clonesWithBreakdown = await Promise.all(
      base.clones.map(async (item) => {
        if (item.breakdown && typeof item.breakdown === 'object') {
          totalStatic += Number(item.breakdown.staticBytes || 0);
          totalNext += Number(item.breakdown.nextBytes || 0);
          totalAssets += Number(item.breakdown.assetsBytes || 0);
          totalSkill += Number(item.breakdown.skillBytes || 0);
          return item;
        }
        const siteDir = item.siteDir || (item.outputDir ? path.join(item.outputDir, '1-exact-static') : '');
        const nextDir = item.nextDir || (item.outputDir ? path.join(item.outputDir, '2-nextjs-app') : '');
        const skillPath = item.skillPath || (item.outputDir ? path.join(item.outputDir, 'SKILL.md') : '');

        const [rawSite, rawAssets, rawNext] = await Promise.all([
          siteDir && fs.existsSync(siteDir) ? getDirectoryBytes(siteDir) : 0,
          siteDir && fs.existsSync(path.join(siteDir, '_assets')) ? getDirectoryBytes(path.join(siteDir, '_assets')) : 0,
          nextDir && fs.existsSync(nextDir) ? getDirectoryBytes(nextDir) : 0
        ]);
        const skillBytes = skillPath && fs.existsSync(skillPath)
          ? (await fsp.stat(skillPath).catch(() => ({ size: 0 }))).size
          : 0;
        const staticBytes = Math.max(0, rawSite - rawAssets);

        totalStatic += staticBytes;
        totalAssets += rawAssets;
        totalNext += rawNext;
        totalSkill += skillBytes;

        return {
          ...item,
          breakdown: { staticBytes, assetsBytes: rawAssets, nextBytes: rawNext, skillBytes }
        };
      })
    );

    const quotaBytes = Number(base.quotaBytes || 0);
    const percentUsed =
      quotaBytes > 0 ? Math.min(100, Math.round((base.totalDiskBytes / quotaBytes) * 1000) / 10) : 0;

    return {
      ...base,
      clones: clonesWithBreakdown,
      percentUsed,
      breakdown: {
        staticBytes: totalStatic,
        nextBytes: totalNext,
        assetsBytes: totalAssets,
        skillBytes: totalSkill
      }
    };
  }

  async function getAnalyticsOverview() {
    const analytics = configStore?.readAnalyticsSync?.() || {
      totalSitesCloned: 0,
      totalSkillsGenerated: 0,
      totalRawHtmlBytes: 0,
      totalSkillBytes: 0,
      totalDurationMs: 0,
      captureSamples: [],
      formatBreakdown: { staticBytes: 0, nextBytes: 0, skillBytes: 0, assetsBytes: 0 }
    };
    const storage = await getStorageOverview();

    const historyCount = storage.count;
    const totalSitesCloned = Math.max(Number(analytics.totalSitesCloned || 0), historyCount);
    const skillsFromHistory = storage.clones.filter((c) => c.hasSkill).length;
    const totalSkillsGenerated = Math.max(Number(analytics.totalSkillsGenerated || 0), skillsFromHistory);

    const breakdownStatic = Math.max(Number(analytics.formatBreakdown?.staticBytes || 0), storage.breakdown.staticBytes);
    const breakdownNext = Math.max(Number(analytics.formatBreakdown?.nextBytes || 0), storage.breakdown.nextBytes);
    const breakdownSkill = Math.max(Number(analytics.formatBreakdown?.skillBytes || 0), storage.breakdown.skillBytes);
    const breakdownAssets = Math.max(Number(analytics.formatBreakdown?.assetsBytes || 0), storage.breakdown.assetsBytes);

    const rawBytesEst = Math.max(
      Number(analytics.totalRawHtmlBytes || 0),
      storage.clones.reduce((s, c) => s + Math.max(120_000, Number(c.totalBytes || 0) * 0.25), 0)
    );
    const skillBytesTotal = Math.max(Number(analytics.totalSkillBytes || 0), storage.breakdown.skillBytes);
    const estimatedTokensSaved = Math.max(0, Math.round((rawBytesEst - skillBytesTotal) / 4));

    const avgCaptureMs =
      analytics.totalDurationMs > 0 && analytics.totalSitesCloned > 0
        ? Math.round(analytics.totalDurationMs / analytics.totalSitesCloned)
        : historyCount > 0
          ? 14200
          : 0;

    let samples = Array.isArray(analytics.captureSamples) ? analytics.captureSamples : [];
    if (samples.length === 0 && storage.clones.length > 0) {
      samples = storage.clones
        .slice(0, 12)
        .reverse()
        .map((c) => ({
          domain: c.domain || 'site',
          durationMs: Number(c.durationMs || 14000),
          skillBytes: Number(c.breakdown?.skillBytes || 12000),
          tokensSaved: Math.max(4000, Math.round(Number(c.totalBytes || 80000) / 16)),
          createdAt: c.createdAt || Date.now()
        }));
    }

    return {
      totalSitesCloned,
      totalSkillsGenerated,
      estimatedTokensSaved,
      avgCaptureMs,
      formatBreakdown: {
        staticBytes: breakdownStatic,
        nextBytes: breakdownNext,
        skillBytes: breakdownSkill,
        assetsBytes: breakdownAssets
      },
      captureSamples: samples
    };
  }

  async function regenerateSkillForJob(jobId) {
    const job = jobs.get(jobId);
    const rec = historyRecords.get(jobId);
    if (!job && !rec) {
      return { ok: false, statusCode: 404, error: 'Clone not found.' };
    }
    const baseDir = job?.outputDir || rec?.outputDir || job?.jobDir;
    const siteDir = job?.siteDir || rec?.siteDir || path.join(baseDir, '1-exact-static');
    const targetUrl = job?.targetUrl || rec?.url;
    if (!siteDir || !fs.existsSync(path.join(siteDir, 'index.html'))) {
      return { ok: false, statusCode: 400, error: 'Captured static HTML missing on disk.' };
    }

    const hydratedPath = path.resolve(path.dirname(siteDir), '.preview-static', 'index.html');
    const hydratedHtml = fs.existsSync(hydratedPath)
      ? await fsp.readFile(hydratedPath, 'utf8').catch(() => '')
      : await fsp.readFile(path.join(siteDir, 'index.html'), 'utf8').catch(() => '');

    // Reconstruct manifest Map from _clone/origin-map.json or _clone/manifest.json
    const manifestMap = new Map();
    const originMapPath = path.join(siteDir, '_clone', 'origin-map.json');
    const manifestJsonPath = path.join(siteDir, '_clone', 'manifest.json');
    if (fs.existsSync(originMapPath)) {
      try {
        const originObj = JSON.parse(await fsp.readFile(originMapPath, 'utf8'));
        for (const [localPath, origUrl] of Object.entries(originObj.localPathToUrl || {})) {
          const abs = path.join(siteDir, localPath);
          const bytes = fs.existsSync(abs) ? (await fsp.stat(abs).catch(() => ({ size: 0 }))).size : 0;
          manifestMap.set(origUrl, { url: origUrl, localPath, contentType: '', resourceType: 'other', bytes });
        }
      } catch {}
    }
    if (manifestMap.size === 0 && fs.existsSync(manifestJsonPath)) {
      try {
        const rawMap = JSON.parse(await fsp.readFile(manifestJsonPath, 'utf8'));
        for (const [key, localPath] of Object.entries(rawMap)) {
          if (/^https?:\/\//i.test(key) && typeof localPath === 'string' && !manifestMap.has(key)) {
            const abs = path.join(siteDir, localPath);
            const bytes = fs.existsSync(abs) ? (await fsp.stat(abs).catch(() => ({ size: 0 }))).size : 0;
            manifestMap.set(key, { url: key, localPath, contentType: '', resourceType: 'other', bytes });
          }
        }
      } catch {}
    }

    const exportResult = await generateFrameworkExports({
      jobDir: baseDir,
      siteDir,
      targetUrl,
      hydratedHtml,
      manifest: manifestMap
    });

    if (job) {
      job.skillPath = exportResult.skillPath;
      job.nextDir = exportResult.nextDir;
    }
    if (rec) {
      rec.skillPath = exportResult.skillPath;
      rec.nextDir = exportResult.nextDir;
      rec.skillUpdatedAt = Date.now();
    }
    await saveHistory();

    return {
      ok: true,
      skillPath: exportResult.skillPath,
      skillMarkdown: exportResult.skillMarkdown
    };
  }

  function shutdownAll() {
    for (const [id, j] of jobs.entries()) {
      if (!['completed', 'failed', 'cancelled'].includes(j.status)) {
        cancelJob(id, 'CopyIt closing for update.');
      }
    }
  }

  async function purgeTemp() {
    const keepIds = new Set(historyRecords.keys());
    if (activeJobId) keepIds.add(activeJobId);
    for (const qId of queue) keepIds.add(qId);

    const keepDirs = new Set();
    for (const id of keepIds) {
      const rec = historyRecords.get(id);
      const job = jobs.get(id);
      const d = rec?.outputDir || job?.jobDir;
      if (d) keepDirs.add(path.resolve(d).toLowerCase());
    }

    let removedCount = 0;
    let freedBytes = 0;
    const scanDirs = clonesRoot === tempRoot ? [tempRoot] : [tempRoot, clonesRoot];

    for (const root of scanDirs) {
      if (!root || !fs.existsSync(root)) continue;
      try {
        const entries = await fsp.readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(root, entry.name);
          const resolved = path.resolve(full).toLowerCase();
          if (keepIds.has(entry.name) || keepDirs.has(resolved)) continue;

          const size = entry.isDirectory()
            ? await getDirectoryBytes(full)
            : (await fsp.stat(full).catch(() => null))?.size || 0;
          await fsp.rm(full, { recursive: true, force: true }).catch(() => {});
          freedBytes += size;
          removedCount++;
        }
      } catch {}
    }

    for (const [id, job] of jobs.entries()) {
      if (!keepIds.has(id) && job.subscribers.size === 0) {
        jobs.delete(id);
      }
    }

    return { ok: true, removedCount, freedBytes };
  }

  async function listNextComponents(jobId) {
    const job = jobs.get(jobId);
    const rec = historyRecords.get(jobId);
    const baseDir = job?.outputDir || rec?.outputDir;
    const nextDir = [job?.nextDir, rec?.nextDir, baseDir ? path.join(baseDir, '2-nextjs-app') : null, baseDir ? path.join(baseDir, 'nextjs') : null]
      .filter(Boolean)
      .find((d) => fs.existsSync(d));

    if (!nextDir) return [];
    const compDir = path.join(nextDir, 'components');
    if (!fs.existsSync(compDir)) return [];

    try {
      const files = (await fsp.readdir(compDir)).filter((f) => f.endsWith('.tsx') || f.endsWith('.jsx'));
      const list = await Promise.all(
        files.map(async (file) => {
          const full = path.join(compDir, file);
          const raw = await fsp.readFile(full, 'utf8').catch(() => '');
          return {
            name: file,
            bytes: Buffer.byteLength(raw, 'utf8'),
            lines: raw ? raw.split('\n').length : 0
          };
        })
      );
      return list;
    } catch {
      return [];
    }
  }

  async function readSkillMarkdown(jobId) {
    const job = jobs.get(jobId);
    const rec = historyRecords.get(jobId);
    const candidates = [
      job?.skillPath,
      rec?.skillPath,
      job?.nextDir ? path.join(job.nextDir, 'SKILL.md') : null,
      rec?.nextDir ? path.join(rec.nextDir, 'SKILL.md') : null
    ].filter(Boolean);

    for (const p of candidates) {
      if (fs.existsSync(p)) {
        try {
          return await fsp.readFile(p, 'utf8');
        } catch {}
      }
    }
    return null;
  }

  async function saveSkillMarkdown(jobId, content) {
    const job = jobs.get(jobId);
    const rec = historyRecords.get(jobId);
    if (!job && !rec) {
      return { ok: false, statusCode: 404, error: 'Clone not found.' };
    }

    const baseDir = job?.outputDir || rec?.outputDir || job?.jobDir;
    const siteDir = job?.siteDir || rec?.siteDir || (baseDir ? path.join(baseDir, '1-exact-static') : null);
    const nextDir = job?.nextDir || rec?.nextDir || (baseDir ? path.join(baseDir, '2-nextjs-app') : null);
    const skillPath = job?.skillPath || rec?.skillPath || (baseDir ? path.join(baseDir, 'SKILL.md') : null);
    const zipPath = job?.zipPath || rec?.zipPath || (baseDir ? path.join(baseDir, 'clone.zip') : null);
    const instructionsPath = baseDir ? path.join(baseDir, 'AGENT_INSTRUCTIONS.md') : null;

    if (!skillPath) {
      return { ok: false, statusCode: 400, error: 'Skill file path is not available for this clone.' };
    }

    await fsp.mkdir(path.dirname(skillPath), { recursive: true });
    await fsp.writeFile(skillPath, content, 'utf8');

    if (nextDir && fs.existsSync(nextDir)) {
      await fsp.writeFile(path.join(nextDir, 'SKILL.md'), content, 'utf8');
    }

    if (job) job.skillPath = skillPath;
    if (rec) rec.skillPath = skillPath;

    let zipBytes = job?.zipSize || rec?.zipBytes || 0;
    if (siteDir && fs.existsSync(siteDir) && zipPath) {
      try {
        const rebuilt = await buildZipArchive({
          siteDir,
          nextDir: nextDir && fs.existsSync(nextDir) ? nextDir : null,
          instructionsPath: instructionsPath && fs.existsSync(instructionsPath) ? instructionsPath : null,
          skillPath,
          zipPath
        });
        zipBytes = rebuilt.zipSize;
      } catch {
        // Keep existing zip if rebuild fails
      }
    }

    const diskBytes = baseDir ? await getDirectoryBytes(baseDir) : (job?.diskBytes || rec?.diskBytes || 0);
    if (job) {
      job.zipSize = zipBytes;
      job.diskBytes = diskBytes;
    }
    if (rec) {
      rec.zipBytes = zipBytes;
      rec.diskBytes = diskBytes;
      rec.skillUpdatedAt = Date.now();
    }
    await saveHistory();

    return {
      ok: true,
      skillPath,
      zipBytes,
      diskBytes,
      savedAt: Date.now()
    };
  }

  async function deleteJob(jobId) {
    const job = jobs.get(jobId);
    const rec = historyRecords.get(jobId);
    if (!job && !rec) {
      return { ok: false, statusCode: 404, error: 'Clone not found.' };
    }

    if (job && !['completed', 'failed', 'cancelled'].includes(job.status)) {
      cancelJob(jobId, 'Deleted by user.');
      await new Promise((r) => setTimeout(r, 120));
    }

    const dirToDelete = job?.jobDir || rec?.outputDir || path.join(tempRoot, jobId);
    jobs.delete(jobId);
    historyRecords.delete(jobId);
    await saveHistory();
    if (dirToDelete) {
      await fsp.rm(dirToDelete, { recursive: true, force: true }).catch(() => {});
    }
    return { ok: true };
  }

  // Only clean up abandoned failed/cancelled jobs; never auto-delete saved completed clones
  setInterval(async () => {
    const now = Date.now();
    for (const [id, job] of jobs.entries()) {
      if (
        id !== activeJobId &&
        job.status !== 'completed' &&
        !historyRecords.has(id) &&
        now - job.createdAt > TRANSIENT_FAILURE_TTL_MS &&
        job.subscribers.size === 0
      ) {
        jobs.delete(id);
        await fsp.rm(job.jobDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }, 30 * 60 * 1000).unref();

  return {
    createJob,
    cancelJob,
    deleteJob,
    purgeTemp,
    getHistory,
    getStorageOverview,
    getAnalyticsOverview,
    regenerateSkillForJob,
    shutdownAll,
    getQueueStatus,
    listNextComponents,
    getJobSnapshot: (id) => (jobs.get(id) ? snapshot(jobs.get(id)) : null),
    readSkillMarkdown,
    saveSkillMarkdown,
    getJob: (id) => jobs.get(id),
    triggerManualStart,
    focusJobBrowser,
    subscribe
  };
}
