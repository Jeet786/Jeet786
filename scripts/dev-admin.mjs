// Local demo of the admin, for trying it in a normal browser.
//   node scripts/dev-admin.mjs            → open http://127.0.0.1:8787/admin
// Loads a fresh local database with your migrated content (all drafts), starts the
// real Workers runtime on :8788 and a local-only proxy on :8787 that adds a
// development sign-in token, standing in for Cloudflare Access. The token is signed
// with a key generated for this run and is accepted only on localhost with
// ENVIRONMENT=development, so it can never work against the live site.
// Stop with Ctrl+C. Nothing is sent to Cloudflare or GitHub.
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { BASE, OWNER, cleanup, prepare, startServer, token, waitReady } from './lib/harness.mjs';

const PORT = 8787;
const W = ['node_modules/wrangler/bin/wrangler.js'];
const run = (args) => execFileSync('node', args, { stdio: 'ignore', env: { ...process.env, CI: '1' } });

console.log('Building and loading your content (about a minute)…');
run(['scripts/migrate-content.mjs']);
run(['scripts/seed-consultation.mjs']);
run(['node_modules/vite/bin/vite.js', 'build', '--config', 'admin-app/vite.config.ts']);
run(['scripts/build.mjs']);
prepare();
run([...W, 'd1', 'execute', 'portfolio-cms', '--local', '--file', 'seeds/0002_consultation.sql']);
run([...W, 'd1', 'execute', 'portfolio-cms', '--local', '--file', 'seeds/0003_content.sql']);

const server = startServer();
await waitReady(server);

const proxy = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { ...req.headers };
    delete headers.host;
    delete headers['content-length'];
    headers['cf-access-jwt-assertion'] = token();
    if (headers.origin) headers.origin = BASE; // the runtime sees itself as BASE
    const up = await fetch(BASE + req.url, {
      method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks), redirect: 'manual',
    });
    const out = {};
    up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie'].includes(k)) out[k] = v; });
    const cookies = up.headers.getSetCookie?.() ?? [];
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(up.status, out);
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain' }).end(`Local server not reachable: ${e.message}`);
  }
});
proxy.listen(PORT, '127.0.0.1', () => {
  console.log(`\nAdmin ready: http://127.0.0.1:${PORT}/admin   (signed in as ${OWNER}, local only)`);
  console.log(`Public site: http://127.0.0.1:${PORT}/\nPress Ctrl+C to stop.`);
});

const stop = () => { proxy.close(); server.kill(); cleanup(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
