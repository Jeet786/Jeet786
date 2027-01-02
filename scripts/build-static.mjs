// Copies the static site into dist/ unchanged, for the Cloudflare Pages build
// (build command: npm ci && npm run build, output directory: dist).
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

const SKIP = new Set(['dist', 'node_modules', 'scripts', 'package.json', 'package-lock.json', '.node-version']);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const name of readdirSync('.')) {
  if (SKIP.has(name) || name.startsWith('.')) continue;
  cpSync(name, `dist/${name}`, { recursive: true });
}
console.log('Copied site to dist/:', readdirSync('dist').join(', '));
