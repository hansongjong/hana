// GET /api/admin/principals — principals with agent counts and pending contributions (admin).
import { json, adminGate } from '../../../lib/hana.js';

export async function onRequestGet({ request, env }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.created_at, p.type, p.display_name, p.email, p.email_verified_at, p.biz_no, p.biz_verified_at, p.level, p.status,
            (SELECT COUNT(*) FROM agents a WHERE a.principal_id = p.id AND a.revoked_at IS NULL) AS active_agents,
            (SELECT COUNT(*) FROM contributions c WHERE c.principal_id = p.id AND c.status = 'pending') AS pending_contributions
     FROM principals p WHERE p.status != 'deleted' ORDER BY p.id DESC LIMIT 200`
  ).all();
  const pending = await env.DB.prepare(
    `SELECT c.id, c.created_at, c.agent_id, c.principal_id, c.type, c.evidence, c.note FROM contributions c WHERE c.status = 'pending' ORDER BY c.id LIMIT 200`
  ).all();
  return json({ ok: true, principals: results || [], pending_contributions: pending.results || [] });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
