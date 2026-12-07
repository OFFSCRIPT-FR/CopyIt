import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import { BINARY_STORE_EXTENSIONS } from '../utils/mimeTypes.js';

async function collectFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      files.push(...(await collectFiles(abs, baseDir)));
    } else if (entry.isFile()) {
      files.push({
        absPath: abs,
        relPath: path.relative(baseDir, abs).split(path.sep).join('/')
      });
    }
  }
  return files;
}

/**
 * Streams the unified dual-folder package into `clone.zip`:
 * - AGENT_INSTRUCTIONS.md
 * - 1-exact-static/ (exact static clone + vercel.json + launchers)
 * - 2-nextjs-app/ (App Router scaffold + public/_assets + public/_clone)
 * Uses STORE (level 0) for already-compressed media/binaries and Deflate (level 6) for text.
 */
export async function buildZipArchive({
  siteDir,
  nextDir,
  instructionsPath,
  skillPath,
  zipPath,
  onStatus,
  onLog
}) {
  onStatus?.('zipping', 'Packaging dual-folder archive (1-exact-static + 2-nextjs-app + SKILL.md)...');

  const staticFiles = await collectFiles(siteDir);
  const nextFiles = nextDir ? await collectFiles(nextDir) : [];
  const publicAssets = await collectFiles(path.join(siteDir, '_assets'), siteDir);
  const publicClone = await collectFiles(path.join(siteDir, '_clone'), siteDir);

  await fsp.mkdir(path.dirname(zipPath), { recursive: true });

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    let totalEntries = 0;
    const seenZipEntries = new Set();

    const appendEntry = (absPath, zipEntryName) => {
      if (seenZipEntries.has(zipEntryName)) return;
      seenZipEntries.add(zipEntryName);
      const ext = path.extname(zipEntryName).toLowerCase();
      archive.file(absPath, {
        name: zipEntryName,
        store: BINARY_STORE_EXTENSIONS.has(ext)
      });
      totalEntries++;
    };

    output.on('close', () => {
      const zipSize = archive.pointer();
      onLog?.(`Archive ready (${(zipSize / (1024 * 1024)).toFixed(2)} MB across ${totalEntries} zip entries).`);
      resolve({ zipSize, fileCount: totalEntries });
    });

    archive.on('warning', (err) => {
      if (err.code !== 'ENOENT') {
        onLog?.(`Zip warning: ${err.message}`);
      }
    });

    archive.on('error', reject);
    output.on('error', reject);

    archive.pipe(output);

    if (instructionsPath && fs.existsSync(instructionsPath)) {
      appendEntry(instructionsPath, 'AGENT_INSTRUCTIONS.md');
    }

    if (skillPath && fs.existsSync(skillPath)) {
      appendEntry(skillPath, 'SKILL.md');
    }

    for (const file of staticFiles) {
      appendEntry(file.absPath, `1-exact-static/${file.relPath}`);
    }

    for (const file of nextFiles) {
      appendEntry(file.absPath, `2-nextjs-app/${file.relPath}`);
    }

    for (const file of publicAssets) {
      appendEntry(file.absPath, `2-nextjs-app/public/${file.relPath}`);
    }

    for (const file of publicClone) {
      if (file.relPath.endsWith('/serve.mjs')) continue;
      appendEntry(file.absPath, `2-nextjs-app/public/${file.relPath}`);
    }

    archive.finalize();
  });
}
