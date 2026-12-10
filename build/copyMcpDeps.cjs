const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createLazyProductionDeps } = require('app-builder-lib/out/util/packageDependencies.js');

/**
 * electron-builder afterPack hook:
 * Copies production node_modules into <resources>/node_modules so standalone
 * `<resources>/mcp-server.js` can run directly under system `node` outside app.asar.
 */
module.exports = async function copyMcpDeps(context) {
  const projectDir = context.packager.projectDir;
  const resourcesDir =
    context.electronPlatformName === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources');

  const mcpEntry = path.join(resourcesDir, 'mcp-server.js');
  if (!fs.existsSync(mcpEntry)) return;

  const pkgMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'));
  await fsp.writeFile(
    path.join(resourcesDir, 'package.json'),
    JSON.stringify({ name: pkgMeta.name || 'copyit', version: pkgMeta.version || '1.2.0', type: 'module' }, null, 2),
    'utf8'
  );

  const targetNmDir = path.join(resourcesDir, 'node_modules');
  await fsp.mkdir(targetNmDir, { recursive: true });

  const prodDeps = await createLazyProductionDeps(projectDir, [], true).value;
  for (const dep of prodDeps) {
    if (!dep?.dir || !fs.existsSync(dep.dir)) continue;
    const destDir = path.join(targetNmDir, ...dep.name.split('/'));
    await fsp.mkdir(path.dirname(destDir), { recursive: true });
    await fsp.cp(dep.dir, destDir, { recursive: true, force: true });

    if (Array.isArray(dep.conflictDependency)) {
      for (const nested of dep.conflictDependency) {
        if (!nested?.dir || !fs.existsSync(nested.dir)) continue;
        const nestedDest = path.join(destDir, 'node_modules', ...nested.name.split('/'));
        await fsp.mkdir(path.dirname(nestedDest), { recursive: true });
        await fsp.cp(nested.dir, nestedDest, { recursive: true, force: true });
      }
    }
  }
};
