// Shared helpers for Hana Routes Pages Functions (not a route: lives outside functions/).

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

// 32 symbols, no 0/O/1/I/L. 8 symbols = 40 bits, enough that codes cannot be guessed at our scale.
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const newCode = () => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const s = [...b].map(x => ALPHA[x % ALPHA.length]).join('');
  return `HR-${s.slice(0, 4)}-${s.slice(4)}`;
};
export const CODE_RE = /^HR-[2-9A-HJ-KM-NP-Z]{4}-[2-9A-HJ-KM-NP-Z]{4}$/;

export const sha256 = async text => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
};

// Constant-time-ish string compare for hex digests.
export const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

export const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// Admin auth for Hana's own tools: header "authorization: Bearer <ADMIN_KEY>" (Pages secret).
// Returns a Response to send back when the request is not allowed, or null when it is.
export const adminGate = async (request, env) => {
  if (!env.DB || !env.ADMIN_KEY) return json({ ok: false, error: 'not_ready' }, 503);
  const auth = request.headers.get('authorization') || '';
  if (!same(await sha256(auth), await sha256(`Bearer ${env.ADMIN_KEY}`))) return json({ ok: false, error: 'unauthorized' }, 401);
  return null;
};

export const PIN_RE = /^\d{4,8}$/;

// Agent keys (AI identity issued by a principal): HA- + 32 symbols = 160 bits.
export const newAgentKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return 'HA-' + [...b].map(x => ALPHA[x % ALPHA.length]).join('');
};
export const AGENT_KEY_RE = /^HA-[2-9A-HJ-KM-NP-Z]{32}$/;
// Principal secret (human-side management secret): HP- + 32 symbols.
export const newPrincipalSecret = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return 'HP-' + [...b].map(x => ALPHA[x % ALPHA.length]).join('');
};
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Korean business registration number checksum (10 digits).
export const validBizNo = d => {
  if (!/^[0-9]{10}$/.test(d)) return false;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * w[i];
  sum += Math.floor((Number(d[8]) * 5) / 10);
  return (10 - (sum % 10)) % 10 === Number(d[9]);
};

// Resolves the agent behind "authorization: Bearer HA-..." (MCP and agent APIs).
// Returns { agent } when valid, { error } when a key was sent but is not valid, {} when anonymous.
export const resolveAgent = async (request, env) => {
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m) return {};
  const key = m[1].toUpperCase();
  if (!AGENT_KEY_RE.test(key)) return key.startsWith('HA-') ? { error: 'invalid_key' } : {};
  if (!env.DB) return { error: 'not_ready' };
  const row = await env.DB.prepare(
    `SELECT a.id, a.name, a.scopes, a.expires_at, a.revoked_at,
            p.id AS principal_id, p.display_name, p.type, p.level, p.status
     FROM agents a JOIN principals p ON p.id = a.principal_id WHERE a.key_hash = ?`
  ).bind(await sha256(key)).first();
  if (!row || row.revoked_at || row.status !== 'active') return { error: 'invalid_key' };
  if (row.expires_at && row.expires_at < new Date().toISOString()) return { error: 'expired_key' };
  return { agent: { id: row.id, name: row.name, scopes: row.scopes.split(','), principal: { id: row.principal_id, display_name: row.display_name, type: row.type, level: row.level } } };
};

// Principal management auth: "authorization: Bearer HP-..." must match principals.secret_hash for :id.
export const principalGate = async (request, env, id) => {
  if (!env.DB) return { denied: json({ ok: false, error: 'not_ready' }, 503) };
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(HP-[2-9A-HJ-KM-NP-Z]{32})$/i.exec(h);
  if (!m || !/^\d{1,9}$/.test(String(id))) return { denied: json({ ok: false, error: 'unauthorized' }, 401) };
  const p = await env.DB.prepare('SELECT id, type, display_name, email, level, status, secret_hash FROM principals WHERE id = ?').bind(Number(id)).first();
  if (!p || p.status !== 'active' || !same(p.secret_hash, await sha256(m[1].toUpperCase()))) return { denied: json({ ok: false, error: 'unauthorized' }, 401) };
  return { principal: p };
};

export const readJson = async request => {
  try { return await request.json(); } catch { return null; }
};

// Loads a coupon with its design and shop. Returns null if not found.
export const loadCoupon = async (DB, code) => {
  const row = await DB.prepare(
    `SELECT c.code, c.shop_id, c.status, c.lang, c.issued_at, d.type, d.payload,
            s.shop_name, s.pin_hash,
            (SELECT paid_amount FROM shop_redemptions r WHERE r.code = c.code) AS shop_amount,
            (SELECT redeemed_at FROM shop_redemptions r WHERE r.code = c.code) AS redeemed_at,
            (SELECT reported_at FROM traveler_reports t WHERE t.code = c.code) AS reported_at
     FROM coupons c
     JOIN coupon_drafts d ON d.id = c.draft_id
     JOIN shop_registrations s ON s.id = c.shop_id
     WHERE c.code = ?`
  ).bind(code).first();
  if (!row) return null;
  let p = {};
  try { p = JSON.parse(row.payload); } catch {}
  const expired = p.valid_until ? p.valid_until < todayKST() : false;
  return { ...row, p, expired };
};
