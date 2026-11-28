// Cloudflare Pages Function: POST /api/shop-register
// Stores a shop's self-registration in D1 (binding name: DB). Schema: db/schema.sql
// No secrets live here. The D1 binding is configured in the Cloudflare Pages project.

const FIELDS = {
  shop_name: { required: true, max: 80 },
  category: { required: true, max: 40 },
  address: { required: true, max: 160 },
  hours: { max: 120 },
  languages: { max: 80 },
  discount: { max: 60 },
  commission: { max: 60 },
  conditions: { max: 500 },
  contact_name: { required: true, max: 40 },
  phone: { required: true, max: 20 },
  email: { max: 120 },
  referrer: { max: 60 },
  biz_no: { max: 12 },
  biz_owner: { max: 40 },
  biz_type: { max: 40 },
  biz_item: { max: 40 },
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

// Korean business registration number checksum (10 digits).
function validBizNo(d) {
  if (!/^[0-9]{10}$/.test(d)) return false;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * w[i];
  sum += Math.floor((Number(d[8]) * 5) / 10);
  return (10 - (sum % 10)) % 10 === Number(d[9]);
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: '접수 시스템이 아직 준비 중이에요.' }, 503);

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ ok: false, error: '잘못된 요청이에요.' }, 400);
  }

  // Honeypot: bots fill hidden fields. Pretend success, store nothing.
  if (typeof input.website === 'string' && input.website.trim() !== '') return json({ ok: true });

  if (input.consent !== true) return json({ ok: false, error: '개인정보 수집·이용 동의가 필요해요.' }, 400);

  const row = {};
  for (const [key, rule] of Object.entries(FIELDS)) {
    const raw = typeof input[key] === 'string' ? input[key].trim() : '';
    if (rule.required && !raw) return json({ ok: false, error: '필수 항목이 비어 있어요.' }, 400);
    if (raw.length > rule.max) return json({ ok: false, error: '입력이 너무 길어요.' }, 400);
    row[key] = raw || null;
  }
  if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
    return json({ ok: false, error: '이메일 형식을 확인해 주세요.' }, 400);
  }
  if (row.biz_no) {
    const digits = row.biz_no.replace(/[^0-9]/g, '');
    if (!validBizNo(digits)) return json({ ok: false, error: '사업자등록번호를 확인해 주세요.' }, 400);
    row.biz_no = `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
  }
  if (!/^[0-9+\-\s()]{8,20}$/.test(row.phone)) {
    return json({ ok: false, error: '휴대폰 번호 형식을 확인해 주세요.' }, 400);
  }

  // Simple abuse limit: at most 5 registrations per phone number.
  const { results } = await env.DB.prepare('SELECT COUNT(*) AS n FROM shop_registrations WHERE phone = ?')
    .bind(row.phone)
    .all();
  if (results && results[0] && results[0].n >= 5) {
    return json({ ok: false, error: '이미 여러 번 등록하셨어요. 확인 후 연락드릴게요.' }, 429);
  }

  await env.DB.prepare(
    `INSERT INTO shop_registrations
     (shop_name, category, address, hours, languages, discount, commission, conditions,
      contact_name, phone, email, referrer, biz_no, biz_owner, biz_type, biz_item, consent_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'new')`
  )
    .bind(
      row.shop_name, row.category, row.address, row.hours, row.languages, row.discount,
      row.commission, row.conditions, row.contact_name, row.phone, row.email, row.referrer,
      row.biz_no, row.biz_owner, row.biz_type, row.biz_item
    )
    .run();

  return json({ ok: true });
}

export async function onRequest() {
  return json({ ok: false, error: 'POST만 받아요.' }, 405);
}
