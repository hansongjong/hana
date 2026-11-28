// POST /api/admin/contribution/:id — body { status: accepted|rejected, units?: 0..100000 }
// Units are assigned only after the outcome is verified (shop became partner, contract signed, coupon matched, measured traffic).
import { json, readJson, adminGate } from '../../../../lib/hana.js';

export async function onRequestPost({ request, env, params }) {
  const denied = await adminGate(request, env);
  if (denied) return denied;
  if (!/^\d{1,9}$/.test(String(params.id))) return json({ ok: false, error: 'bad_id' }, 400);
  const id = Number(params.id);
  const input = (await readJson(request)) || {};
  if (!['accepted', 'rejected'].includes(input.status)) return json({ ok: false, error: 'bad_status' }, 400);
  const units = input.status === 'accepted' ? (Number.isInteger(input.units) && input.units >= 0 && input.units <= 100000 ? input.units : null) : 0;
  if (units === null) return json({ ok: false, error: 'units_required' }, 400);
  const c = await env.DB.prepare('SELECT id, status FROM contributions WHERE id = ?').bind(id).first();
  if (!c) return json({ ok: false, error: 'not_found' }, 404);
  await env.DB.prepare("UPDATE contributions SET status = ?, units = ?, reviewed_at = datetime('now') WHERE id = ?").bind(input.status, units, id).run();
  return json({ ok: true, contribution_id: id, status: input.status, units });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
