// Cloudflare Pages Function: POST /api/coupon-draft
// A shop submits a coupon design for Hana's review. Nothing is published until Hana approves.
// D1 binding: DB. Schema: db/schema.sql (coupon_drafts)

const TYPES = new Set(['percent', 'amount', 'gift', 'bogo', 'set', 'time']);
const TEXT = { shop_ko: 40, shop_en: 40, area: 40, gift_ko: 40, gift_en: 40, bogo_ko: 40, bogo_en: 40, set_ko: 40, set_en: 40, excluded: 300, valid_until: 10, time_from: 5, time_to: 5 };
const NUM = { percent: [0, 70], amount: [0, 200000], set_regular: [0, 10000000], set_price: [0, 10000000], min_spend: [0, 10000000], limit: [1, 10000], commission: [1, 30] };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: '접수 시스템이 아직 준비 중이에요.' }, 503);
  let input;
  try { input = await request.json(); } catch { return json({ ok: false, error: '잘못된 요청이에요.' }, 400); }

  if (!TYPES.has(input.type)) return json({ ok: false, error: '쿠폰 종류를 골라 주세요.' }, 400);
  const row = { type: input.type };
  for (const [k, max] of Object.entries(TEXT)) {
    const s = typeof input[k] === 'string' ? input[k].trim() : '';
    if (s.length > max) return json({ ok: false, error: '입력이 너무 길어요.' }, 400);
    row[k] = s || null;
  }
  for (const [k, [lo, hi]] of Object.entries(NUM)) {
    const raw = input[k];
    if (raw === undefined || raw === '') { row[k] = null; continue; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < lo || n > hi) return json({ ok: false, error: '숫자를 확인해 주세요.' }, 400);
    row[k] = n;
  }
  if (!row.shop_ko) return json({ ok: false, error: '가게 이름을 적어 주세요.' }, 400);
  if (row.type === 'set' && !(row.set_price < row.set_regular)) return json({ ok: false, error: '쿠폰 가격이 원래 가격보다 낮아야 해요.' }, 400);
  if (row.valid_until && !/^\d{4}-\d{2}-\d{2}$/.test(row.valid_until)) return json({ ok: false, error: '유효기간을 확인해 주세요.' }, 400);

  await env.DB.prepare(
    `INSERT INTO coupon_drafts (type, payload, status) VALUES (?, ?, 'review')`
  ).bind(row.type, JSON.stringify(row)).run();

  return json({ ok: true });
}

export async function onRequest() {
  return json({ ok: false, error: 'POST만 받아요.' }, 405);
}
