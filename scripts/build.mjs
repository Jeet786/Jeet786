// Assembles the Pages output in dist/:
//   * the existing static site, copied unchanged (root HTML files, css/, js/, images/)
//   * the admin app in dist/admin (placeholder until stage 5)
// Usage: node scripts/build.mjs
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

const rootHtml = readdirSync('.').filter((f) => f.endsWith('.html'));
for (const f of rootHtml) cpSync(f, `dist/${f}`);
for (const dir of ['css', 'js', 'images']) cpSync(dir, `dist/${dir}`, { recursive: true });

if (existsSync('admin-app/dist')) {
  cpSync('admin-app/dist', 'dist/admin', { recursive: true });
} else {
  mkdirSync('dist/admin', { recursive: true });
  writeFileSync('dist/admin/index.html', `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>Admin</title></head><body><main><h1>Portfolio admin</h1><p>The admin dashboard is built in stage 5.</p></main></body></html>\n`);
}
console.log(`dist/: ${rootHtml.length} HTML files, css/, js/, images/, admin/`);
