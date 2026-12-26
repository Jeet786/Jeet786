import type { Env } from './env';
import { newId } from './crypto';

export async function audit(
  env: Env,
  actor: string,
  action: string,
  entityType: string | null,
  entityId: string | null,
  details?: Record<string, unknown>,
  ipHash?: string,
): Promise<void> {
  const json = details ? JSON.stringify(details).slice(0, 4000) : null;
  await env.DB.prepare(
    'INSERT INTO audit_log (id, actor_email, action, entity_type, entity_id, details_json, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(newId(), actor, action, entityType, entityId, json, ipHash ?? null).run();
}

/** Statement form, for inclusion in an atomic D1 batch. */
export function auditStmt(
  env: Env,
  actor: string,
  action: string,
  entityType: string | null,
  entityId: string | null,
  details?: Record<string, unknown>,
  ipHash?: string,
): D1PreparedStatement {
  const json = details ? JSON.stringify(details).slice(0, 4000) : null;
  return env.DB.prepare(
    'INSERT INTO audit_log (id, actor_email, action, entity_type, entity_id, details_json, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(newId(), actor, action, entityType, entityId, json, ipHash ?? null);
}
