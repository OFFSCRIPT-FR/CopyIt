import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const STORAGE_QUOTA_PRESETS = {
  '1 GB': 1 * 1024 * 1024 * 1024,
  '5 GB': 5 * 1024 * 1024 * 1024,
  '10 GB': 10 * 1024 * 1024 * 1024,
  '25 GB': 25 * 1024 * 1024 * 1024,
  '50 GB': 50 * 1024 * 1024 * 1024,
  'Unlimited': 0
};

export const DEFAULT_CONFIG = {
  onboardingCompleted: false,
  onboardingSchemaVersion: 2,
  onboardingVersion: 2,
  defaultWorkspaceDir: '',
  storageQuotaBytes: STORAGE_QUOTA_PRESETS['10 GB'],
  storageQuotaLabel: '10 GB',
  autoCleanupEnabled: false,
  autoCleanupThresholdPct: 90,
  outputs: {
    defaultPreset: 'auto',
    autoOpenFolder: false,
    optimizeAssets: true,
    exportStatic: true,
    exportNextjs: true,
    exportSkillMd: true
  },
  captureEngine: {
    preferredBrowserName: '',
    preferredBrowserChannel: '',
    preferredBrowserPath: '',
    viewportWidth: 1440,
    viewportHeight: 900,
    headfulDebug: false,
    shadowDomDeepCapture: true,
    networkIdleTimeoutMs: 1400
  },
  updates: {
    autoCheckOnLaunch: true,
    releaseChannel: 'stable'
  },
  mcp: {
    enabledTools: {
      clone_site: true,
      get_site_skill: true,
      inspect_dom_structure: true,
      list_saved_clones: true
    }
  }
};

export const DEFAULT_ANALYTICS = {
  totalSitesCloned: 0,
  totalSkillsGenerated: 0,
  totalRawHtmlBytes: 0,
  totalSkillBytes: 0,
  totalDurationMs: 0,
  captureSamples: [],
  formatBreakdown: {
    staticBytes: 0,
    nextBytes: 0,
    skillBytes: 0,
    assetsBytes: 0
  }
};

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
  const result = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      result[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      result[k] = v;
    }
  }
  return result;
}

export function normalizeQuota(inputLabel, inputBytes) {
  if (inputLabel && Object.prototype.hasOwnProperty.call(STORAGE_QUOTA_PRESETS, inputLabel)) {
    return {
      storageQuotaLabel: inputLabel,
      storageQuotaBytes: STORAGE_QUOTA_PRESETS[inputLabel]
    };
  }
  const num = Number(inputBytes);
  if (Number.isFinite(num) && num === 0) {
    return { storageQuotaLabel: 'Unlimited', storageQuotaBytes: 0 };
  }
  if (Number.isFinite(num) && num > 0) {
    const matched = Object.entries(STORAGE_QUOTA_PRESETS).find(([, b]) => b === num);
    return {
      storageQuotaLabel: matched ? matched[0] : `${Math.round(num / (1024 * 1024 * 1024))} GB`,
      storageQuotaBytes: num
    };
  }
  return {
    storageQuotaLabel: '10 GB',
    storageQuotaBytes: STORAGE_QUOTA_PRESETS['10 GB']
  };
}

export function resolveUserDataDir(fallbackDataDir) {
  if (process.env.COPYIT_USER_DATA_DIR) {
    return path.resolve(process.env.COPYIT_USER_DATA_DIR);
  }
  if (fallbackDataDir) {
    return path.resolve(fallbackDataDir);
  }
  return path.resolve(process.cwd(), 'data');
}

export function createConfigStore({ userDataDir, defaultWorkspaceDir = '' }) {
  const rootDir = path.resolve(userDataDir);
  const configPath = path.join(rootDir, 'config.json');
  const analyticsPath = path.join(rootDir, 'analytics.json');

  function readConfigSync() {
    const base = {
      ...DEFAULT_CONFIG,
      defaultWorkspaceDir: defaultWorkspaceDir || rootDir
    };
    if (!fs.existsSync(configPath)) return base;
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const merged = deepMerge(base, parsed);
      const q = normalizeQuota(merged.storageQuotaLabel, merged.storageQuotaBytes);
      merged.storageQuotaLabel = q.storageQuotaLabel;
      merged.storageQuotaBytes = q.storageQuotaBytes;
      if (!merged.defaultWorkspaceDir) {
        merged.defaultWorkspaceDir = defaultWorkspaceDir || rootDir;
      }
      return merged;
    } catch {
      return base;
    }
  }

  async function saveConfig(nextPartial) {
    return saveConfigSync(nextPartial);
  }

  function saveConfigSync(nextPartial) {
    const current = readConfigSync();
    const merged = deepMerge(current, nextPartial || {});
    if (nextPartial && (nextPartial.storageQuotaLabel !== undefined || nextPartial.storageQuotaBytes !== undefined)) {
      const q = normalizeQuota(nextPartial.storageQuotaLabel, nextPartial.storageQuotaBytes);
      merged.storageQuotaLabel = q.storageQuotaLabel;
      merged.storageQuotaBytes = q.storageQuotaBytes;
    }
    fs.mkdirSync(rootDir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  }

  function readAnalyticsSync() {
    if (!fs.existsSync(analyticsPath)) {
      return { ...DEFAULT_ANALYTICS, captureSamples: [], formatBreakdown: { ...DEFAULT_ANALYTICS.formatBreakdown } };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(analyticsPath, 'utf8'));
      return deepMerge(DEFAULT_ANALYTICS, parsed);
    } catch {
      return { ...DEFAULT_ANALYTICS, captureSamples: [], formatBreakdown: { ...DEFAULT_ANALYTICS.formatBreakdown } };
    }
  }

  async function recordCaptureAnalytics({
    domain = 'site',
    durationMs = 0,
    rawHtmlBytes = 0,
    skillBytes = 0,
    staticBytes = 0,
    nextBytes = 0,
    assetsBytes = 0
  }) {
    const current = readAnalyticsSync();
    current.totalSitesCloned = Number(current.totalSitesCloned || 0) + 1;
    if (skillBytes > 0) {
      current.totalSkillsGenerated = Number(current.totalSkillsGenerated || 0) + 1;
    }
    current.totalRawHtmlBytes = Number(current.totalRawHtmlBytes || 0) + Math.max(0, Number(rawHtmlBytes) || 0);
    current.totalSkillBytes = Number(current.totalSkillBytes || 0) + Math.max(0, Number(skillBytes) || 0);
    current.totalDurationMs = Number(current.totalDurationMs || 0) + Math.max(0, Number(durationMs) || 0);

    const fb = current.formatBreakdown || { staticBytes: 0, nextBytes: 0, skillBytes: 0, assetsBytes: 0 };
    fb.staticBytes = Number(fb.staticBytes || 0) + Math.max(0, Number(staticBytes) || 0);
    fb.nextBytes = Number(fb.nextBytes || 0) + Math.max(0, Number(nextBytes) || 0);
    fb.skillBytes = Number(fb.skillBytes || 0) + Math.max(0, Number(skillBytes) || 0);
    fb.assetsBytes = Number(fb.assetsBytes || 0) + Math.max(0, Number(assetsBytes) || 0);
    current.formatBreakdown = fb;

    const estTokensSaved = Math.max(0, Math.round((Math.max(rawHtmlBytes, staticBytes * 0.35) - skillBytes) / 4));
    const samples = Array.isArray(current.captureSamples) ? current.captureSamples : [];
    samples.push({
      domain,
      durationMs: Math.round(Number(durationMs) || 0),
      skillBytes: Math.round(Number(skillBytes) || 0),
      tokensSaved: estTokensSaved,
      createdAt: Date.now()
    });
    current.captureSamples = samples.slice(-14);

    await fsp.mkdir(rootDir, { recursive: true });
    await fsp.writeFile(analyticsPath, JSON.stringify(current, null, 2), 'utf8');
    return current;
  }

  return {
    rootDir,
    configPath,
    analyticsPath,
    readConfigSync,
    saveConfig,
    saveConfigSync,
    readAnalyticsSync,
    recordCaptureAnalytics
  };
}
