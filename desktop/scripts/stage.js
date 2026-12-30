/**
 * Copy the parts of Kent the app runs into desktop/kent/.
 *
 * The desktop app has its own node_modules on purpose: electron-builder
 * recompiles better-sqlite3 for Electron's Node, and doing that in the root
 * would break `npm test` and `npm start`, which run on plain Node. So the server
 * is copied in here rather than referenced, and its dependency versions must
 * match the root's exactly - a drift would ship a server nobody tested.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(desktop, '..');
const out = join(desktop, 'kent');

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const appPkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));

const drift = Object.entries(rootPkg.dependencies)
  .filter(([name, range]) => appPkg.dependencies?.[name] !== range)
  .map(([name, range]) => `  ${name}: root ${range}, desktop ${appPkg.dependencies?.[name] ?? 'missing'}`);
if (drift.length) {
  console.error(`desktop/package.json dependencies differ from the root:\n${drift.join('\n')}`);
  process.exit(1);
}
if (appPkg.version !== rootPkg.version) {
  console.error(`Version mismatch: root ${rootPkg.version}, desktop ${appPkg.version}. Bump both together.`);
  process.exit(1);
}

const dist = join(root, 'client', 'dist', 'index.html');
if (!existsSync(dist)) {
  console.error('client/dist is missing. Run `npm run build` in the repo root first.');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'server'), { recursive: true });

// Only the running server: no tests, no operator scripts.
for (const name of readdirSync(join(root, 'server'))) {
  if (name.endsWith('.js') && !name.endsWith('.test.js')) {
    cpSync(join(root, 'server', name), join(out, 'server', name));
  }
}
cpSync(join(root, 'prompts'), join(out, 'prompts'), { recursive: true });
cpSync(join(root, 'client', 'dist'), join(out, 'client', 'dist'), { recursive: true });
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));

console.log(`Staged Kent ${rootPkg.version} into desktop/kent/`);
