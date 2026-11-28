// POST /api/issue — Hana issues one coupon (one unique code) to one traveler.
// Auth: header "authorization: Bearer <ADMIN_KEY>" (Pages secret). Only Hana's own tools call this.
// Body: { draft_id, source?, scenario_id?, lang?, email? }
// If email is given and RESEND_API_KEY + MAIL_FROM are set, the coupon link is emailed.
// Without those secrets nothing is sent and the link is returned (email stays off until the sponsor approves a mail service).
import { json, newCode, sha256, same, readJson } from '../../lib/hana.js';

const SITE = 'https://hana-zero.pages.dev';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const MAIL = {
  en: (shop, url) => ({ subject: `Your Hana Routes coupon for ${shop}`, line1: `Here is your coupon for ${shop}. Show it at the counter before you pay.`, line2: 'After you use it, tap the same link and add a photo of your receipt. That tells us the coupon worked and unlocks your next coupon on the route.', cta: 'Open my coupon', note: 'Hana earns a commission from the shop when you use this coupon. You pay nothing to Hana.' }),
  vi: (shop, url) => ({ subject: `Phiếu giảm giá Hana Routes cho ${shop}`, line1: `Đây là phiếu của bạn cho ${shop}. Hãy đưa phiếu trước khi thanh toán.`, line2: 'Sau khi dùng, mở lại liên kết này và thêm ảnh hóa đơn. Bạn sẽ nhận phiếu tiếp theo trên hành trình.', cta: 'Mở phiếu của tôi', note: 'Hana nhận hoa hồng từ cửa hàng khi bạn dùng phiếu. Bạn không trả gì cho Hana.' }),
  ko: (shop, url) => ({ subject: `${shop} 하나 루트 쿠폰`, line1: `${shop}에서 쓸 수 있는 쿠폰이에요. 결제 전에 보여 주세요.`, line2: '사용한 뒤 같은 링크에서 영수증 사진을 올려 주세요. 다음 코스 쿠폰이 열려요.', cta: '내 쿠폰 열기', note: '이 쿠폰을 쓰면 하나는 가게로부터 수수료를 받아요. 손님이 하나에 내는 돈은 없어요.' })
};

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const sendMail = async (env, to, lang, shop, url) => {
  const m = (MAIL[lang] || MAIL.en)(shop, url);
  const html = `<div style="font-family:sans-serif;max-width:520px;margin:auto;line-height:1.55;color:#111">
<p style="color:#d23a2a;font-weight:700;letter-spacing:.04em">HANA ROUTES</p>
<p>${esc(m.line1)}</p><p>${esc(m.line2)}</p>
<p><a href="${url}" style="display:inline-block;background:#d23a2a;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">${esc(m.cta)}</a></p>
<p style="color:#555;font-size:13px">${esc(m.note)}</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: m.subject, html, text: `${m.line1}\n\n${m.line2}\n\n${url}\n\n${m.note}` })
  });
  return r.ok;
};

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.ADMIN_KEY) return json({ ok: false, error: 'not_ready' }, 503);
  const auth = request.headers.get('authorization') || '';
  if (!same(await sha256(auth), await sha256(`Bearer ${env.ADMIN_KEY}`))) return json({ ok: false, error: 'unauthorized' }, 401);

  const b = await readJson(request);
  if (!b) return json({ ok: false, error: 'bad_request' }, 400);
  const draftId = Number(b.draft_id);
  const lang = ['en', 'vi', 'ko'].includes(b.lang) ? b.lang : 'en';
  const email = b.email ? String(b.email).trim().toLowerCase() : null;
  const source = b.source ? String(b.source).slice(0, 80) : null;
  const scenario = b.scenario_id ? String(b.scenario_id).slice(0, 80) : null;
  if (!Number.isInteger(draftId)) return json({ ok: false, error: 'bad_draft' }, 400);
  if (email && !EMAIL_RE.test(email)) return json({ ok: false, error: 'bad_email' }, 400);

  const d = await env.DB.prepare(
    `SELECT d.id, d.shop_id, d.payload, d.status, s.shop_name, s.status AS shop_status
     FROM coupon_drafts d JOIN shop_registrations s ON s.id = d.shop_id WHERE d.id = ?`
  ).bind(draftId).first();
  if (!d || d.status !== 'approved' || d.shop_status !== 'partner') return json({ ok: false, error: 'draft_not_active' }, 409);

  let p = {};
  try { p = JSON.parse(d.payload); } catch {}
  if (p.limit) {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM coupons WHERE draft_id = ? AND status != 'void'`).bind(draftId).first();
    if ((n?.n || 0) >= p.limit) return json({ ok: false, error: 'limit_reached' }, 409);
  }

  let code;
  for (let i = 0; i < 5; i++) {
    code = newCode();
    try {
      await env.DB.prepare(
        `INSERT INTO coupons (code, draft_id, shop_id, source, scenario_id, lang, traveler_email) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(code, draftId, d.shop_id, source, scenario, lang, email).run();
      break;
    } catch (e) {
      if (i === 4) return json({ ok: false, error: 'code_collision' }, 500);
    }
  }

  const url = `${SITE}/c/${code}`;
  let emailed = false;
  if (email && env.RESEND_API_KEY && env.MAIL_FROM) {
    const shop = lang === 'ko' ? (p.shop_ko || d.shop_name) : (p.shop_en || p.shop_ko || d.shop_name);
    emailed = await sendMail(env, email, lang, shop, url).catch(() => false);
  }
  return json({ ok: true, code, url, emailed });
}
