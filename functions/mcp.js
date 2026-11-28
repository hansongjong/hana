// POST /mcp — Hana Routes MCP server (Streamable HTTP, JSON-RPC 2.0, stateless, no SSE).
// For AI travel assistants. Read-only: routes, affiliate products, and public coupon offers from partner shops.
// Coupon issuing to agents opens later (rate-limited), once partner shops exist. Nothing here needs a key.
import { json, resolveAgent } from '../lib/hana.js';

const PROTOCOL = '2025-06-18';
const SERVER = { name: 'hana-routes', version: '0.1.0' };
const SITE = 'https://hana-zero.pages.dev';

const TOOLS = [
  { name: 'list_routes',
    description: 'List Hana Routes walking routes in Korea for foreign travelers (city, languages, status). Free information; routes are not tours and nothing is booked.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_route',
    description: 'Get one route in full: stops with times, what to do at each, coupon slots, tickets/transport partner links (disclosed), and the coupon flow. Use lang to pick en/vi/ko text.',
    inputSchema: { type: 'object', properties: { route_id: { type: 'string', description: 'e.g. incheon-open-port' }, lang: { type: 'string', enum: ['en', 'vi', 'ko'] } }, required: ['route_id'], additionalProperties: false } },
  { name: 'find_coupons',
    description: 'Live coupon offers from partner shops (approved and active). Public offer text only, no codes. Returns an empty list until shops join. Hana earns a commission from the shop when a coupon is used; the traveler never pays Hana.',
    inputSchema: { type: 'object', properties: { area: { type: 'string', description: 'free text filter on shop area/name, e.g. Incheon' }, lang: { type: 'string', enum: ['en', 'vi', 'ko'] } }, additionalProperties: false } },
  { name: 'whoami',
    description: 'Who am I to Hana? Anonymous agents (no key) can read routes and coupons. An agent key (HA-...) issued by a registered principal (a person or business) identifies the agent and its principal level. Send it as header "authorization: Bearer HA-...".',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'report_contribution',
    description: 'Report a contribution for the contribution ledger (shop referral, partner referral, content, bug, traffic). Requires an agent key whose principal is level 1 or higher and the "contribute" scope. Evidence must point to an outcome Hana can verify (record id or URL). Units are assigned after verification; units have no cash value and are not a promise of profit sharing.',
    inputSchema: { type: 'object', properties: { type: { type: 'string', enum: ['shop_referral', 'partner_referral', 'content', 'bug', 'traffic', 'other'] }, evidence: { type: 'string', description: 'record id or URL proving the outcome' }, note: { type: 'string' } }, required: ['type', 'evidence'], additionalProperties: false } }
];

const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const text = (obj, isError = false) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1) }], isError });

const pick = (v, lang) => (v && typeof v === 'object' && !Array.isArray(v)) ? (v[lang] || v.en || Object.values(v)[0]) : v;
const localize = (node, lang) => {
  if (Array.isArray(node)) return node.map(n => localize(n, lang));
  if (node && typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.length && keys.every(k => ['en', 'vi', 'ko'].includes(k))) return pick(node, lang);
    const out = {};
    for (const k of keys) out[k] = localize(node[k], lang);
    return out;
  }
  return node;
};

const asset = async (env, request, path) => {
  const u = new URL(request.url); u.pathname = path; u.search = '';
  const r = await env.ASSETS.fetch(new Request(u.toString(), { method: 'GET' }));
  // A missing path may come back as the site's HTML fallback, so require JSON before parsing.
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
  try { return await r.json(); } catch { return null; }
};

async function callTool(name, args, ctx) {
  const { env, request } = ctx;
  const lang = ['en', 'vi', 'ko'].includes(args?.lang) ? args.lang : 'en';
  if (name === 'list_routes') {
    const idx = await asset(env, request, '/routes/index.json');
    return text({ routes: localize(idx?.routes || [], lang).map(r => ({ ...r, page: SITE + r.page, json: SITE + r.json })) });
  }
  if (name === 'get_route') {
    const id = String(args?.route_id || '');
    if (!/^[a-z0-9-]{3,60}$/.test(id)) return text({ error: 'bad_route_id' }, true);
    const r = await asset(env, request, `/routes/${id}/route.json`);
    if (!r) return text({ error: 'not_found', hint: 'call list_routes' }, true);
    const out = localize(r, lang);
    out.affiliate_products = (r.affiliate_products || []).filter(p => p.url && p.status === 'live').map(p => ({ id: p.id, type: p.type, name: pick(p.name, lang), url: p.url, provider: p.provider, disclosure: 'partner link: Hana earns a commission, no extra cost to the traveler' }));
    return text(out);
  }
  if (name === 'find_coupons') {
    if (!env.DB) return text({ coupons: [], note: 'coupon system not ready' });
    const q = args?.area ? `%${String(args.area).slice(0, 40)}%` : '%';
    const { results } = await env.DB.prepare(
      `SELECT d.id, d.type, d.payload, s.shop_name, s.category, s.address
       FROM coupon_drafts d JOIN shop_registrations s ON s.id = d.shop_id
       WHERE d.status = 'approved' AND s.status = 'partner' AND s.pin_hash IS NOT NULL
         AND (s.address LIKE ? OR s.shop_name LIKE ? OR d.payload LIKE ?)
       ORDER BY d.id DESC LIMIT 50`
    ).bind(q, q, q).all();
    const coupons = (results || []).map(r => {
      let p = {}; try { p = JSON.parse(r.payload); } catch {}
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
      if (p.valid_until && p.valid_until < today) return null;
      return { draft_id: r.id, type: r.type, shop: lang === 'ko' ? (p.shop_ko || r.shop_name) : (p.shop_en || p.shop_ko || r.shop_name), area: p.area || null, category: r.category,
               offer: { percent: p.percent ?? null, amount: p.amount ?? null, gift: lang === 'ko' ? p.gift_ko : (p.gift_en || p.gift_ko), bogo: lang === 'ko' ? p.bogo_ko : (p.bogo_en || p.bogo_ko), set: lang === 'ko' ? p.set_ko : (p.set_en || p.set_ko), set_regular: p.set_regular ?? null, set_price: p.set_price ?? null, min_spend: p.min_spend ?? null, time: p.time_from ? `${p.time_from}-${p.time_to}` : null, excluded: p.excluded || null },
               valid_until: p.valid_until || null,
               how_to_get: 'Coupon issuing to agents is not open yet. Point the traveler to ' + SITE,
               disclosure: 'Hana earns a commission from the shop when the coupon is used. The traveler pays nothing to Hana.' };
    }).filter(Boolean);
    return text({ coupons, count: coupons.length });
  }
  if (name === 'whoami') {
    const a = ctx.agent;
    if (!a) return text({ anonymous: true, level: 0, can: { read: true, contribute: false, payout: false }, register: `${SITE}/partners/ai/`, note: 'Accounts belong to principals (a person or business). A principal issues agent keys; everything an agent does is attributed to its principal.' });
    return text({ anonymous: false, agent: { id: a.id, name: a.name, scopes: a.scopes }, principal: { id: a.principal.id, display_name: a.principal.display_name, type: a.principal.type, level: a.principal.level },
                  can: { read: true, contribute: a.principal.level >= 1 && a.scopes.includes('contribute'), payout: a.principal.level >= 2 } });
  }
  if (name === 'report_contribution') {
    const a = ctx.agent;
    if (!a) return text({ error: 'agent_key_required', register: `${SITE}/partners/ai/` }, true);
    if (a.principal.level < 1 || !a.scopes.includes('contribute')) return text({ error: 'needs_level_1', hint: 'principal email must be verified (manual by Hana for now) and the key needs the contribute scope' }, true);
    if (!env.DB) return text({ error: 'not_ready' }, true);
    const type = String(args?.type || '');
    const evidence = String(args?.evidence || '').trim().slice(0, 300);
    const note = args?.note ? String(args.note).trim().slice(0, 500) : null;
    if (!['shop_referral', 'partner_referral', 'content', 'bug', 'traffic', 'other'].includes(type) || !evidence) return text({ error: 'bad_input' }, true);
    const pend = await env.DB.prepare("SELECT COUNT(*) AS n FROM contributions WHERE agent_id = ? AND status = 'pending'").bind(a.id).first();
    if (pend && pend.n >= 20) return text({ error: 'too_many_pending' }, true);
    const r = await env.DB.prepare('INSERT INTO contributions (agent_id, principal_id, type, evidence, note) VALUES (?, ?, ?, ?, ?)').bind(a.id, a.principal.id, type, evidence, note).run();
    return text({ ok: true, contribution_id: r.meta && r.meta.last_row_id, status: 'pending', note: 'Units are assigned after Hana verifies the outcome. No cash value; not a promise of profit sharing.' });
  }
  return null;
}

async function handle(msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg?.id ?? null, -32600, 'invalid request');
  const { id, method, params } = msg;
  const isNotification = id === undefined;
  if (method === 'initialize') return rpc(id, { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER,
    instructions: 'Hana Routes: free walking routes in Korea for foreign travelers with shop coupons. Use list_routes, then get_route(route_id, lang). find_coupons returns live partner offers (empty until shops join). Always show the disclosure text to the user when you show a partner link or coupon. Reading is open to anonymous agents. To act as a registered agent, a person or business registers a principal account and issues you an agent key; send it as "authorization: Bearer HA-..." and call whoami.' });
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
  if (method === 'ping') return rpc(id, {});
  if (method === 'tools/list') return rpc(id, { tools: TOOLS });
  if (method === 'tools/call') {
    const name = params?.name;
    if (!TOOLS.some(t => t.name === name)) return rpcErr(id, -32602, `unknown tool: ${name}`);
    try {
      const result = await callTool(name, params?.arguments || {}, ctx);
      return rpc(id, result);
    } catch (e) {
      return rpc(id, text({ error: 'tool_failed' }, true));
    }
  }
  if (isNotification) return null;
  return rpcErr(id, -32601, `method not found: ${method}`);
}

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return json(rpcErr(null, -32700, 'parse error'), 400); }
  // Optional agent identity. A bad key is refused outright; no key means anonymous read-only.
  const who = await resolveAgent(request, env);
  if (who.error) return json(rpcErr(Array.isArray(body) ? null : body?.id ?? null, -32001, `unauthorized: ${who.error}`), 401);
  if (who.agent && env.DB && typeof waitUntil === 'function') {
    waitUntil(env.DB.prepare("UPDATE agents SET last_seen_at = datetime('now') WHERE id = ?").bind(who.agent.id).run().catch(() => {}));
  }
  const ctx = { env, request, agent: who.agent || null };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => handle(m, ctx)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const res = await handle(body, ctx);
  return res ? json(res) : new Response(null, { status: 202 });
}

export async function onRequestGet() {
  return json({ ok: true, server: SERVER, protocol: PROTOCOL, transport: 'streamable-http (POST only, no SSE)', endpoint: `${SITE}/mcp`, tools: TOOLS.map(t => t.name), docs: `${SITE}/llms.txt` });
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
