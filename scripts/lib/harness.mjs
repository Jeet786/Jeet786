// Shared local test harness: real Workers runtime (wrangler pages dev) + throwaway D1/R2.
// Access tokens are signed with a locally generated key that the server trusts only
// when ENVIRONMENT=development and the request is to localhost.
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';

export const PORT = 8788;
export const BASE = `http://127.0.0.1:${PORT}`;
export const TEAM = 'https://test-team.cloudflareaccess.com';
export const AUD = 'test-aud-0123456789';
export const OWNER = 'owner@example.test';
const WRANGLER = ['node_modules/wrangler/bin/wrangler.js'];
const ENV = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };

const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-kid-1';
const jwk = { ...key.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const b64u = (b) => Buffer.from(b).toString('base64url');

export function token(over = {}, ttl = 600) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: TEAM, aud: [AUD], email: OWNER, sub: 'u1', iat: now - 10, nbf: now - 10, exp: now + ttl, ...over }));
  const s = createSign('RSA-SHA256');
  s.update(`${head}.${body}`);
  return `${head}.${body}.${b64u(s.sign(key.privateKey))}`;
}

export function d1(sql) {
  return execFileSync('node', [...WRANGLER, 'd1', 'execute', 'portfolio-cms', '--local', '--json', '--command', sql], { encoding: 'utf8', env: ENV });
}
export const d1rows = (sql) => JSON.parse(d1(sql))[0].results;

export function prepare({ adminEmails = OWNER } = {}) {
  rmSync('.wrangler/state', { recursive: true, force: true });
  const vars = {
    ENVIRONMENT: 'development', DEV_ACCESS_JWKS: JSON.stringify({ keys: [jwk] }), CF_ACCESS_TEAM_DOMAIN: TEAM,
    CF_ACCESS_AUD: AUD, ADMIN_EMAILS: adminEmails, IP_HASH_SALT: randomBytes(16).toString('hex'), SITE_ORIGIN: BASE,
  };
  writeFileSync('.dev.vars', Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n');
  execFileSync('node', [...WRANGLER, 'd1', 'migrations', 'apply', 'portfolio-cms', '--local'], { stdio: 'ignore', env: ENV });
}

export function cleanup() {
  rmSync('.dev.vars', { force: true });
}

export function startServer(port = PORT, extraArgs = []) {
  const p = spawn('node', [...WRANGLER, 'pages', 'dev', 'dist', '--port', String(port), '--ip', '127.0.0.1', ...extraArgs], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  p.getLog = () => log;
  return p;
}

export async function waitReady(proc, port = PORT) {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/css/main.css`)).status === 200) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server did not start:\n${proc.getLog().slice(-2000)}`);
}

/** Calls the admin API as the owner (or unauthenticated with auth:false). */
export async function call(path, { method = 'GET', body, form, auth = true, origin = BASE, headers = {} } = {}) {
  const h = { ...headers };
  if (auth) h['Cf-Access-Jwt-Assertion'] = typeof auth === 'string' ? auth : token();
  if (method !== 'GET') { h.Origin = origin; h['X-Requested-With'] = 'portfolio-admin'; }
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

export function makeChecker() {
  const results = [];
  const check = (group, name, ok, detail = '') => {
    results.push({ group, name, ok: !!ok, detail: String(detail).slice(0, 400) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${ok ? '' : `  -> ${String(detail).slice(0, 400)}`}`);
  };
  return { results, check };
}
