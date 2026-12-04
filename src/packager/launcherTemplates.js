import fsp from 'node:fs/promises';
import path from 'node:path';
import { EXT_TO_MIME } from '../utils/mimeTypes.js';

/**
 * Generates standalone zero-dependency local HTTP launchers inside the cloned site
 * so WebGL, ES Modules, WASM, and Fetch work immediately without file:// CORS errors.
 * Auto-increments port on EADDRINUSE (4173 -> 4174 -> 4175...) and enforces strict
 * 404 responses for missing asset/module files (never returning text/html for .js/.wasm).
 */
export async function writeOfflineLaunchers({ siteDir, originalUrl }) {
  const cloneDir = path.join(siteDir, '_clone');
  await fsp.mkdir(cloneDir, { recursive: true });

  const serveScript = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_PORT = Number(process.env.PORT || 4173);
const MAX_PORT_ATTEMPTS = 50;
const MIME = ${JSON.stringify(EXT_TO_MIME, null, 2)};

const manifestLookup = (() => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, '_clone', 'manifest.json'), 'utf8'));
    const byBasename = new Map();
    const counts = new Map();
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v !== 'string') continue;
      const base = path.posix.basename(k.split('?')[0]);
      if (!base) continue;
      counts.set(base, (counts.get(base) || 0) + 1);
      if (!byBasename.has(base)) byBasename.set(base, v);
    }
    for (const [base, count] of counts.entries()) {
      if (count > 1) byBasename.delete(base);
    }
    return { map: raw, byBasename };
  } catch {
    return null;
  }
})();

function lookupManifestFile(reqPath) {
  if (!manifestLookup) return null;
  const clean = reqPath.split('?')[0];
  const candidates = [clean, clean.replace(/^\\/+/, '')];
  const assetsMatch = clean.match(/^\\/_assets\\/[^/]+(\\/.*)$/);
  if (assetsMatch) {
    candidates.push(assetsMatch[1], assetsMatch[1].replace(/^\\/+/, ''));
  }
  for (const c of candidates) {
    const mapped = manifestLookup.map[c];
    if (mapped) {
      const abs = path.resolve(ROOT, mapped);
      if (abs.startsWith(ROOT) && fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
    }
  }
  const base = path.posix.basename(clean);
  if (base && path.posix.extname(base)) {
    const mappedByBase = manifestLookup.byBasename.get(base);
    if (mappedByBase) {
      const abs = path.resolve(ROOT, mappedByBase);
      if (abs.startsWith(ROOT) && fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
    }
  }
  return null;
}

function resolveRequestedFile(rawUrlPath) {
  let reqPath = decodeURIComponent((rawUrlPath || '/').split('?')[0]);

  // Anchor /_assets/ or /_clone/ even if SPA pushState or Vite module base nested them
  const assetsIdx = reqPath.lastIndexOf('/_assets/');
  if (assetsIdx !== -1) {
    reqPath = reqPath.slice(assetsIdx);
  } else {
    const cloneIdx = reqPath.lastIndexOf('/_clone/');
    if (cloneIdx !== -1) {
      reqPath = reqPath.slice(cloneIdx);
    }
  }

  let filePath = path.resolve(ROOT, reqPath === '/' ? 'index.html' : reqPath.replace(/^\\/+/, ''));
  if (!filePath.startsWith(ROOT)) {
    return { status: 403 };
  }

  const isFile = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  if (!isFile) {
    const fromManifest = lookupManifestFile(reqPath);
    if (fromManifest) {
      return { filePath: fromManifest };
    }

    const indexCandidate = path.join(filePath, 'index.html');
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory() && fs.existsSync(indexCandidate)) {
      return { filePath: indexCandidate };
    }

    const hasExtension = Boolean(path.posix.extname(reqPath));
    const isAssetNamespace = reqPath.startsWith('/_assets/') || reqPath.startsWith('/_clone/');
    if (hasExtension || isAssetNamespace) {
      return { status: 404, reqPath };
    }

    filePath = path.join(ROOT, 'index.html');
  }

  return { filePath };
}

function createServer() {
  return http.createServer((req, res) => {
    const resolved = resolveRequestedFile(req.url);
    if (resolved.status === 403) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Forbidden');
    }
    if (resolved.status === 404 || !resolved.filePath || !fs.existsSync(resolved.filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end(\`Not Found: \${resolved.reqPath || req.url}\`);
    }

    const { filePath } = resolved;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    const stat = fs.statSync(filePath);
    const range = req.headers.range;

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10) || 0;
      const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Range': \`bytes \${start}-\${end}/\${stat.size}\`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function startListening(port, attempt = 0) {
  const server = createServer();

  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < MAX_PORT_ATTEMPTS) {
      const nextPort = port + 1;
      console.log(\`Port \${port} in use, trying \${nextPort}...\`);
      startListening(nextPort, attempt + 1);
      return;
    }
    console.error('Failed to start offline server:', err);
    process.exit(1);
  });

  server.listen(port, '127.0.0.1', () => {
    const activePort = server.address().port;
    const url = \`http://127.0.0.1:\${activePort}/\`;
    console.log(\`Offline clone running at \${url}\`);
    const cmd =
      process.platform === 'win32'
        ? \`start "" "\${url}"\`
        : process.platform === 'darwin'
          ? \`open "\${url}"\`
          : \`xdg-open "\${url}"\`;
    exec(cmd);
  });
}

startListening(START_PORT);
`;

  const startBat = `@echo off
cd /d "%~dp0"
where node >nul 2>nul
if %ERRORLEVEL%==0 (
  node _clone\\serve.mjs
) else (
  echo Node.js not found, falling back to Python HTTP server on http://127.0.0.1:4173/
  start "" "http://127.0.0.1:4173/"
  python -m http.server 4173
)
pause
`;

  const startSh = `#!/usr/bin/env bash
cd "$(dirname "$0")"
if command -v node >/dev/null 2>&1; then
  node _clone/serve.mjs
else
  echo "Node.js not found, falling back to Python HTTP server on http://127.0.0.1:4173/"
  python3 -m http.server 4173
fi
`;

  const readmeTxt = `CopyIt Offline Website Clone
============================
Original URL: ${originalUrl}

Why not open index.html directly via file://?
Modern browsers block ES Modules (<script type="module">), WebGL .glb/.gltf loaders,
Web Workers, and .wasm decoders on file:// URLs due to strict CORS rules.

How to run locally (Zero setup):
- Windows: Double-click "start.bat"
- macOS / Linux: Run "bash start.sh"
- Or run any static server inside this folder (e.g., "npx serve .")
`;

  const vercelJson = {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    cleanUrls: true,
    headers: [
      {
        source: '/(.*)\\.wasm',
        headers: [{ key: 'Content-Type', value: 'application/wasm' }]
      },
      {
        source: '/(.*)\\.glb',
        headers: [
          { key: 'Content-Type', value: 'model/gltf-binary' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }
        ]
      },
      {
        source: '/(.*)\\.gltf',
        headers: [{ key: 'Content-Type', value: 'model/gltf+json; charset=utf-8' }]
      },
      {
        source: '/(.*)\\.ktx2',
        headers: [
          { key: 'Content-Type', value: 'image/ktx2' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }
        ]
      },
      {
        source: '/(.*)\\.woff2',
        headers: [
          { key: 'Content-Type', value: 'font/woff2' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }
        ]
      },
      {
        source: '/(.*)\\.(glsl|vert|frag)',
        headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }]
      }
    ],
    rewrites: [
      { source: '/(.*)/_assets/(.*)', destination: '/_assets/$2' },
      { source: '/(.*)/_clone/(.*)', destination: '/_clone/$2' }
    ]
  };

  await Promise.all([
    fsp.writeFile(path.join(cloneDir, 'serve.mjs'), serveScript, 'utf8'),
    fsp.writeFile(path.join(siteDir, 'start.bat'), startBat, 'utf8'),
    fsp.writeFile(path.join(siteDir, 'start.sh'), startSh, { encoding: 'utf8', mode: 0o755 }),
    fsp.writeFile(path.join(siteDir, 'README.txt'), readmeTxt, 'utf8'),
    fsp.writeFile(path.join(siteDir, 'vercel.json'), JSON.stringify(vercelJson, null, 2), 'utf8')
  ]);
}
