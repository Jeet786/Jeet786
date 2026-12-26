// Validates the D1 migrations against SQLite (the engine D1 runs on).
// Usage: node scripts/check-schema.mjs
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) {
  db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  console.log(`applied ${f}`);
}
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
console.log(`${tables.length} tables: ${tables.join(', ')}`);

// Smoke tests: constraints behave as intended.
const expectFail = (label, sql) => {
  try { db.exec(sql); console.log(`FAIL (accepted): ${label}`); process.exitCode = 1; }
  catch { console.log(`ok   rejects ${label}`); }
};
db.exec(`INSERT INTO case_studies (id, slug, title, body_html) VALUES ('cs-x', 'x', 'X', '<p>x</p>')`);
db.exec(`INSERT INTO technologies (id, name) VALUES ('t1', 'SQL')`);
expectFail('bad status', `INSERT INTO case_studies (id, slug, title, body_html, status) VALUES ('cs-y','y','Y','b','live')`);
expectFail('duplicate slug', `INSERT INTO case_studies (id, slug, title, body_html) VALUES ('cs-z','x','Z','b')`);
expectFail('duplicate technology (case-insensitive)', `INSERT INTO technologies (id, name) VALUES ('t2', 'sql')`);
expectFail('executable upload type', `INSERT INTO media (id, legacy_path, original_filename, mime_type, kind, size_bytes, sha256, created_by) VALUES ('m1','a.exe','a.exe','application/x-msdownload','document',1,'h','me')`);
expectFail('svg upload type', `INSERT INTO media (id, legacy_path, original_filename, mime_type, kind, size_bytes, sha256, created_by) VALUES ('m2','a.svg','a.svg','image/svg+xml','image',1,'h','me')`);
expectFail('orphan skill (FK)', `INSERT INTO skills (id, category_id, name) VALUES ('s1','missing','X')`);
expectFail('second profile row', `INSERT INTO profile (id, full_name, professional_title, hero_headline_html, hero_intro) VALUES ('other','a','b','c','d')`);
expectFail('unknown SEO owner type', `INSERT INTO seo_metadata (id, owner_type, owner_id) VALUES ('seo1','admin','x')`);
db.exec(`INSERT INTO skill_categories (id, name) VALUES ('c1','Cat'); INSERT INTO skills (id, category_id, name) VALUES ('s2','c1','A');`);
db.exec(`DELETE FROM skill_categories WHERE id='c1'`);
console.log(db.prepare(`SELECT count(*) n FROM skills`).get().n === 0 ? 'ok   cascade delete of skills with category' : 'FAIL cascade');
