#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { captureWebsite } from './src/crawler/index.js';
import { generateFrameworkExports } from './src/packager/frameworkExporter.js';
import { writeOfflineLaunchers } from './src/packager/launcherTemplates.js';
import { buildZipArchive } from './src/packager/zipBuilder.js';
import { rewriteCapturedSite } from './src/rewriter/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = __dirname;

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return pkg.version || '1.2.0';
  } catch {
    return '1.2.0';
  }
}

function resolveDataDir() {
  if (process.env.COPYIT_DATA_DIR) {
    return path.resolve(process.env.COPYIT_DATA_DIR);
  }
  const runningFromResources =
    path.basename(ROOT_DIR).toLowerCase() === 'resources' ||
    ROOT_DIR.toLowerCase().includes(`${path.sep}program files`);
  if (!runningFromResources) {
    return path.join(ROOT_DIR, 'data');
  }
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'CopyIt');
  }
  return path.join(os.homedir(), '.copyit');
}

const DATA_DIR = resolveDataDir();
const USER_DATA_DIR = process.env.COPYIT_USER_DATA_DIR
  ? path.resolve(process.env.COPYIT_USER_DATA_DIR)
  : process.platform === 'win32' && process.env.APPDATA && fs.existsSync(path.join(process.env.APPDATA, 'CopyIt', 'config.json'))
    ? path.join(process.env.APPDATA, 'CopyIt')
    : DATA_DIR;
const CLONES_DIR = path.join(DATA_DIR, 'clones');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

function isMcpToolEnabled(toolName) {
  try {
    const cfgPath = path.join(USER_DATA_DIR, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const map = cfg?.mcp?.enabledTools;
      if (map && Object.prototype.hasOwnProperty.call(map, toolName)) {
        return Boolean(map[toolName]);
      }
    }
  } catch {}
  return true;
}

function normalizeTargetUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('URL cannot be empty.');
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProto);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS URLs are supported.');
  }
  return parsed.toString();
}

function normalizeUrlMatchKey(rawUrl) {
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    const cleanPath = (u.pathname || '/').replace(/\/+$/, '') || '/';
    return `${u.hostname.replace(/^www\./i, '').toLowerCase()}${cleanPath}`;
  } catch {
    return String(rawUrl || '').trim().toLowerCase();
  }
}

function inferPresetFromRecord(item) {
  if (item?.preset) return item.preset;
  const opts = item?.options || {};
  if (opts.scrollStepDelayMs >= 750) return 'webgl';
  if (opts.snapshotDomFallback) return 'nextjs';
  return 'static';
}

function resolveRecordPaths(item) {
  const outputDir = item.outputDir || path.join(CLONES_DIR, item.id);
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
  return { outputDir, siteDir, nextDir, skillPath };
}

async function readHistoryRecords() {
  if (!fs.existsSync(HISTORY_FILE)) return [];
  try {
    const raw = JSON.parse(await fsp.readFile(HISTORY_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : Array.isArray(raw?.clones) ? raw.clones : [];
  } catch {
    return [];
  }
}

async function upsertHistoryRecord(record) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const existing = await readHistoryRecords();
  const filtered = existing.filter((item) => item && item.id !== record.id);
  const next = [record, ...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  await fsp.writeFile(HISTORY_FILE, JSON.stringify(next, null, 2), 'utf8');
}

function presetToCaptureOptions(preset, fullSite) {
  const normalizedPreset = preset || 'nextjs';
  const base = {
    headful: false,
    waitForManualStart: false,
    scrollStepDelayMs: normalizedPreset === 'webgl' ? 850 : 450,
    snapshotDomFallback: normalizedPreset === 'nextjs',
    crawlMode: fullSite ? 'full' : 'single',
    maxPages: fullSite ? 100 : 1
  };
  return { preset: normalizedPreset, captureOptions: base };
}

async function executeLocalCapture({ url, preset = 'nextjs', fullSite = false }) {
  const targetUrl = normalizeTargetUrl(url);
  const parsed = new URL(targetUrl);
  const { preset: resolvedPreset, captureOptions } = presetToCaptureOptions(preset, Boolean(fullSite));

  const id = crypto.randomBytes(6).toString('hex');
  const jobDir = path.join(CLONES_DIR, id);
  const siteDir = path.join(jobDir, '1-exact-static');
  const zipPath = path.join(jobDir, 'clone.zip');
  await fsp.mkdir(siteDir, { recursive: true });

  const log = (msg) => {
    console.error(`[copyit-mcp:${id}] ${msg}`);
  };

  log(`Starting ${resolvedPreset} capture for ${targetUrl} (fullSite=${Boolean(fullSite)})`);

  const captureResult = await captureWebsite({
    targetUrl,
    siteDir,
    options: captureOptions,
    onStatus: (_st, msg) => {
      if (msg) log(msg);
    },
    onLog: log
  });

  await rewriteCapturedSite({
    siteDir,
    htmlContent: captureResult.htmlContent,
    baseUrl: captureResult.baseUrl,
    pages: captureResult.pages,
    manifest: captureResult.manifest,
    onStatus: (_st, msg) => {
      if (msg) log(msg);
    },
    onLog: log
  });

  await writeOfflineLaunchers({
    siteDir,
    originalUrl: captureResult.baseUrl
  });

  const exportResult = await generateFrameworkExports({
    jobDir,
    siteDir,
    targetUrl: captureResult.baseUrl,
    hydratedHtml: captureResult.hydratedHtml,
    pages: captureResult.pages,
    manifest: captureResult.manifest,
    computedDesignSystem: captureResult.computedDesignSystem || null,
    onStatus: (_st, msg) => {
      if (msg) log(msg);
    },
    onLog: log
  });

  const { zipSize } = await buildZipArchive({
    siteDir,
    nextDir: exportResult.nextDir,
    instructionsPath: exportResult.instructionsPath,
    skillPath: exportResult.skillPath,
    zipPath,
    onStatus: (_st, msg) => {
      if (msg) log(msg);
    },
    onLog: log
  });

  const createdAt = Date.now();
  const assetCount = captureResult.stats?.assetCount || 0;
  const totalBytes = captureResult.stats?.totalBytes || 0;
  const domain = parsed.hostname.replace(/^www\./, '');

  const record = {
    id,
    url: targetUrl,
    title: exportResult.title || domain,
    domain,
    preset: resolvedPreset,
    options: captureOptions,
    createdAt,
    assetCount,
    totalBytes,
    zipBytes: zipSize,
    diskBytes: totalBytes + zipSize,
    detectedTech: exportResult.detectedTech || [],
    capturedRoutes: exportResult.capturedRoutes || [],
    designTokens: exportResult.designTokens || { colors: [], fonts: [], borderRadii: [], cssVars: [] },
    logs: [],
    outputDir: jobDir,
    siteDir,
    nextDir: exportResult.nextDir,
    zipPath,
    skillPath: exportResult.skillPath
  };

  await upsertHistoryRecord(record);

  return {
    id,
    url: targetUrl,
    preset: resolvedPreset,
    outputDir: jobDir,
    staticDir: siteDir,
    nextDir: exportResult.nextDir,
    skillPath: exportResult.skillPath,
    assetCount,
    totalBytes,
    capturedRoutes: exportResult.capturedRoutes || [],
    skillMarkdown: exportResult.skillMarkdown || ''
  };
}

const server = new McpServer({
  name: 'copyit',
  version: readPackageVersion()
});

server.registerTool(
  'clone_site',
  {
    description:
      'Captures a website locally using CopyIt (static exact mirror, Next.js App Router scaffold, or WebGL pacing), optionally crawling all reachable pages on the same domain, and generates SKILL.md.',
    inputSchema: {
      url: z.string().describe('Target website URL to clone (e.g. https://stripe.com).'),
      preset: z
        .enum(['static', 'nextjs', 'webgl'])
        .optional()
        .default('nextjs')
        .describe('Capture preset: static, nextjs (CSR SPA snapshot), or webgl (slower 850ms pacing).'),
      fullSite: z
        .boolean()
        .optional()
        .default(false)
        .describe('If true, crawls all reachable internal pages sharing the same hostname (up to 100 pages).')
    }
  },
  async ({ url, preset, fullSite }) => {
    if (!isMcpToolEnabled('clone_site')) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Tool "clone_site" is currently disabled in CopyIt Settings -> MCP Control Center.' }]
      };
    }
    try {
      const result = await executeLocalCapture({ url, preset, fullSite });
      const summary = {
        id: result.id,
        url: result.url,
        preset: result.preset,
        outputDir: result.outputDir,
        staticDir: result.staticDir,
        nextDir: result.nextDir,
        skillPath: result.skillPath,
        assetCount: result.assetCount,
        totalBytes: result.totalBytes,
        capturedRoutes: result.capturedRoutes.map((r) => r.routePath)
      };
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(summary, null, 2)
          }
        ]
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `clone_site failed: ${err?.message || String(err)}`
          }
        ]
      };
    }
  }
);

server.registerTool(
  'get_site_skill',
  {
    description:
      'Returns the full SKILL.md design, CSS, font, color palette, asset map, and motion blueprint for a website. Reads an already saved local clone if present, otherwise captures it first.',
    inputSchema: {
      url: z.string().describe('Target website URL whose SKILL.md architecture blueprint you want.')
    }
  },
  async ({ url }) => {
    if (!isMcpToolEnabled('get_site_skill')) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Tool "get_site_skill" is currently disabled in CopyIt Settings -> MCP Control Center.' }]
      };
    }
    try {
      const normalizedUrl = normalizeTargetUrl(url);
      const targetKey = normalizeUrlMatchKey(normalizedUrl);
      const history = await readHistoryRecords();

      for (const item of history) {
        if (!item?.url) continue;
        if (normalizeUrlMatchKey(item.url) !== targetKey) continue;
        const paths = resolveRecordPaths(item);
        if (paths.skillPath && fs.existsSync(paths.skillPath)) {
          const md = await fsp.readFile(paths.skillPath, 'utf8');
          if (md.trim().length > 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: `<!-- CopyIt Cached Skill | outputDir: ${paths.outputDir} | skillPath: ${paths.skillPath} | assets: ${item.assetCount || 0} -->\n\n${md}`
                }
              ]
            };
          }
        }
      }

      const fresh = await executeLocalCapture({ url: normalizedUrl, preset: 'nextjs', fullSite: false });
      const skillMd =
        fresh.skillMarkdown ||
        (fs.existsSync(fresh.skillPath) ? await fsp.readFile(fresh.skillPath, 'utf8') : '');

      return {
        content: [
          {
            type: 'text',
            text: `<!-- CopyIt Fresh Skill | outputDir: ${fresh.outputDir} | skillPath: ${fresh.skillPath} | assets: ${fresh.assetCount} -->\n\n${skillMd}`
          }
        ]
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `get_site_skill failed: ${err?.message || String(err)}`
          }
        ]
      };
    }
  }
);

server.registerTool(
  'list_saved_clones',
  {
    description: 'Lists all locally saved CopyIt clones with their source URLs, presets, asset counts, and local paths.',
    inputSchema: {}
  },
  async () => {
    if (!isMcpToolEnabled('list_saved_clones')) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Tool "list_saved_clones" is currently disabled in CopyIt Settings -> MCP Control Center.' }]
      };
    }
    try {
      const history = await readHistoryRecords();
      const clones = history.map((item) => {
        const paths = resolveRecordPaths(item);
        return {
          id: item.id,
          url: item.url,
          title: item.title || item.domain || item.id,
          preset: inferPresetFromRecord(item),
          assetCount: item.assetCount || 0,
          capturedRoutesCount: Array.isArray(item.capturedRoutes) ? item.capturedRoutes.length : 1,
          outputDir: paths.outputDir,
          staticDir: paths.siteDir,
          nextDir: paths.nextDir,
          skillPath: paths.skillPath,
          hasSkillFile: Boolean(paths.skillPath && fs.existsSync(paths.skillPath)),
          createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : null
        };
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ dataDir: DATA_DIR, count: clones.length, clones }, null, 2)
          }
        ]
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `list_saved_clones failed: ${err?.message || String(err)}`
          }
        ]
      };
    }
  }
);

server.registerTool(
  'inspect_dom_structure',
  {
    description:
      'Inspects extracted DOM structure, shadow roots, fonts, color tokens, and Next.js component breakdown for a captured clone ID or URL.',
    inputSchema: {
      urlOrId: z.string().describe('Clone job ID or target URL previously captured by CopyIt.')
    }
  },
  async ({ urlOrId }) => {
    if (!isMcpToolEnabled('inspect_dom_structure')) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Tool "inspect_dom_structure" is currently disabled in CopyIt Settings -> MCP Control Center.' }]
      };
    }
    try {
      const history = await readHistoryRecords();
      const targetKey = normalizeUrlMatchKey(urlOrId);
      const match = history.find(
        (h) => h && (h.id === urlOrId.trim() || (h.url && normalizeUrlMatchKey(h.url) === targetKey))
      );
      if (!match) {
        return {
          isError: true,
          content: [{ type: 'text', text: `No captured clone found matching "${urlOrId}".` }]
        };
      }
      const paths = resolveRecordPaths(match);
      const compDir = paths.nextDir ? path.join(paths.nextDir, 'components') : null;
      let components = [];
      if (compDir && fs.existsSync(compDir)) {
        components = (await fsp.readdir(compDir)).filter((f) => f.endsWith('.tsx') || f.endsWith('.jsx'));
      }
      let shadowRootTemplates = 0;
      let adoptedStyleTags = 0;
      const indexHtmlPath = paths.siteDir ? path.join(paths.siteDir, 'index.html') : null;
      if (indexHtmlPath && fs.existsSync(indexHtmlPath)) {
        const html = await fsp.readFile(indexHtmlPath, 'utf8').catch(() => '');
        shadowRootTemplates = (html.match(/shadowrootmode=["']open["']/gi) || []).length;
        adoptedStyleTags = (html.match(/data-copyit-adopted-styles=/gi) || []).length;
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                id: match.id,
                url: match.url,
                title: match.title,
                detectedTech: match.detectedTech || [],
                capturedRoutes: match.capturedRoutes || [],
                designTokens: match.designTokens || {},
                components,
                shadowRootTemplates,
                adoptedStyleTags
              },
              null,
              2
            )
          }
        ]
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: `inspect_dom_structure failed: ${err?.message || String(err)}` }]
      };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`CopyIt MCP server running on stdio (dataDir: ${DATA_DIR})`);
}

main().catch((err) => {
  console.error('CopyIt MCP fatal error:', err);
  process.exit(1);
});
