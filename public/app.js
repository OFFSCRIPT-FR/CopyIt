const PRESET_CONFIG = {
  'auto': {
    label: 'Auto-Detect',
    headful: false,
    manualTrigger: false,
    snapshotDom: false,
    scrollDelayMs: 450
  },
  'standard': {
    label: 'Static Site',
    headful: false,
    manualTrigger: false,
    snapshotDom: false,
    scrollDelayMs: 450
  },
  'nextjs-spa': {
    label: 'Next.js / SPA',
    headful: false,
    manualTrigger: false,
    snapshotDom: true,
    scrollDelayMs: 450
  },
  'webgl-3d': {
    label: '3D WebGL',
    headful: true,
    manualTrigger: true,
    snapshotDom: false,
    scrollDelayMs: 850
  },
  'auth-dashboard': {
    label: 'Dashboard',
    headful: true,
    manualTrigger: true,
    snapshotDom: true,
    scrollDelayMs: 450
  }
};

const VIEW_TITLES = {
  capture: 'New Capture',
  generating: 'Generating Clone',
  complete: 'Final Download & Inspector',
  studio: 'Skill Studio',
  settings: 'Settings, Analytics & MCP'
};

const STATUS_STAGE_MAP = {
  queued: { step: 1, pct: 6, state: 'running', badge: 'Queued' },
  launching_browser: { step: 1, pct: 14, state: 'running', badge: 'Connecting' },
  navigating: { step: 1, pct: 24, state: 'running', badge: 'Connecting' },
  awaiting_manual_start: { step: 2, pct: 32, state: 'paused', badge: 'Paused — Manual Trigger' },
  settling: { step: 2, pct: 40, state: 'running', badge: 'Intercepting Assets' },
  scrolling: { step: 2, pct: 54, state: 'running', badge: 'Scrolling & Sweeping' },
  hover_sweep: { step: 3, pct: 66, state: 'running', badge: 'Scrolling & Sweeping' },
  sweeping_dom: { step: 3, pct: 74, state: 'running', badge: 'Intercepting Assets' },
  crawling_routes: { step: 3, pct: 78, state: 'running', badge: 'Crawling Routes' },
  rewriting: { step: 3, pct: 82, state: 'running', badge: 'Mirroring Assets' },
  scaffolding_nextjs: { step: 4, pct: 90, state: 'running', badge: 'Building Archive' },
  zipping: { step: 4, pct: 96, state: 'running', badge: 'Building Archive' },
  completed: { step: 4, pct: 100, state: 'completed', badge: 'Completed' },
  failed: { step: 4, pct: 100, state: 'failed', badge: 'Failed' },
  cancelled: { step: 4, pct: 100, state: 'failed', badge: 'Cancelled' }
};

const state = {
  view: 'capture',
  preset: 'auto',
  crawlMode: 'single',
  maxPagesCap: 100,
  scrollDelayMs: 450,
  activeJobId: null,
  activeJob: null,
  runningJobId: null,
  blockingJobId: null,
  eventSource: null,
  elapsedTimer: null,
  startedAt: null,
  assetCount: 0,
  totalBytes: 0,
  skillMarkdown: '',
  skillMarkdownOriginal: '',
  skillDirty: false,
  skillSaving: false,
  allColors: [],
  curatedColors: [],
  showAllColors: false,
  studioMode: 'blueprint',
  studioFullscreen: false,
  theme: 'dark',
  logs: [],
  history: [],
  appConfig: null,
  systemInfo: null,
  mcpData: null,
  storageSummary: { totalBytes: 0, quotaBytes: 10 * 1024 * 1024 * 1024, quotaLabel: '10 GB' }
};

const el = {
  appShell: document.getElementById('app-shell'),
  stage: document.getElementById('main-stage'),
  breadcrumbLabel: document.getElementById('breadcrumb-label'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  btnCopyMcp: document.getElementById('btn-copy-mcp'),
  btnBrandHome: document.getElementById('btn-brand-home'),
  btnBackCapture: document.getElementById('btn-back-capture'),
  topbarViewSwitch: document.getElementById('topbar-view-switch'),
  btnNavInspector: document.getElementById('btn-nav-inspector'),
  btnNavStudio: document.getElementById('btn-nav-studio'),
  railCapture: document.getElementById('rail-capture'),
  railInspector: document.getElementById('rail-inspector'),
  railStudio: document.getElementById('rail-studio'),
  railSettings: document.getElementById('rail-settings'),
  btnOpenMcpDrawer: document.getElementById('btn-open-mcp-drawer'),

  // Sidebar
  btnSidebarNew: document.getElementById('btn-sidebar-new'),
  sidebarActiveJob: document.getElementById('sidebar-active-job'),
  sidebarActiveDomain: document.getElementById('sidebar-active-domain'),
  sidebarActiveStatus: document.getElementById('sidebar-active-status'),
  sidebarCount: document.getElementById('sidebar-count'),
  btnRefreshHistory: document.getElementById('btn-refresh-history'),
  librarySearch: document.getElementById('library-search'),
  sidebarList: document.getElementById('sidebar-list'),
  sidebarEmpty: document.getElementById('sidebar-empty'),
  sidebarEmptyText: document.getElementById('sidebar-empty-text'),
  sidebarFooter: document.getElementById('sidebar-footer'),
  btnSidebarDrawerToggle: document.getElementById('btn-sidebar-drawer-toggle'),
  sidebarSummaryLine: document.getElementById('sidebar-summary-line'),
  sidebarBrowserPills: document.getElementById('sidebar-browser-pills'),
  sidebarBrowserDot: document.getElementById('sidebar-browser-dot'),
  sidebarStorageLabel: document.getElementById('sidebar-storage-label'),
  sidebarStorageFill: document.getElementById('sidebar-storage-fill'),
  sidebarTempLabel: document.getElementById('sidebar-temp-label'),
  btnPurgeTemp: document.getElementById('btn-purge-temp'),

  // Capture Form
  captureForm: document.getElementById('capture-form'),
  urlInput: document.getElementById('url-input'),
  btnClearUrl: document.getElementById('btn-clear-url'),
  btnStartClone: document.getElementById('btn-start-clone'),
  presetSelect: document.getElementById('preset-select'),
  presetDropdown: document.getElementById('preset-dropdown'),
  btnPresetDropdown: document.getElementById('btn-preset-dropdown'),
  presetDropdownLabel: document.getElementById('preset-dropdown-label'),
  presetDropdownMenu: document.getElementById('preset-dropdown-menu'),
  presetOptions: document.querySelectorAll('.preset-option[data-preset]'),
  depthPills: document.querySelectorAll('.cmd-scope-btn[data-crawl-mode]'),
  optMaxPages: document.getElementById('opt-max-pages'),
  maxPagesCard: document.getElementById('max-pages-card'),
  sampleChips: document.querySelectorAll('.sample-chip'),
  btnAdvancedToggle: document.getElementById('btn-advanced-toggle'),
  advancedPanel: document.getElementById('advanced-panel'),
  advancedSummary: document.getElementById('advanced-summary'),
  optHeadful: document.getElementById('opt-headful'),
  optManualTrigger: document.getElementById('opt-manual-trigger'),
  manualTriggerCard: document.getElementById('manual-trigger-card'),
  optSnapshotDom: document.getElementById('opt-snapshot-dom'),
  pacingBtns: document.querySelectorAll('.seg-btn'),

  // Recent Grid
  libraryCount: document.getElementById('library-count'),
  libraryGrid: document.getElementById('library-grid'),
  libraryEmpty: document.getElementById('library-empty'),
  libraryEmptyTitle: document.getElementById('library-empty-title'),
  libraryEmptyDesc: document.getElementById('library-empty-desc'),

  // View 2: Generating
  genStatusPill: document.getElementById('gen-status-pill'),
  genStatusText: document.getElementById('gen-status-text'),
  genJobId: document.getElementById('gen-job-id'),
  genElapsed: document.getElementById('gen-elapsed'),
  btnCancelBlocking: document.getElementById('btn-cancel-blocking'),
  btnCancelJob: document.getElementById('btn-cancel-job'),
  genTargetUrl: document.getElementById('gen-target-url'),
  genPhaseLabel: document.getElementById('gen-phase-label'),
  pipelineSteps: document.querySelectorAll('#pipeline-steps .pipe-step'),
  genProgressTrack: document.getElementById('gen-progress-track'),
  genProgressFill: document.getElementById('gen-progress-fill'),
  manualTriggerBanner: document.getElementById('manual-trigger-banner'),
  btnFocusBrowser: document.getElementById('btn-focus-browser'),
  btnManualStart: document.getElementById('btn-manual-start'),
  genTelAssets: document.getElementById('gen-tel-assets'),
  genTelSize: document.getElementById('gen-tel-size'),
  genTelPreset: document.getElementById('gen-tel-preset'),
  terminalIndicator: document.getElementById('terminal-indicator'),
  terminalLog: document.getElementById('terminal-log'),
  btnCopyLogs: document.getElementById('btn-copy-logs'),
  btnClearLogs: document.getElementById('btn-clear-logs'),

  // View 3: Complete
  compStatusPill: document.getElementById('comp-status-pill'),
  compStatusText: document.getElementById('comp-status-text'),
  compTargetUrl: document.getElementById('comp-target-url'),
  compJobId: document.getElementById('comp-job-id'),
  compElapsed: document.getElementById('comp-elapsed'),
  compTitle: document.getElementById('comp-title'),
  btnReclone: document.getElementById('btn-reclone'),
  btnDeleteComplete: document.getElementById('btn-delete-complete'),
  compAssets: document.getElementById('comp-assets'),
  compSize: document.getElementById('comp-size'),
  compZipSize: document.getElementById('comp-zip-size'),
  compRoutesPanel: document.getElementById('comp-routes-panel'),
  compRoutesCount: document.getElementById('comp-routes-count'),
  compRoutesList: document.getElementById('comp-routes-list'),
  actDownload: document.getElementById('act-download'),
  actPreview: document.getElementById('act-preview'),
  actFolder: document.getElementById('act-folder'),
  actEditor: document.getElementById('act-editor'),
  btnReviewSkill: document.getElementById('btn-review-skill'),
  btnCopySkill: document.getElementById('btn-copy-skill'),
  btnDownloadSkill: document.getElementById('btn-download-skill'),
  btnToggleAllColors: document.getElementById('btn-toggle-all-colors'),
  skillTechStack: document.getElementById('skill-tech-stack'),
  skillColors: document.getElementById('skill-colors'),
  skillFonts: document.getElementById('skill-fonts'),
  skillFontsNote: document.getElementById('skill-fonts-note'),

  // Compact Logs Bar & Modals
  compLogBadge: document.getElementById('comp-log-badge'),
  compLogLatest: document.getElementById('comp-log-latest'),
  compLogCount: document.getElementById('comp-log-count'),
  btnCopyCompLogs: document.getElementById('btn-copy-comp-logs'),
  btnOpenLogsModal: document.getElementById('btn-open-logs-modal'),

  // View 4: Skill Studio
  viewStudio: document.getElementById('view-studio'),
  btnStudioBack: document.getElementById('btn-studio-back'),
  studioTitle: document.getElementById('studio-title'),
  studioDomain: document.getElementById('studio-domain'),
  studioDirtyBadge: document.getElementById('studio-dirty-badge'),
  studioModeBtns: document.querySelectorAll('[data-studio-mode]'),
  btnStudioReset: document.getElementById('btn-studio-reset'),
  btnStudioCopy: document.getElementById('btn-studio-copy'),
  btnStudioDownload: document.getElementById('btn-studio-download'),
  btnStudioSave: document.getElementById('btn-studio-save'),
  btnStudioSaveLabel: document.getElementById('btn-studio-save-label'),
  btnStudioFullscreen: document.getElementById('btn-studio-fullscreen'),
  studioWorkspace: document.getElementById('studio-workspace'),
  studioEditor: document.getElementById('studio-editor'),
  studioEditorStats: document.getElementById('studio-editor-stats'),
  studioVisualStrip: document.getElementById('studio-visual-strip'),
  studioRendered: document.getElementById('studio-rendered'),

  logsModal: document.getElementById('logs-modal'),
  logsModalCount: document.getElementById('logs-modal-count'),
  compTerminalLog: document.getElementById('comp-terminal-log'),
  btnModalCopyLogs: document.getElementById('btn-modal-copy-logs'),
  btnCloseLogsModal: document.getElementById('btn-close-logs-modal'),

  // Desktop Titlebar & 3-Step Onboarding
  desktopTitlebar: document.getElementById('desktop-titlebar'),
  desktopVersionBadge: document.getElementById('desktop-version-badge'),
  btnWinMin: document.getElementById('btn-win-min'),
  btnWinMax: document.getElementById('btn-win-max'),
  btnWinClose: document.getElementById('btn-win-close'),
  btnReplayOnboarding: document.getElementById('btn-replay-onboarding'),
  onboardingModal: document.getElementById('onboarding-modal'),
  obStepDots: document.querySelectorAll('[data-ob-dot]'),
  obStepNum: document.getElementById('ob-step-num'),
  obStep1: document.getElementById('ob-step-1'),
  obStep2: document.getElementById('ob-step-2'),
  obStep3: document.getElementById('ob-step-3'),
  obBrowsersList: document.getElementById('ob-browsers-list'),
  obDataDir: document.getElementById('ob-data-dir'),
  btnObChangeFolder: document.getElementById('btn-ob-change-folder'),
  obQuotaPills: document.querySelectorAll('[data-ob-quota]'),
  obMcpJsonPreview: document.getElementById('ob-mcp-json-preview'),
  btnObCopyMcp: document.getElementById('btn-ob-copy-mcp'),
  btnObSkip: document.getElementById('btn-ob-skip'),
  btnObPrev: document.getElementById('btn-ob-prev'),
  btnObNext: document.getElementById('btn-ob-next'),
  btnObLaunch: document.getElementById('btn-ob-launch'),

  // Settings, Analytics, Storage & MCP Control Center
  viewSettings: document.getElementById('view-settings'),
  settingsTabs: document.querySelectorAll('.settings-tab-btn[data-settings-tab]'),
  settingsPanels: document.querySelectorAll('.settings-tab-panel[data-settings-panel]'),
  btnRefreshAnalytics: document.getElementById('btn-refresh-analytics'),
  anTotalSites: document.getElementById('an-total-sites'),
  anTotalSkills: document.getElementById('an-total-skills'),
  anTokensSaved: document.getElementById('an-tokens-saved'),
  anAvgTime: document.getElementById('an-avg-time'),
  anSampleCount: document.getElementById('an-sample-count'),
  anTotalFootprint: document.getElementById('an-total-footprint'),
  analyticsSparkline: document.getElementById('analytics-sparkline'),
  anBarStatic: document.getElementById('an-bar-static'),
  anBarNext: document.getElementById('an-bar-next'),
  anBarSkill: document.getElementById('an-bar-skill'),
  anValStatic: document.getElementById('an-val-static'),
  anValNext: document.getElementById('an-val-next'),
  anValSkill: document.getElementById('an-val-skill'),

  smUsedQuota: document.getElementById('sm-used-quota'),
  smSegStatic: document.getElementById('sm-seg-static'),
  smSegNext: document.getElementById('sm-seg-next'),
  smSegAssets: document.getElementById('sm-seg-assets'),
  smQuotaPills: document.querySelectorAll('#sm-quota-pills [data-quota]'),
  optAutoCleanup: document.getElementById('opt-auto-cleanup'),
  optCleanupThreshold: document.getElementById('opt-cleanup-threshold'),
  smThresholdLabel: document.getElementById('sm-threshold-label'),
  storageClonesList: document.getElementById('storage-clones-list'),

  cfgBrowserSelect: document.getElementById('cfg-browser-select'),
  cfgViewportSize: document.getElementById('cfg-viewport-size'),
  cfgShadowDom: document.getElementById('cfg-shadow-dom'),
  cfgWorkspaceDirText: document.getElementById('cfg-workspace-dir-text'),
  btnCfgChangeFolder: document.getElementById('btn-cfg-change-folder'),
  cfgQuotaPills: document.querySelectorAll('#cfg-quota-pills [data-cfg-quota]'),
  btnCfgOpenStorage: document.getElementById('btn-cfg-open-storage'),
  cfgVersionBadge: document.getElementById('cfg-version-badge'),
  btnCfgCheckUpdates: document.getElementById('btn-cfg-check-updates'),
  cfgAutoUpdate: document.getElementById('cfg-auto-update'),
  btnCfgResetOnboarding: document.getElementById('btn-cfg-reset-onboarding'),

  mcpPidBadge: document.getElementById('mcp-pid-badge'),
  mcpScriptPath: document.getElementById('mcp-script-path'),
  mcpLatencyBadge: document.getElementById('mcp-latency-badge'),
  btnMcpTestHandshake: document.getElementById('btn-mcp-test-handshake'),
  mcpJsonPreview: document.getElementById('mcp-json-preview'),
  btnMcpCopyJson: document.getElementById('btn-mcp-copy-json'),
  mcpToolsHeading: document.getElementById('mcp-tools-heading'),
  mcpToolsList: document.getElementById('mcp-tools-list'),

  toastRegion: document.getElementById('toast-region')
};

function toast(message, isError = false) {
  const item = document.createElement('div');
  item.className = `toast${isError ? ' is-error' : ''}`;
  item.textContent = message;
  el.toastRegion.appendChild(item);
  setTimeout(() => {
    item.style.opacity = '0';
    item.style.transform = 'translateY(6px)';
    item.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => item.remove(), 200);
  }, 2800);
}

function formatBytesToMB(bytes) {
  const num = Number(bytes) || 0;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function formatStorageMB(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function nowTime() {
  return new Date().toTimeString().slice(0, 8);
}

function extractDomain(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl || 'Unknown Target';
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function copyText(text, successMsg) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(successMsg);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
    toast(successMsg);
  }
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('copyit-theme', next);
  } catch {}
  if (el.btnThemeToggle) {
    const moon = el.btnThemeToggle.querySelector('.icon-moon');
    const sun = el.btnThemeToggle.querySelector('.icon-sun');
    if (moon) moon.classList.toggle('hidden', next === 'dark');
    if (sun) sun.classList.toggle('hidden', next !== 'dark');
    el.btnThemeToggle.setAttribute('aria-label', next === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem('copyit-theme');
  } catch {}
  applyTheme(saved || 'dark');
}

function setStudioFullscreen(active) {
  state.studioFullscreen = Boolean(active);
  el.appShell.classList.toggle('is-studio-fullscreen', state.studioFullscreen);
  if (el.btnStudioFullscreen) {
    el.btnStudioFullscreen.setAttribute('aria-pressed', String(state.studioFullscreen));
    const expandIcon = el.btnStudioFullscreen.querySelector('.icon-expand');
    const compressIcon = el.btnStudioFullscreen.querySelector('.icon-compress');
    if (expandIcon) expandIcon.classList.toggle('hidden', state.studioFullscreen);
    if (compressIcon) compressIcon.classList.toggle('hidden', !state.studioFullscreen);
  }
}

function loadCloneFontsStylesheet(jobId) {
  let link = document.getElementById('copyit-clone-fonts');
  if (!jobId) {
    if (link) link.remove();
    return;
  }
  if (!link) {
    link = document.createElement('link');
    link.id = 'copyit-clone-fonts';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  const href = `/api/jobs/${encodeURIComponent(jobId)}/fonts.css`;
  if (link.getAttribute('href') !== href) {
    link.setAttribute('href', href);
  }
}

function switchView(targetView) {
  closeLogsModal();
  if (targetView !== 'studio' && state.studioFullscreen) {
    setStudioFullscreen(false);
  }
  state.view = targetView;
  el.stage.setAttribute('data-view', targetView);
  el.breadcrumbLabel.textContent = VIEW_TITLES[targetView] || 'Workstation';
  el.btnBackCapture.classList.toggle('hidden', targetView === 'capture');

  const showCloneSwitch = (targetView === 'complete' || targetView === 'studio') && Boolean(state.activeJobId);
  el.topbarViewSwitch.classList.toggle('hidden', !showCloneSwitch);
  el.btnNavInspector.classList.toggle('is-active', targetView === 'complete');
  el.btnNavInspector.setAttribute('aria-selected', String(targetView === 'complete'));
  el.btnNavStudio.classList.toggle('is-active', targetView === 'studio');
  el.btnNavStudio.setAttribute('aria-selected', String(targetView === 'studio'));

  document.getElementById('view-capture').setAttribute('aria-hidden', String(targetView !== 'capture'));
  document.getElementById('view-generating').setAttribute('aria-hidden', String(targetView !== 'generating'));
  document.getElementById('view-complete').setAttribute('aria-hidden', String(targetView !== 'complete'));
  el.viewStudio.setAttribute('aria-hidden', String(targetView !== 'studio'));
  if (el.viewSettings) el.viewSettings.setAttribute('aria-hidden', String(targetView !== 'settings'));

  if (el.railCapture) el.railCapture.classList.toggle('is-active', targetView === 'capture' || targetView === 'generating');
  if (el.railInspector) el.railInspector.classList.toggle('is-active', targetView === 'complete');
  if (el.railStudio) el.railStudio.classList.toggle('is-active', targetView === 'studio');
  if (el.railSettings) el.railSettings.classList.toggle('is-active', targetView === 'settings');

  if (targetView === 'capture') {
    loadHistory();
  } else if (targetView === 'settings') {
    refreshAllSettingsPanels();
  }
  renderHistory();
}

function syncManualTriggerControl() {
  const headfulOn = el.optHeadful.checked;
  el.optManualTrigger.disabled = !headfulOn;
  el.manualTriggerCard.classList.toggle('is-disabled', !headfulOn);
  if (!headfulOn) {
    el.optManualTrigger.checked = false;
  }
}

function updateAdvancedSummary() {
  syncManualTriggerControl();
  const mode = el.optHeadful.checked ? 'Headful' : 'Headless';
  const trigger = el.optHeadful.checked && el.optManualTrigger.checked ? 'Manual Trigger' : 'Auto';
  const scopePart = state.crawlMode === 'full' ? ` · Full Site (cap ${state.maxPagesCap})` : '';
  el.advancedSummary.textContent = `${mode} · ${trigger} · ${state.scrollDelayMs}ms${scopePart}`;
}

function selectCrawlMode(mode) {
  const normalized = mode === 'full' ? 'full' : 'single';
  state.crawlMode = normalized;
  el.depthPills.forEach((pill) => {
    const active = pill.dataset.crawlMode === normalized;
    pill.classList.toggle('is-active', active);
    pill.setAttribute('aria-checked', String(active));
  });
  updateAdvancedSummary();
}

function syncPresetDropdownUI(presetKey) {
  const cfg = PRESET_CONFIG[presetKey] || PRESET_CONFIG.auto;
  if (el.presetDropdownLabel) {
    el.presetDropdownLabel.textContent = cfg.label;
  }
  el.presetOptions?.forEach((opt) => {
    const selected = opt.dataset.preset === presetKey;
    opt.classList.toggle('is-selected', selected);
    opt.setAttribute('aria-selected', String(selected));
  });
}

function togglePresetDropdown(forceOpen) {
  if (!el.presetDropdown || !el.btnPresetDropdown || !el.presetDropdownMenu) return;
  const isOpen = el.presetDropdown.classList.contains('is-open');
  const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;
  el.presetDropdown.classList.toggle('is-open', nextOpen);
  el.btnPresetDropdown.setAttribute('aria-expanded', String(nextOpen));
  el.presetDropdownMenu.setAttribute('aria-hidden', String(!nextOpen));
}

function selectPreset(presetKey, applySettings = true) {
  const resolved = PRESET_CONFIG[presetKey] ? presetKey : 'auto';
  state.preset = resolved;
  if (el.presetSelect && el.presetSelect.value !== resolved) {
    el.presetSelect.value = resolved;
  }
  syncPresetDropdownUI(resolved);

  if (applySettings && PRESET_CONFIG[resolved]) {
    const cfg = PRESET_CONFIG[resolved];
    el.optHeadful.checked = cfg.headful;
    el.optManualTrigger.checked = cfg.manualTrigger;
    el.optSnapshotDom.checked = cfg.snapshotDom;
    selectPacing(cfg.scrollDelayMs, false);
  }
  updateAdvancedSummary();
}

function selectPacing(ms, clearPreset = false) {
  state.scrollDelayMs = Number(ms) || 450;
  el.pacingBtns.forEach((btn) => {
    const active = Number(btn.dataset.pacing) === state.scrollDelayMs;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
  });
  if (clearPreset && el.presetSelect) {
    state.preset = 'auto';
    el.presetSelect.value = 'auto';
    syncPresetDropdownUI('auto');
  }
  updateAdvancedSummary();
}

function toggleAdvancedPanel() {
  const expanded = el.btnAdvancedToggle.getAttribute('aria-expanded') === 'true';
  el.btnAdvancedToggle.setAttribute('aria-expanded', String(!expanded));
  el.advancedPanel.hidden = expanded;
}

function inferLogLevel(rawLine) {
  const lower = String(rawLine || '').toLowerCase();
  if (lower.includes('error') || lower.includes('failed') || lower.includes('cancelled')) return 'err';
  if (lower.includes('warning') || lower.includes('paused') || lower.includes('timeout')) return 'warn';
  if (lower.includes('complete') || lower.includes('ready')) return 'done';
  if (lower.includes('captured') || lower.includes('asset') || lower.includes('stream')) return 'asset';
  return 'info';
}

function updateLogsSummaryBar() {
  const count = state.logs.length;
  el.compLogCount.textContent = `${count} ${count === 1 ? 'entry' : 'entries'}`;
  el.logsModalCount.textContent = `${count} ${count === 1 ? 'log entry' : 'log entries'}`;

  if (!count) {
    el.compLogBadge.textContent = 'READY';
    el.compLogBadge.classList.remove('is-error');
    el.compLogLatest.textContent = 'No log lines recorded yet.';
    return;
  }

  const latest = state.logs[count - 1];
  const tagMap = { info: 'INFO', asset: 'ASSET', done: 'DONE', warn: 'WARN', err: 'ERR' };
  el.compLogBadge.textContent = tagMap[latest.level] || 'INFO';
  el.compLogBadge.classList.toggle('is-error', latest.level === 'err');
  el.compLogLatest.textContent = latest.message || 'Capture run updated.';
}

function appendLog(entry, level = null) {
  let time = nowTime();
  let cleanMsg = '';
  let resolvedLevel = level || 'info';

  if (entry && typeof entry === 'object') {
    time = String(entry.time || nowTime()).slice(0, 8);
    cleanMsg = String(entry.message || '');
    resolvedLevel = level || entry.level || inferLogLevel(cleanMsg);
  } else {
    cleanMsg = String(entry || '');
    const prefixMatch = cleanMsg.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (prefixMatch) {
      time = prefixMatch[1].slice(0, 8);
      cleanMsg = prefixMatch[2];
    }
    resolvedLevel = level || inferLogLevel(cleanMsg);
  }

  state.logs.push({ time, level: resolvedLevel, message: cleanMsg });
  const tagMap = { info: 'INFO', asset: 'ASSET', done: 'DONE', warn: 'WARN', err: 'ERR' };
  const html = `
    <span class="log-time">${escapeHtml(time)}</span>
    <span class="log-tag">${tagMap[resolvedLevel] || 'INFO'}</span>
    <span class="log-msg">${escapeHtml(cleanMsg)}</span>
  `;

  const line = document.createElement('div');
  line.className = `log-line log-${resolvedLevel}`;
  line.innerHTML = html;
  el.terminalLog.appendChild(line);
  el.terminalLog.scrollTop = el.terminalLog.scrollHeight;

  const compLine = document.createElement('div');
  compLine.className = `log-line log-${resolvedLevel}`;
  compLine.innerHTML = html;
  el.compTerminalLog.appendChild(compLine);
  el.compTerminalLog.scrollTop = el.compTerminalLog.scrollHeight;

  updateLogsSummaryBar();
}

function clearLogs() {
  state.logs = [];
  el.terminalLog.innerHTML = '';
  el.compTerminalLog.innerHTML = '';
  updateLogsSummaryBar();
}

function setPipelineStep(activeStep, allDone = false) {
  el.pipelineSteps.forEach((stepEl) => {
    const num = Number(stepEl.dataset.step);
    stepEl.classList.toggle('is-done', allDone ? true : num < activeStep);
    stepEl.classList.toggle('is-active', !allDone && num === activeStep);
  });
}

function setGeneratingStatus(status, label, phaseText = '', isTerminal = false) {
  el.genStatusPill.setAttribute('data-state', status);
  el.genStatusText.textContent = label;
  el.terminalIndicator.classList.toggle('is-live', status === 'running');
  el.manualTriggerBanner.classList.toggle('hidden', status !== 'paused');
  el.btnCancelJob.classList.toggle('hidden', isTerminal);
  el.btnCancelBlocking.classList.toggle('hidden', !state.blockingJobId || isTerminal);
  if (phaseText) el.genPhaseLabel.textContent = phaseText;

  if (status === 'running' || status === 'paused') {
    el.sidebarActiveJob.classList.remove('hidden');
    el.sidebarActiveStatus.textContent = label;
  } else {
    el.sidebarActiveJob.classList.add('hidden');
  }
}

function setProgress(pct, stepNum = null, allDone = false) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  el.genProgressFill.style.width = `${clamped}%`;
  el.genProgressTrack.setAttribute('aria-valuenow', String(clamped));

  if (allDone) {
    setPipelineStep(4, true);
  } else if (stepNum) {
    setPipelineStep(stepNum, false);
  } else if (clamped < 25) {
    setPipelineStep(1, false);
  } else if (clamped < 60) {
    setPipelineStep(2, false);
  } else if (clamped < 88) {
    setPipelineStep(3, false);
  } else {
    setPipelineStep(4, false);
  }
}

function startElapsedTimer(startTimestamp = Date.now()) {
  stopElapsedTimer();
  state.startedAt = startTimestamp;
  const formatted = formatDuration(Date.now() - state.startedAt);
  el.genElapsed.textContent = formatted;
  el.compElapsed.textContent = formatted;
  state.elapsedTimer = setInterval(() => {
    const val = formatDuration(Date.now() - state.startedAt);
    el.genElapsed.textContent = val;
    el.compElapsed.textContent = val;
  }, 1000);
}

function stopElapsedTimer() {
  if (state.elapsedTimer) {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }
}

const GENERIC_FONT_SET = new Set([
  'helvetica',
  'helvetica neue',
  'arial',
  'arial black',
  'segoe ui',
  'segoe ui emoji',
  'segoe ui symbol',
  'roboto',
  'times',
  'times new roman',
  'courier',
  'courier new',
  'georgia',
  'verdana',
  'tahoma',
  'trebuchet ms',
  'system-ui',
  '-apple-system',
  'blinkmacsystemfont',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'emoji',
  'math',
  'fangsong',
  'apple color emoji',
  'noto color emoji',
  'liberation sans',
  'liberation mono',
  'dejavu sans',
  'consolas',
  'menlo',
  'monaco',
  'lucida console',
  'inherit',
  'initial',
  'unset'
]);

function normalizeColorToHex(raw) {
  const str = String(raw || '').trim().toLowerCase();
  if (!str) return null;

  const hexMatch = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex.split('').map((ch) => ch + ch).join('');
    } else if (hex.length === 8) {
      if (hex.slice(6) === '00') return null;
      hex = hex.slice(0, 6);
    }
    return `#${hex}`;
  }

  const rgbMatch = str.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (rgbMatch) {
    const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (alpha <= 0.05) return null;
    const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
  }

  return null;
}

function hexToRgb(hex) {
  const clean = hex.slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16)
  };
}

function colorSaturationAndDistance(rgb) {
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const chroma = max - min;
  const lum = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
  return { chroma, lum };
}

function curateColors(rawColors) {
  const unique = [];
  const seen = new Set();
  for (const item of rawColors) {
    const hex = normalizeColorToHex(item);
    if (hex && !seen.has(hex)) {
      seen.add(hex);
      unique.push(hex);
    }
  }

  const analyzed = unique.map((hex) => {
    const rgb = hexToRgb(hex);
    const { chroma, lum } = colorSaturationAndDistance(rgb);
    return { hex, rgb, chroma, lum };
  });

  // Separate vibrant brand tones from extreme generic blacks/whites
  const nonExtreme = analyzed.filter((c) => !(c.chroma < 8 && (c.lum < 14 || c.lum > 243)));
  const pool = nonExtreme.length >= 4 ? nonExtreme : analyzed;

  // Prefer higher-chroma hues first, then distinct structural surfaces
  const sorted = [...pool].sort((a, b) => {
    const aBrand = a.chroma > 20 ? 1 : 0;
    const bBrand = b.chroma > 20 ? 1 : 0;
    if (aBrand !== bBrand) return bBrand - aBrand;
    return b.chroma - a.chroma;
  });

  const curated = [];
  for (const cand of sorted) {
    const tooClose = curated.some((picked) => {
      const dr = picked.rgb.r - cand.rgb.r;
      const dg = picked.rgb.g - cand.rgb.g;
      const db = picked.rgb.b - cand.rgb.b;
      return Math.sqrt(dr * dr + dg * dg + db * db) < 34;
    });
    if (!tooClose) {
      curated.push(cand);
      if (curated.length >= 8) break;
    }
  }

  return {
    allColors: unique,
    curatedColors: curated.map((c) => c.hex)
  };
}

function renderColorSwatches() {
  const list = state.showAllColors ? state.allColors : state.curatedColors;
  const hasMore = state.allColors.length > state.curatedColors.length;

  el.btnToggleAllColors.classList.toggle('hidden', !hasMore);
  if (hasMore) {
    el.btnToggleAllColors.textContent = state.showAllColors
      ? `Show primary (${state.curatedColors.length})`
      : `Show all colors (${state.allColors.length})`;
  }

  if (!list.length) {
    el.skillColors.innerHTML = '<span class="skill-placeholder">No static palette swatches extracted</span>';
    return;
  }

  el.skillColors.innerHTML = list
    .map(
      (hex) => `
      <button type="button" class="swatch-card" data-hex="${escapeHtml(hex)}" title="Click to copy ${escapeHtml(hex)}">
        <span class="swatch-block" style="background:${escapeHtml(hex)}">
          <span class="swatch-copied-badge">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            Copied
          </span>
        </span>
        <span class="swatch-meta">
          <span class="swatch-hex">${escapeHtml(hex)}</span>
          <svg class="swatch-copy-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
        </span>
      </button>`
    )
    .join('');

  el.skillColors.querySelectorAll('.swatch-card').forEach((card) => {
    card.addEventListener('click', () => {
      const hex = card.dataset.hex;
      copyText(hex, `Copied ${hex}`);
      card.classList.add('is-copied');
      clearTimeout(card._copyTimer);
      card._copyTimer = setTimeout(() => card.classList.remove('is-copied'), 1300);
    });
  });
}

function curateFontSpecimens(rawFonts) {
  const seen = new Set();
  const cleaned = [];

  for (const entry of rawFonts) {
    const parts = String(entry || '').split(',');
    for (const part of parts) {
      const name = part.replace(/^['"\s]+|['"\s]+$/g, '').trim();
      if (!name || name.startsWith('var(') || name.startsWith('__next_font')) continue;
      const lower = name.toLowerCase();
      if (GENERIC_FONT_SET.has(lower)) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      cleaned.push(name);
    }
  }

  return cleaned.slice(0, 8).map((name, idx) => {
    const lower = name.toLowerCase();
    let kind = 'sans';
    let role = idx === 0 ? 'Primary / UI' : 'Display / Sans';
    if (/(mono|code|writer|jetbrains|fira|inconsolata|ibm plex mono|space mono|source code)/.test(lower)) {
      kind = 'mono';
      role = 'Code / Mono';
    } else if (/(serif|lyon|garamond|playfair|merriweather|lora|libre baskerville|newsreader|editorial|tiempos|instrument serif)/.test(lower)) {
      kind = 'serif';
      role = 'Editorial / Serif';
    } else if (/(display|headline|grotesk|grotesque|syne|clash|cabinet)/.test(lower)) {
      kind = 'sans';
      role = 'Display / Brand';
    }
    return { name, kind, role };
  });
}

function formatInlineMarkdown(escapedLine) {
  return escapedLine
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function highlightCodeBlock(code, lang = '') {
  const escaped = escapeHtml(code);
  const l = String(lang || '').toLowerCase();

  if (l === 'css' || l === 'scss') {
    return escaped
      .replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="tok-comm">$1</span>')
      .replace(/(@[a-z-]+(?:\s+[^{\n]+)?)/gi, '<span class="tok-kw">$1</span>')
      .replace(/(--[a-z0-9-_]+)/gi, '<span class="tok-key">$1</span>')
      .replace(/(#[0-9a-fA-F]{3,8}\b)/g, '<span class="tok-num">$1</span>')
      .replace(/\b(\d+(?:\.\d+)?(?:px|rem|em|%|ms|s|deg|vh|vw|fr)?)\b/g, '<span class="tok-num">$1</span>');
  }

  if (l === 'js' || l === 'jsx' || l === 'ts' || l === 'tsx' || l === 'javascript' || l === 'typescript') {
    return escaped
      .replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, '<span class="tok-comm">$1</span>')
      .replace(/(&#39;[^&#]*&#39;|&quot;[^&]*&quot;|`[^`]*`)/g, '<span class="tok-str">$1</span>')
      .replace(/\b(import|export|default|from|const|let|var|function|return|if|else|for|of|in|async|await|new|type|interface|useEffect|useRef)\b/g, '<span class="tok-kw">$1</span>')
      .replace(/(&lt;\/?)([A-Za-z][A-Za-z0-9._-]*)/g, '$1<span class="tok-tag">$2</span>');
  }

  return escaped;
}

function renderMarkdownTable(tableLines) {
  if (tableLines.length < 2) return '';
  const parseRow = (line) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => formatInlineMarkdown(escapeHtml(cell.trim())));

  const headers = parseRow(tableLines[0]);
  const bodyRows = tableLines.slice(2).map(parseRow);
  const thead = `<thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
  return `<table>${thead}${tbody}</table>`;
}

function renderStudioMarkdown(rawMd) {
  if (!rawMd) {
    el.studioRendered.innerHTML = '<p class="skill-placeholder">Loading SKILL.md...</p>';
    return;
  }

  const lines = String(rawMd).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCode = false;
  let codeLang = '';
  let codeLines = [];
  let listTag = null;
  let tableBuffer = [];

  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };

  const flushTable = () => {
    if (tableBuffer.length > 0) {
      out.push(renderMarkdownTable(tableBuffer));
      tableBuffer = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      flushTable();
      if (!inCode) {
        inCode = true;
        codeLang = trimmed.slice(3).trim();
        codeLines = [];
      } else {
        const badge = codeLang ? `<span class="studio-code-lang">${escapeHtml(codeLang)}</span>` : '';
        out.push(
          `<div class="studio-code-block-wrap">${badge}<pre><code>${highlightCodeBlock(codeLines.join('\n'), codeLang)}</code></pre></div>`
        );
        inCode = false;
        codeLang = '';
      }
      continue;
    }

    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      closeList();
      tableBuffer.push(trimmed);
      continue;
    }
    flushTable();

    if (!trimmed) {
      closeList();
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      closeList();
      out.push('<hr />');
    } else if (trimmed.startsWith('### ')) {
      closeList();
      out.push(`<h3>${formatInlineMarkdown(escapeHtml(trimmed.slice(4)))}</h3>`);
    } else if (trimmed.startsWith('## ')) {
      closeList();
      out.push(`<h2>${formatInlineMarkdown(escapeHtml(trimmed.slice(3)))}</h2>`);
    } else if (trimmed.startsWith('# ')) {
      closeList();
      out.push(`<h1>${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</h1>`);
    } else if (trimmed.startsWith('> ')) {
      closeList();
      out.push(`<blockquote>${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</blockquote>`);
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (listTag !== 'ul') {
        closeList();
        out.push('<ul>');
        listTag = 'ul';
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^[-*]\s+/, '')))}</li>`);
    } else if (/^\d+\.\s+/.test(trimmed)) {
      if (listTag !== 'ol') {
        closeList();
        out.push('<ol>');
        listTag = 'ol';
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(trimmed.replace(/^\d+\.\s+/, '')))}</li>`);
    } else {
      closeList();
      out.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
    }
  }

  closeList();
  flushTable();
  if (inCode && codeLines.length) {
    out.push(`<div class="studio-code-block-wrap"><pre><code>${highlightCodeBlock(codeLines.join('\n'), codeLang)}</code></pre></div>`);
  }

  el.studioRendered.innerHTML = out.join('');
}

function renderStudioVisualStrip(rawMd = '', detail = {}) {
  const tokens = detail?.designTokens || state.activeJob?.designTokens || {};
  const mdColors = (String(rawMd || '').match(/#[0-9a-fA-F]{3,6}\b/g) || []);
  const combinedColors = Array.from(new Set([...(Array.isArray(tokens.colors) ? tokens.colors : []), ...mdColors])).slice(0, 16);
  const rawFonts = Array.isArray(tokens.fonts) ? tokens.fonts : [];
  const specimens = curateFontSpecimens(rawFonts).slice(0, 6);

  if (combinedColors.length === 0 && specimens.length === 0) {
    el.studioVisualStrip.classList.add('hidden');
    el.studioVisualStrip.innerHTML = '';
    return;
  }

  el.studioVisualStrip.classList.remove('hidden');
  const swatchHtml = combinedColors.length
    ? `<div class="studio-visual-row">
        <span class="studio-visual-label">Extracted Palette (click to copy)</span>
        <div class="studio-swatch-strip">
          ${combinedColors
            .map(
              (hex) => `<button type="button" class="studio-swatch-chip" data-copy-color="${escapeHtml(hex)}" title="Copy ${escapeHtml(hex)}">
                <span class="studio-swatch-dot" style="background:${escapeHtml(hex)}"></span>
                <span>${escapeHtml(hex)}</span>
              </button>`
            )
            .join('')}
        </div>
      </div>`
    : '';

  const fontHtml = specimens.length
    ? `<div class="studio-visual-row">
        <span class="studio-visual-label">Typography Specimens</span>
        <div class="studio-font-strip">
          ${specimens
            .map(
              (f) => `<div class="studio-font-pill" style="font-family: '${escapeHtml(f.name)}', var(--font-sans)">
                <strong>Aa</strong>
                <span>${escapeHtml(f.name)}</span>
                <small style="color:var(--text-muted)">(${escapeHtml(f.role)})</small>
              </div>`
            )
            .join('')}
        </div>
      </div>`
    : '';

  el.studioVisualStrip.innerHTML = swatchHtml + fontHtml;
  el.studioVisualStrip.querySelectorAll('[data-copy-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hex = btn.getAttribute('data-copy-color');
      copyText(hex, `Copied ${hex}`);
    });
  });
}

function updateStudioEditorStats(text = '') {
  const str = String(text || '');
  const lines = str ? str.split('\n').length : 0;
  el.studioEditorStats.textContent = `${lines.toLocaleString()} lines · ${str.length.toLocaleString()} chars`;
}

function updateStudioDirtyState() {
  const dirty = state.skillMarkdown !== state.skillMarkdownOriginal;
  state.skillDirty = dirty;
  el.studioDirtyBadge.classList.toggle('hidden', !dirty);
  el.btnStudioSave.disabled = !dirty || state.skillSaving || !state.activeJobId;
  el.btnStudioReset.disabled = !dirty || state.skillSaving;
}

function setStudioMode(mode) {
  const valid = ['blueprint', 'editor', 'split'].includes(mode) ? mode : 'blueprint';
  state.studioMode = valid;
  el.studioWorkspace.setAttribute('data-mode', valid);
  el.studioModeBtns.forEach((btn) => {
    const active = btn.dataset.studioMode === valid;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
}

function openSkillStudio(mode = null) {
  if (!state.activeJobId) {
    toast('Select or capture a clone first', true);
    return;
  }
  if (mode) setStudioMode(mode);
  switchView('studio');
}

async function saveStudioSkill() {
  if (!state.activeJobId || state.skillSaving) return;
  state.skillSaving = true;
  el.btnStudioSave.disabled = true;
  el.btnStudioSaveLabel.textContent = 'Saving...';

  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/skill`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: state.skillMarkdown })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save SKILL.md');
    }
    state.skillMarkdownOriginal = state.skillMarkdown;
    if (data.zipBytes && el.compZipSize) {
      el.compZipSize.textContent = `${formatBytesToMB(data.zipBytes)} zip`;
    }
    updateStudioDirtyState();
    toast('Saved SKILL.md to disk & updated clone.zip');
  } catch (err) {
    toast(err.message || 'Could not save SKILL.md', true);
  } finally {
    state.skillSaving = false;
    el.btnStudioSaveLabel.textContent = 'Save Changes';
    updateStudioDirtyState();
  }
}

function resetStudioSkill() {
  state.skillMarkdown = state.skillMarkdownOriginal;
  el.studioEditor.value = state.skillMarkdown;
  updateStudioEditorStats(state.skillMarkdown);
  renderStudioMarkdown(state.skillMarkdown);
  renderStudioVisualStrip(state.skillMarkdown);
  updateStudioDirtyState();
  toast('Reset SKILL.md to last saved version');
}

function openLogsModal() {
  el.logsModal.classList.remove('hidden');
  el.logsModal.setAttribute('aria-hidden', 'false');
  el.compTerminalLog.scrollTop = el.compTerminalLog.scrollHeight;
}

function closeLogsModal() {
  el.logsModal.classList.add('hidden');
  el.logsModal.setAttribute('aria-hidden', 'true');
}

function resetSkillInspector() {
  state.skillMarkdown = '';
  state.skillMarkdownOriginal = '';
  state.skillDirty = false;
  state.allColors = [];
  state.curatedColors = [];
  state.showAllColors = false;
  el.btnToggleAllColors.classList.add('hidden');
  el.skillTechStack.innerHTML = '<span class="skill-placeholder">Scanning runtime libraries...</span>';
  el.skillColors.innerHTML = '<span class="skill-placeholder">Extracting computed palette...</span>';
  el.skillFonts.innerHTML = '<span class="skill-placeholder">Inspecting font-face rules...</span>';
  el.skillFontsNote.textContent = '';
  el.studioEditor.value = '';
  updateStudioEditorStats('');
  updateStudioDirtyState();
  el.studioVisualStrip.classList.add('hidden');
  el.studioRendered.innerHTML = '<p class="skill-placeholder">Loading SKILL.md...</p>';
}

function renderSkillData(detail = {}, markdown = '') {
  if (markdown) {
    state.skillMarkdown = markdown;
    state.skillMarkdownOriginal = markdown;
    el.studioEditor.value = markdown;
    updateStudioEditorStats(markdown);
    renderStudioMarkdown(markdown);
    renderStudioVisualStrip(markdown, detail);
    updateStudioDirtyState();
  }

  const targetUrl = detail.url || detail.targetUrl || state.activeJob?.url || '';
  const domainText = targetUrl ? extractDomain(targetUrl) : 'Design DNA & architectural blueprint';
  el.studioDomain.textContent = domainText;
  el.studioTitle.textContent = detail.title ? `${detail.title} — Skill Studio` : 'Skill Studio';

  const tokens = detail.designTokens || {};
  let stack = Array.isArray(detail.detectedTech) ? detail.detectedTech : [];
  if (!stack.length && markdown) {
    const known = ['Next.js', 'SvelteKit', 'React', 'Three.js', 'GSAP', 'Lenis', 'Tailwind CSS', 'WebGL', 'Framer', 'Vite', 'Spline'];
    stack = known.filter((lib) => new RegExp(`\\b${lib.replace('.', '\\.')}`, 'i').test(markdown));
  }
  el.skillTechStack.innerHTML = stack.length
    ? stack.map((item) => `<span class="tech-pill">${escapeHtml(item)}</span>`).join('')
    : '<span class="skill-placeholder">HTML / CSS / JavaScript</span>';

  let rawColors = Array.isArray(tokens.colors) ? tokens.colors : [];
  if (!rawColors.length && markdown) {
    rawColors = markdown.match(/#[0-9a-fA-F]{3,6}\b/g) || [];
  }
  const { allColors, curatedColors } = curateColors(rawColors);
  state.allColors = allColors;
  state.curatedColors = curatedColors;
  state.showAllColors = false;
  renderColorSwatches();

  const rawFonts = Array.isArray(tokens.fonts) ? tokens.fonts : [];
  const specimens = curateFontSpecimens(rawFonts);
  el.skillFontsNote.textContent = specimens.length
    ? `${specimens.length} custom ${specimens.length === 1 ? 'font' : 'fonts'}`
    : '';
  el.skillFonts.innerHTML = specimens.length
    ? specimens
        .map(
          (font) => `
      <div class="font-card">
        <div class="font-card-left">
          <div class="font-aa is-${font.kind}" aria-hidden="true" style="font-family: '${escapeHtml(font.name)}', var(--font-sans)">Aa</div>
          <div class="font-card-meta">
            <span class="font-name" style="font-family: '${escapeHtml(font.name)}', var(--font-sans)">${escapeHtml(font.name)}</span>
            <span class="font-sample-line" style="font-family: '${escapeHtml(font.name)}', var(--font-sans)">ABCDEFGHIJKLM · 0123456789</span>
          </div>
        </div>
        <span class="font-role-badge is-${font.kind}">${escapeHtml(font.role)}</span>
      </div>`
        )
        .join('')
    : '<span class="skill-placeholder">System default stack (no custom web fonts detected)</span>';
}

async function fetchJobDetail(jobId) {
  loadCloneFontsStylesheet(jobId);
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (!res.ok) throw new Error('Job details unavailable');
    const detail = await res.json();
    if (state.activeJobId !== jobId) return;

    state.assetCount = Number(detail.assetCount || state.assetCount || 0);
    state.totalBytes = Number(detail.totalBytes || state.totalBytes || 0);
    populateCompleteScreen(detail);
    renderSkillData(detail, detail.skillMarkdown || '');

    if (Array.isArray(detail.logs) && detail.logs.length > 0) {
      clearLogs();
      detail.logs.forEach((entry) => appendLog(entry));
    } else if (state.logs.length === 0) {
      const targetUrl = detail.url || detail.targetUrl || '';
      appendLog(
        detail.status === 'failed' || detail.status === 'cancelled'
          ? (detail.message || detail.error || 'Capture stopped.')
          : `Loaded clone for ${targetUrl} (${state.assetCount} assets, ${formatBytesToMB(state.totalBytes)}).`,
        detail.status === 'completed' ? 'done' : 'err'
      );
    }
  } catch {
    el.studioEditor.value = '';
    el.studioRendered.innerHTML = '<p class="skill-placeholder">SKILL.md could not be loaded for this clone.</p>';
  }
}

function closeEventStream() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
}

function populateCompleteScreen(job) {
  const jobId = job.jobId || job.id;
  const isFailed = job.status === 'failed' || job.status === 'cancelled';

  el.compStatusPill.setAttribute('data-state', isFailed ? 'failed' : 'completed');
  el.compStatusText.textContent = job.status === 'cancelled' ? 'Cancelled' : isFailed ? 'Failed' : 'Completed';
  el.compTargetUrl.textContent = job.url || job.targetUrl || 'https://example.com';
  el.compJobId.textContent = jobId ? `job_${jobId}` : 'job_—';
  el.compTitle.textContent = job.title ? `${job.title} — Ready` : 'Clone Bundle Ready';
  el.compAssets.textContent = String(job.assetCount ?? state.assetCount ?? 0);
  el.compSize.textContent = formatBytesToMB(job.totalBytes ?? state.totalBytes ?? 0);
  el.compZipSize.textContent = job.zipBytes || job.zipSize
    ? `${formatBytesToMB(job.zipBytes || job.zipSize)} zip`
    : 'archive ready';

  if (job.duration) {
    el.compElapsed.textContent = job.duration;
  } else if (job.createdAt) {
    el.compElapsed.textContent = new Date(job.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  el.actDownload.href = `/api/jobs/${encodeURIComponent(jobId)}/download`;
  el.actPreview.href = `/preview/${encodeURIComponent(jobId)}/`;
  const skillHref = `/api/jobs/${encodeURIComponent(jobId)}/skill`;
  el.btnDownloadSkill.href = skillHref;
  el.btnStudioDownload.href = skillHref;

  const routes = Array.isArray(job.capturedRoutes) ? job.capturedRoutes : [];
  if (el.compRoutesPanel && el.compRoutesList && el.compRoutesCount) {
    if (routes.length > 0) {
      el.compRoutesPanel.classList.remove('hidden');
      el.compRoutesCount.textContent = `${routes.length} ${routes.length === 1 ? 'route' : 'routes'}`;
      el.compRoutesList.innerHTML = routes
        .map((r) => {
          const rPath = r.routePath || '/';
          const previewHref = rPath === '/'
            ? `/preview/${encodeURIComponent(jobId)}/`
            : `/preview/${encodeURIComponent(jobId)}/${rPath.replace(/^\/+/, '')}/`;
          return `
            <div class="route-row">
              <div class="route-row-left">
                <span class="route-path-pill">${escapeHtml(rPath)}</span>
                <span class="route-title-text">${escapeHtml(r.title || r.label || rPath)}</span>
                <span class="route-file-meta">${escapeHtml(r.nextPageFile || 'app/page.tsx')}</span>
              </div>
              <a class="btn btn-secondary btn-xs" href="${escapeHtml(previewHref)}" target="_blank" rel="noopener noreferrer">Open Route</a>
            </div>
          `;
        })
        .join('');
    } else {
      el.compRoutesPanel.classList.add('hidden');
      el.compRoutesList.innerHTML = '';
    }
  }
}

function openJob(job) {
  const jobId = job.jobId || job.id;
  const targetUrl = job.url || job.targetUrl || '';
  state.activeJobId = jobId;
  state.activeJob = job;
  state.blockingJobId = job.blockingJobId || null;
  state.assetCount = Number(job.assetCount || 0);
  state.totalBytes = Number(job.totalBytes || 0);

  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
    clearLogs();
    resetSkillInspector();
    populateCompleteScreen(job);
    if (Array.isArray(job.logs) && job.logs.length > 0) {
      job.logs.forEach((entry) => appendLog(entry));
    } else {
      appendLog(
        job.status === 'failed' || job.status === 'cancelled'
          ? (job.message || job.error || 'Capture stopped.')
          : `Loaded clone for ${targetUrl} (${state.assetCount} assets, ${formatBytesToMB(state.totalBytes)}).`,
        job.status === 'completed' ? 'done' : 'err'
      );
    }
    switchView('complete');
    fetchJobDetail(jobId);
    return;
  }

  state.runningJobId = jobId;
  el.sidebarActiveDomain.textContent = extractDomain(targetUrl);
  el.genTargetUrl.textContent = targetUrl || 'https://example.com';
  el.genJobId.textContent = `job_${jobId}`;
  el.genTelAssets.textContent = String(state.assetCount);
  el.genTelSize.textContent = formatBytesToMB(state.totalBytes);
  el.genTelPreset.textContent = PRESET_CONFIG[state.preset]?.label || 'Custom';

  clearLogs();
  resetSkillInspector();
  applySnapshotToGeneratingView(job);
  startElapsedTimer(job.createdAt || Date.now());
  switchView('generating');
  connectEventStream(jobId);
}

function applySnapshotToGeneratingView(snap) {
  state.blockingJobId = snap.blockingJobId || null;
  const meta = STATUS_STAGE_MAP[snap.status] || { step: 1, pct: 12, state: 'running', badge: snap.status || 'Capturing' };
  const isTerminal = snap.status === 'completed' || snap.status === 'failed' || snap.status === 'cancelled';

  if (typeof snap.assetCount === 'number') {
    state.assetCount = snap.assetCount;
    el.genTelAssets.textContent = String(snap.assetCount);
  }
  if (typeof snap.totalBytes === 'number') {
    state.totalBytes = snap.totalBytes;
    el.genTelSize.textContent = formatBytesToMB(snap.totalBytes);
  }

  setProgress(meta.pct, meta.step, snap.status === 'completed');
  setGeneratingStatus(meta.state, meta.badge, snap.message || '', isTerminal);
}

function connectEventStream(jobId) {
  closeEventStream();
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  state.eventSource = es;

  es.addEventListener('status', (e) => {
    let snap;
    try {
      snap = JSON.parse(e.data);
    } catch {
      return;
    }

    state.activeJob = { ...(state.activeJob || {}), ...snap };
    applySnapshotToGeneratingView(snap);

    if (snap.status === 'completed') {
      stopElapsedTimer();
      closeEventStream();
      state.runningJobId = null;

      const completedJob = {
        ...snap,
        url: snap.targetUrl || state.activeJob?.url,
        duration: el.genElapsed.textContent
      };
      state.activeJob = completedJob;
      populateCompleteScreen(completedJob);
      fetchJobDetail(jobId);
      loadHistory();

      if (window.copyitDesktop?.notify) {
        const domain = extractDomain(completedJob.url || '');
        window.copyitDesktop.notify({
          title: 'CopyIt — Clone Complete',
          body: `${domain} (${snap.assetCount || 0} assets) is ready in your workstation.`
        });
      }

      setTimeout(() => {
        if (state.activeJobId === jobId) {
          switchView('complete');
        }
      }, 420);
    } else if (snap.status === 'failed' || snap.status === 'cancelled') {
      stopElapsedTimer();
      closeEventStream();
      state.runningJobId = null;
      loadHistory();
    }
  });

  es.addEventListener('progress', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (typeof data.assetCount === 'number') {
        state.assetCount = data.assetCount;
        el.genTelAssets.textContent = String(data.assetCount);
      }
      if (typeof data.totalBytes === 'number') {
        state.totalBytes = data.totalBytes;
        el.genTelSize.textContent = formatBytesToMB(data.totalBytes);
      }
    } catch {}
  });

  es.addEventListener('log', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.line) appendLog(data.line);
    } catch {
      appendLog(String(e.data));
    }
  });

  es.onerror = () => {
    const curState = el.genStatusPill.getAttribute('data-state');
    if (curState === 'completed' || curState === 'failed') {
      closeEventStream();
    }
  };
}

async function startClone(urlOverride = null) {
  const rawUrl = (urlOverride || el.urlInput.value || '').trim();
  if (!rawUrl) {
    toast('Please enter a target URL to clone', true);
    el.urlInput.focus();
    return;
  }

  const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  el.urlInput.value = normalizedUrl;
  el.btnClearUrl.classList.remove('hidden');

  const rawCap = Number(el.optMaxPages?.value) || state.maxPagesCap || 100;
  const clampedCap = Math.max(2, Math.min(500, rawCap));
  state.maxPagesCap = clampedCap;

  const payload = {
    url: normalizedUrl,
    headful: el.optHeadful.checked,
    waitForManualStart: el.optHeadful.checked && el.optManualTrigger.checked,
    scrollStepDelayMs: state.scrollDelayMs,
    snapshotDomFallback: el.optSnapshotDom.checked,
    crawlMode: state.crawlMode,
    maxPages: state.crawlMode === 'full' ? clampedCap : 1
  };

  el.btnStartClone.disabled = true;
  try {
    const res = await fetch('/api/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Clone failed (${res.status})`);
    }

    openJob(data);
    appendLog(`Started ${PRESET_CONFIG[state.preset]?.label || 'Custom'} capture for ${normalizedUrl}`, 'info');
  } catch (err) {
    toast(err.message || 'Unable to start capture', true);
  } finally {
    el.btnStartClone.disabled = false;
  }
}

async function triggerManualCapture() {
  if (!state.activeJobId) return;
  el.btnManualStart.disabled = true;
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/start-capture`, {
      method: 'POST'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to resume capture');
    appendLog('Manual trigger confirmed — sweeping DOM & capturing assets...', 'info');
  } catch (err) {
    toast(err.message, true);
  } finally {
    el.btnManualStart.disabled = false;
  }
}

async function cancelJobById(jobId, buttonEl) {
  if (!jobId) return;
  if (buttonEl) buttonEl.disabled = true;
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Cancel failed');
    toast('Capture cancelled');
  } catch (err) {
    toast(err.message, true);
    if (buttonEl) buttonEl.disabled = false;
  }
}

async function loadHistory() {
  try {
    const res = await fetch('/api/history');
    if (!res.ok) throw new Error('History unavailable');
    const data = await res.json();
    const items = Array.isArray(data.clones) ? data.clones : [];
    state.history = items;

    const totalBytes = Number(data.totalDiskBytes || 0);
    const tempBytes = Number(data.tempBytes || 0);
    const quotaBytes = data.quotaBytes !== undefined ? Number(data.quotaBytes) : 10 * 1024 * 1024 * 1024;
    const quotaLabel = data.quotaLabel || '10 GB';
    state.storageSummary = { totalBytes, quotaBytes, quotaLabel };
    const formatted = formatStorageMB(totalBytes);
    if (el.sidebarStorageLabel) {
      el.sidebarStorageLabel.textContent =
        quotaBytes > 0 ? `${formatted} / ${quotaLabel}` : `${formatted} · Unlimited`;
    }
    if (el.sidebarTempLabel) el.sidebarTempLabel.textContent = `${formatStorageMB(tempBytes)} temp`;
    if (el.btnPurgeTemp) el.btnPurgeTemp.disabled = tempBytes === 0;
    const pct =
      quotaBytes > 0
        ? Math.min(100, Math.max(totalBytes > 0 ? 3 : 0, (totalBytes / quotaBytes) * 100))
        : Math.min(100, totalBytes > 0 ? 12 : 0);
    if (el.sidebarStorageFill) el.sidebarStorageFill.style.width = `${pct}%`;
    updateSidebarSummaryBar();

    renderHistory();
  } catch {
    state.history = [];
    if (el.sidebarStorageLabel) el.sidebarStorageLabel.textContent = '0.0 MB';
    if (el.sidebarTempLabel) el.sidebarTempLabel.textContent = '0.0 MB temp';
    updateSidebarSummaryBar();
    el.sidebarStorageFill.style.width = '0%';
    renderHistory();
  }
}

function renderHistory() {
  const query = (el.librarySearch.value || '').trim().toLowerCase();
  const filtered = state.history.filter((item) => {
    if (!query) return true;
    const hay = `${item.title || ''} ${item.domain || ''} ${item.url || ''} ${item.id || ''}`.toLowerCase();
    return hay.includes(query);
  });

  el.sidebarCount.textContent = String(state.history.length);
  el.libraryCount.textContent = String(state.history.length);

  el.sidebarList.innerHTML = '';
  if (!filtered.length) {
    el.sidebarEmpty.classList.remove('hidden');
    el.sidebarEmptyText.textContent = query ? `No matches for "${query}"` : 'No saved clones yet';
  } else {
    el.sidebarEmpty.classList.add('hidden');
    filtered.forEach((item) => {
      const jobId = item.id;
      const domain = item.domain || extractDomain(item.url);
      const sizeStr = formatStorageMB(item.diskBytes || item.totalBytes || 0);
      const row = document.createElement('div');
      row.className = `sidebar-item${state.activeJobId === jobId && state.view !== 'capture' ? ' is-selected' : ''}`;
      row.tabIndex = 0;
      row.innerHTML = `
        <div class="sidebar-item-main">
          <span class="sidebar-item-domain">${escapeHtml(domain)}</span>
          <span class="sidebar-item-meta">${escapeHtml(sizeStr)} · ${item.assetCount || 0} assets</span>
        </div>
        <button type="button" class="sidebar-item-del" data-delete-id="${escapeHtml(jobId)}" title="Delete clone" aria-label="Delete ${escapeHtml(domain)}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      `;
      row.addEventListener('click', (e) => {
        const del = e.target.closest('[data-delete-id]');
        if (del) {
          e.stopPropagation();
          deleteJob(del.dataset.deleteId);
          return;
        }
        openJob({ ...item, status: 'completed' });
      });
      el.sidebarList.appendChild(row);
    });
  }

  el.libraryGrid.innerHTML = '';
  if (!filtered.length) {
    el.libraryEmpty.classList.remove('hidden');
    el.libraryEmptyTitle.textContent = query ? 'No matching clones' : 'No saved clones yet';
    el.libraryEmptyDesc.textContent = query
      ? `No saved captures match "${query}".`
      : 'Paste a URL above or pick a sample site to start your first capture.';
  } else {
    el.libraryEmpty.classList.add('hidden');
    filtered.slice(0, 6).forEach((item) => {
      const domain = item.domain || extractDomain(item.url);
      const sizeStr = formatBytesToMB(item.diskBytes || item.totalBytes || 0);
      const assets = item.assetCount ?? 0;
      const techLabel = Array.isArray(item.detectedTech) && item.detectedTech.length > 0
        ? item.detectedTech[0]
        : 'Static + Next.js';

      const card = document.createElement('article');
      card.className = 'clone-card';
      card.tabIndex = 0;
      card.innerHTML = `
        <div class="clone-card-top">
          <div style="min-width:0">
            <div class="clone-domain">${escapeHtml(domain)}</div>
            <div class="clone-url">${escapeHtml(item.url || '')}</div>
          </div>
          <span class="status-pill" data-state="completed">
            <span class="status-dot"></span>
            <span>Ready</span>
          </span>
        </div>
        <div class="clone-meta-grid">
          <span>${escapeHtml(String(assets))} assets</span>
          <span>·</span>
          <span>${escapeHtml(sizeStr)}</span>
          <span>·</span>
          <span>${escapeHtml(techLabel)}</span>
        </div>
      `;
      card.addEventListener('click', () => openJob({ ...item, status: 'completed' }));
      el.libraryGrid.appendChild(card);
    });
  }
}

async function deleteJob(jobId) {
  if (!jobId) return;
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Delete failed');
    toast('Clone deleted from disk');
    if (state.activeJobId === jobId) {
      state.activeJobId = null;
      state.activeJob = null;
      switchView('capture');
    }
    await loadHistory();
  } catch (err) {
    toast(err.message || 'Could not delete clone', true);
  }
}

async function purgeTempStorage() {
  el.btnPurgeTemp.disabled = true;
  try {
    const res = await fetch('/api/storage/purge-temp', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Purge failed');
    toast(`Purged ${data.removedCount || 0} temp folder(s), freed ${formatBytesToMB(data.freedBytes || 0)}`);
    await loadHistory();
  } catch (err) {
    toast(err.message || 'Could not purge temp folders', true);
    el.btnPurgeTemp.disabled = false;
  }
}

async function postJobAction(endpoint, successMessage) {
  if (!state.activeJobId) return;
  try {
    const res = await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/${endpoint}`, {
      method: 'POST'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Action ${endpoint} failed`);
    toast(successMessage);
  } catch (err) {
    toast(err.message, true);
  }
}

async function copyMcpConfig() {
  try {
    let configPayload = state.mcpData?.universalJson || '';
    let mcpPathLabel = state.mcpData?.mcpServerPath || 'mcp-server.js';
    if (!configPayload) {
      const mcpRes = await fetch('/api/mcp/status').catch(() => null);
      if (mcpRes?.ok) {
        const mcpJson = await mcpRes.json();
        state.mcpData = mcpJson;
        configPayload = mcpJson.universalJson || '';
        mcpPathLabel = mcpJson.mcpServerPath || mcpPathLabel;
      }
    }
    if (!configPayload) {
      const res = await fetch('/api/system/status');
      const info = res.ok ? await res.json() : {};
      mcpPathLabel = info.mcpServerPath || mcpPathLabel;
      const serverEntry = {
        command: 'node',
        args: [mcpPathLabel],
        env: { COPYIT_DATA_DIR: info.dataDir || '' }
      };
      if (info.userDataDir) serverEntry.env.COPYIT_USER_DATA_DIR = info.userDataDir;
      configPayload = JSON.stringify({ mcpServers: { copyit: serverEntry } }, null, 2);
    }
    await copyText(configPayload, `Copied universal MCP config (${mcpPathLabel})!`);
  } catch (err) {
    toast(err?.message || 'Failed to copy MCP config', true);
  }
}

let onboardingStep = 1;
let onboardingAutoOpened = false;

function shortenBrowserName(name) {
  const s = String(name || '').trim();
  if (!s) return 'No Chromium';
  if (/chrome/i.test(s)) return 'Chrome';
  if (/edge/i.test(s)) return 'Edge';
  if (/brave/i.test(s)) return 'Brave';
  if (/chromium/i.test(s)) return 'Chromium';
  return s.split(' ')[0];
}

function updateSidebarSummaryBar() {
  const info = state.systemInfo || {};
  const found = Boolean(info.browserFound);
  const activeName = info.preferredBrowserName || info.browserName || 'No Chromium';
  const shortName = found ? shortenBrowserName(activeName) : 'No Chromium';
  const { totalBytes, quotaBytes, quotaLabel } = state.storageSummary || {};
  const usedStr = formatStorageMB(totalBytes || 0);
  const quotaStr = quotaBytes > 0 ? `${usedStr} / ${quotaLabel || '10 GB'}` : `${usedStr} / Unlimited`;

  if (el.sidebarBrowserDot) {
    el.sidebarBrowserDot.classList.toggle('is-ok', found);
    el.sidebarBrowserDot.classList.toggle('is-warn', !found);
  }
  if (el.sidebarSummaryLine) {
    el.sidebarSummaryLine.textContent = `${shortName} • ${quotaStr}`;
  }
}

function syncQuotaPillsUI(label) {
  el.obQuotaPills?.forEach((pill) => {
    pill.classList.toggle('is-active', pill.dataset.obQuota === label);
  });
  el.smQuotaPills?.forEach((pill) => {
    pill.classList.toggle('is-active', pill.dataset.quota === label);
  });
  el.cfgQuotaPills?.forEach((pill) => {
    pill.classList.toggle('is-active', pill.dataset.cfgQuota === label);
  });
}

async function selectPreferredBrowser(browserObj) {
  if (!browserObj) return;
  const saved = await saveConfigPatch(
    {
      captureEngine: {
        preferredBrowserName: browserObj.name || '',
        preferredBrowserChannel: browserObj.channel || '',
        preferredBrowserPath: browserObj.executablePath || ''
      }
    },
    `Active capture browser: ${browserObj.name}`
  );
  if (saved) {
    state.appConfig = saved;
  }
  await refreshSystemStatusForOnboarding();
}

function renderBrowserSelectors(info) {
  const list = Array.isArray(info?.detectedBrowsers) ? info.detectedBrowsers : [];
  const activeName = info?.preferredBrowserName || info?.browserName || '';
  const activeChannel = info?.browserChannel || '';

  const isSelectedBrowser = (b) => {
    if (activeName && b.name && b.name.toLowerCase() === activeName.toLowerCase()) return true;
    if (activeChannel && b.channel && b.channel.toLowerCase() === activeChannel.toLowerCase()) return true;
    return false;
  };

  if (el.obBrowsersList) {
    el.obBrowsersList.innerHTML = '';
    if (list.length === 0) {
      const emptyRow = document.createElement('div');
      emptyRow.className = 'ob-browser-row';
      emptyRow.innerHTML = `<span class="ob-browser-row-left"><strong>No Chromium Browser Detected</strong></span><span class="mono-meta">Install Chrome or Edge</span>`;
      el.obBrowsersList.appendChild(emptyRow);
    } else {
      list.forEach((b) => {
        const selected = isSelectedBrowser(b);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ob-browser-row${selected ? ' is-selected' : ''}`;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(selected));

        const left = document.createElement('span');
        left.className = 'ob-browser-row-left';
        const dot = document.createElement('span');
        dot.className = 'ob-browser-dot';
        const title = document.createElement('strong');
        title.textContent = b.name || 'Chromium';
        left.append(dot, title);

        const right = document.createElement('span');
        right.className = 'ob-browser-meta-right';
        const tag = document.createElement('span');
        tag.className = 'ob-browser-channel mono-meta';
        tag.textContent = b.channel || 'local';
        const check = document.createElement('span');
        check.className = 'ob-browser-check';
        check.textContent = selected ? '✓' : '';
        right.append(tag, check);

        btn.append(left, right);
        btn.addEventListener('click', () => selectPreferredBrowser(b));
        el.obBrowsersList.appendChild(btn);
      });
    }
  }

  if (el.sidebarBrowserPills) {
    el.sidebarBrowserPills.innerHTML = '';
    if (list.length === 0) {
      const span = document.createElement('span');
      span.className = 'mono-meta';
      span.textContent = 'No Chromium found';
      el.sidebarBrowserPills.appendChild(span);
    } else {
      list.forEach((b) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `sidebar-browser-pill${isSelectedBrowser(b) ? ' is-active' : ''}`;
        pill.textContent = shortenBrowserName(b.name);
        pill.title = b.name || '';
        pill.addEventListener('click', () => selectPreferredBrowser(b));
        el.sidebarBrowserPills.appendChild(pill);
      });
    }
  }

  if (el.cfgBrowserSelect) {
    el.cfgBrowserSelect.innerHTML = '';
    if (list.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No Chromium browser detected';
      el.cfgBrowserSelect.appendChild(opt);
    } else {
      list.forEach((b, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = `${b.name}${b.channel ? ` (${b.channel})` : ''}`;
        if (isSelectedBrowser(b)) opt.selected = true;
        el.cfgBrowserSelect.appendChild(opt);
      });
    }
  }
}

async function refreshSystemStatusForOnboarding() {
  try {
    const res = await fetch('/api/system/status');
    if (!res.ok) throw new Error('Status unavailable');
    const info = await res.json();
    state.systemInfo = info;
    if (info.config) {
      state.appConfig = info.config;
      syncQuotaPillsUI(info.config.storageQuotaLabel || '10 GB');
    }
    if (el.desktopVersionBadge && info.appVersion && updaterUiState.mode === 'idle') {
      el.desktopVersionBadge.textContent = `v${info.appVersion}`;
    }
    if (el.cfgVersionBadge && info.appVersion) {
      el.cfgVersionBadge.textContent = `v${info.appVersion}`;
    }
    if (el.obDataDir && info.dataDir) {
      el.obDataDir.textContent = info.dataDir;
    }
    if (el.cfgWorkspaceDirText && info.dataDir) {
      el.cfgWorkspaceDirText.textContent = info.dataDir;
    }

    updateSidebarSummaryBar();
    renderBrowserSelectors(info);

    // Persistent userData/config.json check: never re-triggers across app updates once completed
    if (window.copyitDesktop?.isDesktop && !info.onboardingCompleted && !onboardingAutoOpened) {
      onboardingAutoOpened = true;
      openOnboarding();
    }
  } catch {}
}

function setOnboardingStep(step) {
  onboardingStep = Math.max(1, Math.min(3, Number(step) || 1));
  if (el.obStepNum) el.obStepNum.textContent = String(onboardingStep);
  el.obStep1?.classList.toggle('hidden', onboardingStep !== 1);
  el.obStep2?.classList.toggle('hidden', onboardingStep !== 2);
  el.obStep3?.classList.toggle('hidden', onboardingStep !== 3);
  el.btnObPrev?.classList.toggle('hidden', onboardingStep === 1);
  el.btnObNext?.classList.toggle('hidden', onboardingStep === 3);
  el.btnObLaunch?.classList.toggle('hidden', onboardingStep !== 3);

  el.obStepDots.forEach((dot) => {
    const n = Number(dot.dataset.obDot);
    dot.classList.toggle('is-active', n === onboardingStep);
    dot.classList.toggle('is-done', n < onboardingStep);
  });

  if (onboardingStep === 1 || onboardingStep === 2) {
    refreshSystemStatusForOnboarding();
  } else if (onboardingStep === 3) {
    loadMcpCenter();
  }
}

function openOnboarding() {
  if (!el.onboardingModal) return;
  loadMcpCenter();
  setOnboardingStep(1);
  el.onboardingModal.classList.remove('hidden');
  el.onboardingModal.setAttribute('aria-hidden', 'false');
}

async function closeOnboarding(markDone = true) {
  if (!el.onboardingModal) return;
  el.onboardingModal.classList.add('hidden');
  el.onboardingModal.setAttribute('aria-hidden', 'true');
  if (markDone) {
    try {
      const selectedPill = Array.from(el.obQuotaPills || []).find((p) => p.classList.contains('is-active'));
      const quotaLabel = selectedPill?.dataset?.obQuota || state.appConfig?.storageQuotaLabel || '10 GB';
      await fetch('/api/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storageQuotaLabel: quotaLabel })
      });
      await Promise.all([refreshSystemStatusForOnboarding(), loadHistory()]);
    } catch {}
  }
}

function activateSettingsTab(tabKey) {
  const target = tabKey || 'analytics';
  el.settingsTabs?.forEach((btn) => {
    const active = btn.dataset.settingsTab === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  el.settingsPanels?.forEach((panel) => {
    panel.classList.toggle('is-active', panel.dataset.settingsPanel === target);
  });
  if (target === 'analytics') {
    loadAnalytics();
    loadStorageManager();
  } else if (target === 'preferences') {
    loadSettingsConfig();
  } else if (target === 'mcp') {
    loadMcpCenter();
  }
}

function animateMetricCounter(elNode, targetValue, formatter = (v) => String(Math.round(v))) {
  if (!elNode) return;
  const end = Number(targetValue) || 0;
  const duration = 520;
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    elNode.textContent = formatter(end * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function loadAnalytics() {
  try {
    const res = await fetch('/api/analytics');
    if (!res.ok) return;
    const data = await res.json();

    animateMetricCounter(el.anTotalSites, data.totalSitesCloned || 0, (v) => String(Math.round(v)));
    animateMetricCounter(el.anTotalSkills, data.totalSkillsGenerated || 0, (v) => String(Math.round(v)));
    animateMetricCounter(el.anTokensSaved, data.estimatedTokensSaved || 0, (v) => {
      const n = Math.round(v);
      return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
    });
    animateMetricCounter(el.anAvgTime, (Number(data.avgCaptureMs || 0) / 1000), (v) => `${v.toFixed(1)}s`);

    const samples = Array.isArray(data.captureSamples) ? data.captureSamples : [];
    if (el.anSampleCount) {
      el.anSampleCount.textContent = `${samples.length} capture${samples.length === 1 ? '' : 's'}`;
    }
    if (el.analyticsSparkline) {
      el.analyticsSparkline.innerHTML = '';
      if (samples.length === 0) {
        for (let i = 0; i < 8; i++) {
          const col = document.createElement('div');
          col.className = 'spark-bar-col';
          const bar = document.createElement('div');
          bar.className = 'spark-bar';
          bar.style.height = '12%';
          col.appendChild(bar);
          el.analyticsSparkline.appendChild(col);
        }
      } else {
        const maxVal = Math.max(1, ...samples.map((s) => Number(s.tokensSaved || 1)));
        samples.forEach((s, idx) => {
          const col = document.createElement('div');
          col.className = 'spark-bar-col';

          const tip = document.createElement('div');
          tip.className = 'spark-tooltip';
          const dt = s.createdAt ? new Date(s.createdAt).toLocaleDateString() : 'Recent';
          const toks = Number(s.tokensSaved || 0).toLocaleString();
          tip.textContent = `${s.domain || 'site'} · ${dt} · ~${toks} tokens`;

          const bar = document.createElement('div');
          bar.className = `spark-bar${idx === samples.length - 1 ? ' is-accent' : ''}`;
          const pct = Math.max(14, Math.round((Number(s.tokensSaved || 0) / maxVal) * 100));
          bar.style.height = `${pct}%`;

          col.append(tip, bar);
          el.analyticsSparkline.appendChild(col);
        });
      }
    }

    const fb = data.formatBreakdown || {};
    const totalFmt = Math.max(1, Number(fb.staticBytes || 0) + Number(fb.nextBytes || 0) + Number(fb.skillBytes || 0));
    if (el.anTotalFootprint) {
      el.anTotalFootprint.textContent = formatStorageMB(Number(fb.staticBytes || 0) + Number(fb.nextBytes || 0) + Number(fb.assetsBytes || 0));
    }
    if (el.anBarStatic) el.anBarStatic.style.width = `${Math.max(fb.staticBytes > 0 ? 4 : 0, Math.round((Number(fb.staticBytes || 0) / totalFmt) * 100))}%`;
    if (el.anBarNext) el.anBarNext.style.width = `${Math.max(fb.nextBytes > 0 ? 4 : 0, Math.round((Number(fb.nextBytes || 0) / totalFmt) * 100))}%`;
    if (el.anBarSkill) el.anBarSkill.style.width = `${Math.max(fb.skillBytes > 0 ? 4 : 0, Math.round((Number(fb.skillBytes || 0) / totalFmt) * 100))}%`;

    if (el.anValStatic) el.anValStatic.textContent = formatStorageMB(fb.staticBytes || 0);
    if (el.anValNext) el.anValNext.textContent = formatStorageMB(fb.nextBytes || 0);
    if (el.anValSkill) {
      const kb = Math.round((Number(fb.skillBytes || 0) / 1024) * 10) / 10;
      el.anValSkill.textContent = `${kb} KB`;
    }
  } catch {}
}

async function loadStorageManager() {
  try {
    const res = await fetch('/api/storage');
    if (!res.ok) return;
    const data = await res.json();

    const total = Number(data.totalDiskBytes || 0);
    const quotaBytes = Number(data.quotaBytes || 0);
    const quotaLabel = data.quotaLabel || '10 GB';

    if (el.smUsedQuota) {
      el.smUsedQuota.textContent = quotaBytes > 0 ? `${formatStorageMB(total)} / ${quotaLabel}` : `${formatStorageMB(total)} / Unlimited`;
    }

    const bd = data.breakdown || {};
    const bdTotal = Math.max(1, Number(bd.staticBytes || 0) + Number(bd.nextBytes || 0) + Number(bd.assetsBytes || 0));
    if (el.smSegStatic) el.smSegStatic.style.width = `${Math.round((Number(bd.staticBytes || 0) / bdTotal) * 100)}%`;
    if (el.smSegNext) el.smSegNext.style.width = `${Math.round((Number(bd.nextBytes || 0) / bdTotal) * 100)}%`;
    if (el.smSegAssets) el.smSegAssets.style.width = `${Math.round((Number(bd.assetsBytes || 0) / bdTotal) * 100)}%`;

    syncQuotaPillsUI(quotaLabel);
    if (el.optAutoCleanup) el.optAutoCleanup.checked = Boolean(data.autoCleanupEnabled);
    if (el.optCleanupThreshold) el.optCleanupThreshold.value = String(data.autoCleanupThresholdPct || 90);
    if (el.smThresholdLabel) el.smThresholdLabel.textContent = `${data.autoCleanupThresholdPct || 90}%`;

    if (el.storageClonesList) {
      el.storageClonesList.innerHTML = '';
      const clones = Array.isArray(data.clones) ? data.clones : [];
      if (clones.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'storage-clone-row';
        empty.innerHTML = `<div class="storage-clone-meta"><div class="storage-clone-title">No local clones stored yet</div><div class="storage-clone-sub">Captured websites will appear here with per-project breakdowns.</div></div>`;
        el.storageClonesList.appendChild(empty);
        return;
      }

      clones.forEach((c) => {
        const row = document.createElement('div');
        row.className = 'storage-clone-row';

        const meta = document.createElement('div');
        meta.className = 'storage-clone-meta';
        const title = document.createElement('div');
        title.className = 'storage-clone-title';
        title.textContent = c.domain || c.title || c.id;
        const sub = document.createElement('div');
        sub.className = 'storage-clone-sub';
        const b = c.breakdown || {};
        const dt = c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '';
        sub.textContent = `${formatStorageMB(c.diskBytes || 0)} total · Static ${formatStorageMB(b.staticBytes || 0)} · Next.js ${formatStorageMB(b.nextBytes || 0)} · Assets ${formatStorageMB(b.assetsBytes || 0)}${dt ? ` · ${dt}` : ''}`;
        meta.append(title, sub);

        const actions = document.createElement('div');
        actions.className = 'storage-clone-actions';

        const btnOpen = document.createElement('button');
        btnOpen.type = 'button';
        btnOpen.className = 'btn btn-secondary btn-sm';
        btnOpen.textContent = 'Open Folder';
        btnOpen.addEventListener('click', async () => {
          const r = await fetch(`/api/jobs/${encodeURIComponent(c.id)}/open-folder`, { method: 'POST' });
          if (r.ok) toast(`Opened ${c.domain || c.id} folder`);
          else toast('Could not open folder', true);
        });

        const btnRegen = document.createElement('button');
        btnRegen.type = 'button';
        btnRegen.className = 'btn btn-secondary btn-sm';
        btnRegen.textContent = 'Re-generate SKILL.md';
        btnRegen.addEventListener('click', async () => {
          btnRegen.disabled = true;
          btnRegen.textContent = 'Regenerating...';
          try {
            const r = await fetch(`/api/jobs/${encodeURIComponent(c.id)}/regenerate-skill`, { method: 'POST' });
            const out = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(out.error || 'Failed');
            toast(`Regenerated SKILL.md for ${c.domain || c.id}`);
            loadAnalytics();
            loadStorageManager();
          } catch (err) {
            toast(err.message, true);
          } finally {
            btnRegen.disabled = false;
            btnRegen.textContent = 'Re-generate SKILL.md';
          }
        });

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-ghost btn-sm';
        btnDel.textContent = 'Delete';
        btnDel.addEventListener('click', async () => {
          const r = await fetch(`/api/jobs/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
          if (r.ok) {
            toast(`Deleted ${c.domain || c.id}`);
            if (state.activeJobId === c.id) state.activeJobId = null;
            await Promise.all([loadHistory(), loadStorageManager(), loadAnalytics()]);
          } else {
            toast('Delete failed', true);
          }
        });

        actions.append(btnOpen, btnRegen, btnDel);
        row.append(meta, actions);
        el.storageClonesList.appendChild(row);
      });
    }
  } catch {}
}

async function saveConfigPatch(patch, notifyMsg = '') {
  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (res.ok && data.config) {
      state.appConfig = data.config;
      if (notifyMsg) toast(notifyMsg);
    }
    return data.config;
  } catch {
    return null;
  }
}

async function loadSettingsConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return;
    const { config } = await res.json();
    if (!config) return;
    state.appConfig = config;

    if (el.cfgViewportSize) {
      const vp = `${config.captureEngine?.viewportWidth || 1440}x${config.captureEngine?.viewportHeight || 900}`;
      const hasOption = Array.from(el.cfgViewportSize.options).some((o) => o.value === vp);
      el.cfgViewportSize.value = hasOption ? vp : '1440x900';
    }
    if (el.cfgShadowDom) el.cfgShadowDom.checked = config.captureEngine?.shadowDomDeepCapture !== false;
    if (el.cfgAutoUpdate) el.cfgAutoUpdate.checked = config.updates?.autoCheckOnLaunch !== false;
    if (el.cfgWorkspaceDirText && config.defaultWorkspaceDir) {
      el.cfgWorkspaceDirText.textContent = config.defaultWorkspaceDir;
    }
    if (el.cfgVersionBadge) {
      const v = updaterUiState.baseVersion || state.systemInfo?.appVersion || '1.3.5';
      el.cfgVersionBadge.textContent = `v${v}`;
    }
    syncQuotaPillsUI(config.storageQuotaLabel || '10 GB');
    if (state.systemInfo) renderBrowserSelectors(state.systemInfo);
  } catch {}
}

function renderUniversalMcpJson() {
  const jsonText = state.mcpData?.universalJson || '';
  if (!jsonText) return;
  [el.mcpJsonPreview, el.obMcpJsonPreview].forEach((preEl) => {
    if (!preEl) return;
    preEl.innerHTML = '';
    const code = document.createElement('code');
    code.textContent = jsonText;
    preEl.appendChild(code);
  });
}

async function loadMcpCenter() {
  try {
    const res = await fetch('/api/mcp/status');
    if (!res.ok) return;
    const data = await res.json();
    state.mcpData = data;

    if (el.mcpPidBadge) el.mcpPidBadge.textContent = `PID ${data.pid || '--'} · up ${data.uptimeSeconds || 0}s`;
    if (el.mcpScriptPath) el.mcpScriptPath.textContent = data.mcpServerPath || 'mcp-server.js';
    renderUniversalMcpJson();

    const tools = Array.isArray(data.tools) ? data.tools : [];
    if (el.mcpToolsHeading) el.mcpToolsHeading.textContent = `Exposed Tools (${tools.length})`;
    if (el.mcpToolsList) {
      el.mcpToolsList.innerHTML = '';
      tools.forEach((tool) => {
        const card = document.createElement('div');
        card.className = 'mcp-tool-card';

        const head = document.createElement('div');
        head.className = 'mcp-tool-head';
        const info = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'mcp-tool-name';
        name.textContent = tool.name;
        const desc = document.createElement('div');
        desc.className = 'mcp-tool-desc';
        desc.textContent = tool.summary;
        info.append(name, desc);

        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.className = 'matte-switch';
        toggle.checked = tool.enabled !== false;
        toggle.setAttribute('aria-label', `Enable ${tool.name} MCP tool`);
        toggle.addEventListener('click', (e) => e.stopPropagation());
        toggle.addEventListener('change', async () => {
          await saveConfigPatch(
            { mcp: { enabledTools: { [tool.name]: toggle.checked } } },
            `MCP tool "${tool.name}" ${toggle.checked ? 'enabled' : 'disabled'}`
          );
        });

        head.append(info, toggle);
        const schemaBox = document.createElement('div');
        schemaBox.className = 'mcp-tool-schema hidden';
        schemaBox.textContent = `Input schema: ${tool.inputSchema}`;
        head.addEventListener('click', () => schemaBox.classList.toggle('hidden'));

        card.append(head, schemaBox);
        el.mcpToolsList.appendChild(card);
      });
    }
  } catch {}
}

function refreshAllSettingsPanels() {
  loadAnalytics();
  loadStorageManager();
  loadSettingsConfig();
  loadMcpCenter();
}

const updaterUiState = {
  mode: 'idle', // 'idle' | 'available' | 'downloading' | 'downloaded'
  baseVersion: '',
  nextVersion: ''
};

function applyUpdaterStatus(payload) {
  const badge = el.desktopVersionBadge;
  if (!badge || !payload) return;

  if (payload.state === 'available') {
    updaterUiState.mode = 'available';
    updaterUiState.nextVersion = payload.version || '';
    badge.classList.remove('is-downloading', 'is-update-ready');
    badge.classList.add('is-update-available');
    badge.disabled = false;
    badge.textContent = `Update v${updaterUiState.nextVersion || 'New'}`;
    badge.title = `Click to download CopyIt v${updaterUiState.nextVersion}`;
    toast(`Update v${updaterUiState.nextVersion} available — click top-left badge to install.`);
  } else if (payload.state === 'downloading') {
    updaterUiState.mode = 'downloading';
    const pct = Math.max(0, Math.min(100, Number(payload.percent) || 0));
    badge.classList.remove('is-update-available', 'is-update-ready');
    badge.classList.add('is-downloading');
    badge.disabled = true;
    badge.textContent = `Downloading ${pct}%`;
    badge.title = `Downloading update: ${pct}%`;
  } else if (payload.state === 'downloaded') {
    updaterUiState.mode = 'downloaded';
    updaterUiState.nextVersion = payload.version || updaterUiState.nextVersion;
    badge.classList.remove('is-update-available', 'is-downloading');
    badge.classList.add('is-update-ready');
    badge.disabled = false;
    badge.textContent = `Restarting v${updaterUiState.nextVersion}...`;
    badge.title = 'Click to restart and install update';
    toast(`Update v${updaterUiState.nextVersion} ready — restarting to install...`);
    setTimeout(() => {
      window.copyitDesktop?.quitAndInstall?.();
    }, 800);
  } else if (payload.state === 'not-available') {
    if (updaterUiState.mode !== 'idle') {
      updaterUiState.mode = 'idle';
      badge.classList.remove('is-update-available', 'is-downloading', 'is-update-ready');
      badge.disabled = false;
      if (updaterUiState.baseVersion) badge.textContent = `v${updaterUiState.baseVersion}`;
    }
  } else if (payload.state === 'error') {
    badge.classList.remove('is-downloading');
    badge.disabled = false;
    if (updaterUiState.mode === 'downloading') {
      updaterUiState.mode = 'available';
      badge.classList.add('is-update-available');
      badge.textContent = `Update v${updaterUiState.nextVersion || 'Retry'}`;
    }
    if (payload.manual && payload.message) {
      toast(`Update check failed: ${payload.message}`, true);
    }
  }
}

function initDesktopShell() {
  const desktop = window.copyitDesktop;
  if (!desktop || !desktop.isDesktop) return;

  document.body.classList.add('is-desktop');
  el.desktopTitlebar?.classList.remove('hidden');

  desktop.getVersion?.().then((v) => {
    if (v) {
      updaterUiState.baseVersion = v;
      if (el.desktopVersionBadge && updaterUiState.mode === 'idle') {
        el.desktopVersionBadge.textContent = `v${v}`;
      }
    }
  }).catch(() => {});

  desktop.onUpdateStatus?.(applyUpdaterStatus);

  el.desktopVersionBadge?.addEventListener('click', () => {
    if (updaterUiState.mode === 'available') {
      applyUpdaterStatus({ state: 'downloading', percent: 0 });
      desktop.downloadUpdate?.();
    } else if (updaterUiState.mode === 'downloaded') {
      desktop.quitAndInstall?.();
    } else if (updaterUiState.mode === 'idle') {
      toast('Checking GitHub Releases for updates...');
      desktop.checkForUpdates?.();
    }
  });

  el.btnWinMin?.addEventListener('click', () => desktop.minimize?.());
  el.btnWinMax?.addEventListener('click', () => desktop.maximizeToggle?.());
  el.btnWinClose?.addEventListener('click', () => desktop.close?.());

  if (el.btnObChangeFolder) {
    el.btnObChangeFolder.addEventListener('click', async () => {
      const res = await desktop.pickFolder?.();
      if (res && !res.canceled && res.dataDir) {
        if (el.obDataDir) el.obDataDir.textContent = res.dataDir;
        if (el.cfgWorkspaceDirText) el.cfgWorkspaceDirText.textContent = res.dataDir;
        toast(`Save folder updated to ${res.dataDir}`);
        loadHistory();
      }
    });
  }
}


function init() {
  initTheme();
  el.btnThemeToggle?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  const toggleSidebarCollapse = () => {
    const collapsed = el.appShell.classList.toggle('is-sidebar-collapsed');
    el.btnToggleSidebar.setAttribute('aria-expanded', String(!collapsed));
  };
  el.btnToggleSidebar.addEventListener('click', toggleSidebarCollapse);

  el.btnSidebarDrawerToggle?.addEventListener('click', () => {
    if (!el.sidebarFooter) return;
    const isExpanded = el.sidebarFooter.classList.toggle('is-expanded');
    el.sidebarFooter.classList.toggle('is-collapsed', !isExpanded);
    el.btnSidebarDrawerToggle.setAttribute('aria-expanded', String(isExpanded));
  });

  el.railCapture?.addEventListener('click', () => switchView('capture'));
  el.railInspector?.addEventListener('click', () => {
    if (state.activeJobId) {
      switchView('complete');
    } else if (state.history.length > 0) {
      openJob({ ...state.history[0], status: 'completed' });
    } else {
      toast('Select or capture a clone to inspect', true);
    }
  });
  el.railStudio?.addEventListener('click', () => {
    if (state.activeJobId) {
      openSkillStudio();
    } else if (state.history.length > 0) {
      openJob({ ...state.history[0], status: 'completed' });
      openSkillStudio();
    } else {
      toast('Select or capture a clone to open Skill Studio', true);
    }
  });
  el.railSettings?.addEventListener('click', () => switchView('settings'));
  el.btnOpenMcpDrawer?.addEventListener('click', () => {
    switchView('settings');
    activateSettingsTab('mcp');
  });

  el.btnBrandHome.addEventListener('click', () => switchView('capture'));
  el.btnBackCapture.addEventListener('click', () => switchView('capture'));

  el.btnSidebarNew.addEventListener('click', () => {
    switchView('capture');
    el.urlInput.focus();
  });

  el.sidebarActiveJob.addEventListener('click', () => {
    if (state.runningJobId) {
      switchView('generating');
    }
  });

  el.captureForm.addEventListener('submit', (e) => {
    e.preventDefault();
    startClone();
  });

  el.urlInput.addEventListener('input', () => {
    el.btnClearUrl.classList.toggle('hidden', !el.urlInput.value);
  });

  el.btnClearUrl.addEventListener('click', () => {
    el.urlInput.value = '';
    el.btnClearUrl.classList.add('hidden');
    el.urlInput.focus();
  });

  if (el.presetSelect) {
    el.presetSelect.addEventListener('change', () => selectPreset(el.presetSelect.value, true));
  }

  if (el.btnPresetDropdown) {
    el.btnPresetDropdown.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePresetDropdown();
    });
  }

  el.presetOptions?.forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      const presetKey = opt.dataset.preset;
      selectPreset(presetKey, true);
      if (el.presetSelect) {
        el.presetSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      togglePresetDropdown(false);
    });
  });

  document.addEventListener('click', (e) => {
    if (el.presetDropdown && !el.presetDropdown.contains(e.target)) {
      togglePresetDropdown(false);
    }
  });

  el.depthPills.forEach((pill) => {
    pill.addEventListener('click', () => selectCrawlMode(pill.dataset.crawlMode));
  });

  if (el.optMaxPages) {
    el.optMaxPages.addEventListener('change', () => {
      const clamped = Math.max(2, Math.min(500, Number(el.optMaxPages.value) || 100));
      el.optMaxPages.value = String(clamped);
      state.maxPagesCap = clamped;
      updateAdvancedSummary();
    });
  }

  if (el.btnCopyMcp) {
    el.btnCopyMcp.addEventListener('click', copyMcpConfig);
  }

  el.sampleChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      el.urlInput.value = chip.dataset.url;
      el.btnClearUrl.classList.remove('hidden');
      if (chip.dataset.preset) selectPreset(chip.dataset.preset, true);
      el.urlInput.focus();
    });
  });

  el.btnAdvancedToggle.addEventListener('click', toggleAdvancedPanel);
  el.optHeadful.addEventListener('change', updateAdvancedSummary);
  el.optManualTrigger.addEventListener('change', updateAdvancedSummary);
  el.optSnapshotDom.addEventListener('change', updateAdvancedSummary);
  el.pacingBtns.forEach((btn) => {
    btn.addEventListener('click', () => selectPacing(btn.dataset.pacing, true));
  });

  el.librarySearch.addEventListener('input', renderHistory);
  el.btnRefreshHistory.addEventListener('click', loadHistory);
  el.btnPurgeTemp.addEventListener('click', purgeTempStorage);

  el.btnManualStart.addEventListener('click', triggerManualCapture);
  el.btnFocusBrowser.addEventListener('click', () => postJobAction('focus-browser', 'Brought Chromium window to front'));
  el.btnCancelJob.addEventListener('click', () => cancelJobById(state.activeJobId, el.btnCancelJob));
  el.btnCancelBlocking.addEventListener('click', () => cancelJobById(state.blockingJobId, el.btnCancelBlocking));

  el.btnReclone.addEventListener('click', () => {
    const targetUrl = state.activeJob?.url || state.activeJob?.targetUrl;
    if (targetUrl) {
      startClone(targetUrl);
    }
  });
  el.btnDeleteComplete.addEventListener('click', () => deleteJob(state.activeJobId));

  el.actFolder.addEventListener('click', () => postJobAction('open-folder', 'Opened clone folder'));
  el.actEditor.addEventListener('click', () => postJobAction('open-editor', 'Launched VS Code'));

  el.btnCopyLogs.addEventListener('click', () => copyText(el.terminalLog.innerText, 'Copied terminal logs'));
  el.btnCopyCompLogs.addEventListener('click', () => copyText(el.compTerminalLog.innerText, 'Copied capture logs'));
  el.btnModalCopyLogs.addEventListener('click', () => copyText(el.compTerminalLog.innerText, 'Copied capture logs'));
  el.btnClearLogs.addEventListener('click', clearLogs);

  el.btnToggleAllColors.addEventListener('click', () => {
    state.showAllColors = !state.showAllColors;
    renderColorSwatches();
  });

  const handleCopySkill = () => {
    if (!state.skillMarkdown) {
      toast('SKILL.md is not loaded yet', true);
      return;
    }
    copyText(state.skillMarkdown, 'Copied! Paste into Claude Code / Antigravity / Cursor');
  };

  el.btnCopySkill.addEventListener('click', handleCopySkill);
  el.btnStudioCopy.addEventListener('click', handleCopySkill);

  el.btnReviewSkill.addEventListener('click', () => openSkillStudio());
  el.btnNavStudio.addEventListener('click', () => openSkillStudio());
  el.btnNavInspector.addEventListener('click', () => switchView('complete'));
  el.btnStudioBack.addEventListener('click', () => switchView('complete'));

  el.studioModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => setStudioMode(btn.dataset.studioMode));
  });

  el.studioEditor.addEventListener('input', () => {
    state.skillMarkdown = el.studioEditor.value;
    updateStudioEditorStats(state.skillMarkdown);
    updateStudioDirtyState();
    renderStudioMarkdown(state.skillMarkdown);
    renderStudioVisualStrip(state.skillMarkdown);
  });

  el.btnStudioSave.addEventListener('click', saveStudioSkill);
  el.btnStudioReset.addEventListener('click', resetStudioSkill);
  el.btnStudioFullscreen?.addEventListener('click', () => setStudioFullscreen(!state.studioFullscreen));

  el.btnOpenLogsModal.addEventListener('click', openLogsModal);
  el.btnCloseLogsModal.addEventListener('click', closeLogsModal);
  el.logsModal.addEventListener('click', (e) => {
    if (e.target === el.logsModal) closeLogsModal();
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      el.appShell.classList.remove('is-sidebar-collapsed');
      el.btnToggleSidebar.setAttribute('aria-expanded', 'true');
      el.librarySearch.focus();
      el.librarySearch.select();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      switchView('capture');
      el.urlInput.focus();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && state.view === 'studio') {
      e.preventDefault();
      if (state.skillDirty && !state.skillSaving) {
        saveStudioSkill();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (el.presetDropdown?.classList.contains('is-open')) {
        togglePresetDropdown(false);
        el.btnPresetDropdown?.focus();
        return;
      }
      if (el.onboardingModal && !el.onboardingModal.classList.contains('hidden')) {
        closeOnboarding(false);
        return;
      }
      if (state.studioFullscreen) {
        setStudioFullscreen(false);
        return;
      }
      closeLogsModal();
      return;
    }
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    e.preventDefault();
    el.librarySearch.focus();
  });

  el.btnReplayOnboarding?.addEventListener('click', openOnboarding);
  el.btnObNext?.addEventListener('click', () => setOnboardingStep(onboardingStep + 1));
  el.btnObPrev?.addEventListener('click', () => setOnboardingStep(onboardingStep - 1));
  el.btnObSkip?.addEventListener('click', () => closeOnboarding(true));
  el.btnObLaunch?.addEventListener('click', () => closeOnboarding(true));
  el.onboardingModal?.addEventListener('click', (e) => {
    if (e.target === el.onboardingModal) closeOnboarding(false);
  });

  el.obQuotaPills?.forEach((pill) => {
    pill.addEventListener('click', async () => {
      const quotaLabel = pill.dataset.obQuota;
      syncQuotaPillsUI(quotaLabel);
      await saveConfigPatch({ storageQuotaLabel: quotaLabel }, `Storage quota set to ${quotaLabel}`);
      loadHistory();
    });
  });

  el.btnObCopyMcp?.addEventListener('click', copyMcpConfig);

  // Settings Tab Switching & Smooth Accordion Toggles
  el.settingsTabs?.forEach((tab) => {
    tab.addEventListener('click', () => activateSettingsTab(tab.dataset.settingsTab));
  });

  document.querySelectorAll('.accordion-header').forEach((hdr) => {
    const toggleAcc = () => {
      const card = hdr.closest('.accordion-card');
      if (!card) return;
      const open = card.classList.toggle('is-open');
      hdr.setAttribute('aria-expanded', String(open));
    };
    hdr.addEventListener('click', toggleAcc);
    hdr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleAcc();
      }
    });
  });

  el.btnRefreshAnalytics?.addEventListener('click', () => {
    loadAnalytics();
    loadStorageManager();
    toast('Analytics & storage metrics refreshed');
  });

  el.smQuotaPills?.forEach((pill) => {
    pill.addEventListener('click', async () => {
      const quotaLabel = pill.dataset.quota;
      await saveConfigPatch({ storageQuotaLabel: quotaLabel }, `Storage quota updated to ${quotaLabel}`);
      await Promise.all([loadStorageManager(), loadHistory()]);
    });
  });

  el.optAutoCleanup?.addEventListener('change', async () => {
    await saveConfigPatch(
      { autoCleanupEnabled: el.optAutoCleanup.checked },
      `Auto-cleanup ${el.optAutoCleanup.checked ? 'enabled' : 'disabled'}`
    );
  });

  el.optCleanupThreshold?.addEventListener('input', () => {
    if (el.smThresholdLabel) el.smThresholdLabel.textContent = `${el.optCleanupThreshold.value}%`;
  });
  el.optCleanupThreshold?.addEventListener('change', async () => {
    await saveConfigPatch({ autoCleanupThresholdPct: Number(el.optCleanupThreshold.value) || 90 });
  });

  // Editorial Settings persistence
  el.cfgBrowserSelect?.addEventListener('change', async () => {
    const idx = Number(el.cfgBrowserSelect.value);
    const list = state.systemInfo?.detectedBrowsers || [];
    if (Number.isFinite(idx) && list[idx]) {
      await selectPreferredBrowser(list[idx]);
    }
  });
  el.cfgViewportSize?.addEventListener('change', () => {
    const [w, h] = String(el.cfgViewportSize.value || '1440x900').split('x').map(Number);
    saveConfigPatch({ captureEngine: { viewportWidth: w || 1440, viewportHeight: h || 900 } }, 'Viewport preset saved');
  });
  el.cfgShadowDom?.addEventListener('change', () =>
    saveConfigPatch({ captureEngine: { shadowDomDeepCapture: el.cfgShadowDom.checked } }, 'Shadow DOM mode saved')
  );
  el.cfgQuotaPills?.forEach((pill) => {
    pill.addEventListener('click', async () => {
      const quotaLabel = pill.dataset.cfgQuota;
      syncQuotaPillsUI(quotaLabel);
      await saveConfigPatch({ storageQuotaLabel: quotaLabel }, `Storage quota updated to ${quotaLabel}`);
      await Promise.all([loadStorageManager(), loadHistory()]);
    });
  });
  el.btnCfgOpenStorage?.addEventListener('click', () => {
    activateSettingsTab('analytics');
    const smCard = document.getElementById('storage-manager-card');
    if (smCard) {
      smCard.classList.add('is-open');
      smCard.querySelector('.accordion-header')?.setAttribute('aria-expanded', 'true');
      smCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  el.cfgAutoUpdate?.addEventListener('change', () =>
    saveConfigPatch({ updates: { autoCheckOnLaunch: el.cfgAutoUpdate.checked } }, 'Auto-update setting saved')
  );
  el.btnCfgChangeFolder?.addEventListener('click', async () => {
    if (window.copyitDesktop?.pickFolder) {
      const res = await window.copyitDesktop.pickFolder();
      if (res && !res.canceled && res.dataDir) {
        if (el.cfgWorkspaceDirText) el.cfgWorkspaceDirText.textContent = res.dataDir;
        toast(`Workspace moved to ${res.dataDir}`);
        loadHistory();
        loadStorageManager();
      }
    } else {
      toast('Folder picker requires the CopyIt Desktop app', true);
    }
  });
  el.btnCfgCheckUpdates?.addEventListener('click', () => {
    if (window.copyitDesktop?.checkForUpdates) {
      toast('Checking for updates...');
      window.copyitDesktop.checkForUpdates();
    } else {
      toast('Updates are managed in the CopyIt Desktop app', true);
    }
  });
  el.btnCfgResetOnboarding?.addEventListener('click', async () => {
    await fetch('/api/onboarding/reset', { method: 'POST' }).catch(() => {});
    openOnboarding();
  });

  // Unified MCP Configuration
  el.btnMcpCopyJson?.addEventListener('click', copyMcpConfig);

  el.btnMcpTestHandshake?.addEventListener('click', async () => {
    if (!el.btnMcpTestHandshake) return;
    el.btnMcpTestHandshake.disabled = true;
    if (el.mcpLatencyBadge) {
      el.mcpLatencyBadge.textContent = 'stdio • pinging...';
    }
    el.btnMcpTestHandshake.classList.remove('is-ok');
    try {
      const r = await fetch('/api/mcp/test', { method: 'POST' });
      const res = await r.json();
      if (!r.ok || !res.ok) throw new Error(res.error || 'Handshake failed');
      if (el.mcpLatencyBadge) {
        el.mcpLatencyBadge.textContent = `stdio • ready • ${res.latencyMs} ms`;
      }
      el.btnMcpTestHandshake.classList.add('is-ok');
      toast(`MCP Handshake verified in ${res.latencyMs} ms (${res.toolsCount} tools)`);
    } catch (err) {
      if (el.mcpLatencyBadge) el.mcpLatencyBadge.textContent = 'stdio • failed • Retry';
      toast(`MCP handshake error: ${err.message}`, true);
    } finally {
      el.btnMcpTestHandshake.disabled = false;
    }
  });

  initDesktopShell();
  refreshSystemStatusForOnboarding();
  updateAdvancedSummary();
  loadHistory();

  // Reconnect if a capture job is currently running when page loads
  fetch('/api/queue')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data?.activeJob) {
        el.urlInput.value = data.activeJob.targetUrl || '';
        el.btnClearUrl.classList.toggle('hidden', !el.urlInput.value);
        openJob(data.activeJob);
      }
    })
    .catch(() => {});
}

init();
