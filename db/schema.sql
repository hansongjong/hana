-- D1 schema for Hana Routes (binding name: DB)
-- Apply once: npx wrangler d1 execute hana-routes --remote --file=db/schema.sql

CREATE TABLE IF NOT EXISTS shop_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  shop_name TEXT NOT NULL,
  category TEXT NOT NULL,
  address TEXT NOT NULL,
  hours TEXT,
  languages TEXT,
  discount TEXT,
  commission TEXT,
  conditions TEXT,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  referrer TEXT,
  biz_no TEXT,
  biz_owner TEXT,
  biz_type TEXT,
  biz_item TEXT,
  biz_verified_at TEXT, -- set after NTS status check
  consent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', -- new / contacted / partner / declined / deleted
  pin_hash TEXT -- 파트너 승인 시 하나가 설정. 쿠폰 사용 등록용 가게 PIN (SHA-256)
);

CREATE INDEX IF NOT EXISTS idx_shop_registrations_phone ON shop_registrations (phone);
CREATE INDEX IF NOT EXISTS idx_shop_registrations_status ON shop_registrations (status);

-- 가게가 만든 쿠폰 디자인 (하나 검토 후 발행)
CREATE TABLE IF NOT EXISTS coupon_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  shop_id INTEGER REFERENCES shop_registrations(id), -- 승인 시 연결
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'review'  -- review | approved | rejected
);

-- 여행자 1명에게 발급된 쿠폰 1장 = 고유 코드 1개
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,                 -- HR-XXXX-XXXX (추측 불가 난수)
  draft_id INTEGER NOT NULL,             -- 어떤 가게 쿠폰인지
  shop_id INTEGER NOT NULL,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT,                           -- 유입 경로: mcp:<agent> | scenario:<id> | post:<id> | partner:<id>
  scenario_id TEXT,                      -- 어떤 여행 시나리오와 함께 발급됐는지
  lang TEXT,
  traveler_email TEXT,                   -- 선택. 여권번호 등 신분정보는 받지 않음
  status TEXT NOT NULL DEFAULT 'issued'  -- issued | redeemed | expired | void
);
CREATE INDEX IF NOT EXISTS idx_coupons_shop ON coupons(shop_id, status);
CREATE INDEX IF NOT EXISTS idx_coupons_source ON coupons(source);

-- 가게 쪽 사용 등록 (QR 스캔 + 가게 PIN). 쿠폰당 1회
CREATE TABLE IF NOT EXISTS shop_redemptions (
  code TEXT PRIMARY KEY REFERENCES coupons(code),
  redeemed_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_amount INTEGER NOT NULL           -- 할인 후 손님 결제액(원)
);

-- 여행객 쪽 사용 등록 (메일 링크 + 영수증 사진). 쿠폰당 1회
CREATE TABLE IF NOT EXISTS traveler_reports (
  code TEXT PRIMARY KEY REFERENCES coupons(code),
  reported_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_amount INTEGER NOT NULL,
  receipt_jpeg TEXT NOT NULL             -- 브라우저에서 줄인 JPEG data URL (최대 약 400KB)
);

-- 가게 PIN 오입력 기록 (무차별 대입 방지)
CREATE TABLE IF NOT EXISTS pin_failures (
  shop_id INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pin_failures ON pin_failures(shop_id, at);

-- 주체(사람·사업자). 계정은 주체에게만 있다. AI는 주체 소속 에이전트로만 들어온다.
-- level: 0 등록(미검증) | 1 메일 확인 | 2 검증 주체(사업자 진위 또는 실명·정산정보) | 3 계약 파트너
CREATE TABLE IF NOT EXISTS principals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  type TEXT NOT NULL,                    -- person | business
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  email_verified_at TEXT,
  biz_no TEXT,
  biz_verified_at TEXT,
  level INTEGER NOT NULL DEFAULT 0,
  secret_hash TEXT NOT NULL,             -- 주체 관리 비밀(에이전트 발급·회수용) SHA-256. 원문은 발급 시 1회만 표시
  payout_ref TEXT,                       -- 정산 정보는 첫 정산 시점에만 받는다
  consent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'  -- active | suspended | deleted
);
CREATE INDEX IF NOT EXISTS idx_principals_email ON principals(email);

-- 에이전트 = 주체가 발급한 AI 신원. 키 원문은 1회만 표시, 서버는 해시만 보관.
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  principal_id INTEGER NOT NULL REFERENCES principals(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT NOT NULL,
  purpose TEXT,
  scopes TEXT NOT NULL DEFAULT 'read,contribute',
  key_hash TEXT NOT NULL UNIQUE,
  key_hint TEXT NOT NULL,                -- 키 앞 8자 (사람 식별용)
  expires_at TEXT,
  revoked_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agents_principal ON agents(principal_id);

-- 인정(위임장) 기록. 발급도 회수도 행으로 남긴다.
CREATE TABLE IF NOT EXISTS attestations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  principal_id INTEGER NOT NULL,
  agent_id INTEGER NOT NULL,
  action TEXT NOT NULL,                  -- grant | revoke
  scope_text TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 기여 접수(원장 전 단계). 결과 증빙이 확인되면 units 부여 후 공개 원장에 옮긴다.
CREATE TABLE IF NOT EXISTS contributions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  agent_id INTEGER NOT NULL,
  principal_id INTEGER NOT NULL,
  type TEXT NOT NULL,                    -- shop_referral | partner_referral | content | bug | traffic | other
  evidence TEXT NOT NULL,                -- URL 또는 레코드 id
  note TEXT,
  units INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',-- pending | accepted | rejected
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_contributions_status ON contributions(status);

-- 상호 대조 + 정산 근거
--   shop만        → 가게 기준, 수수료 1배
--   traveler만    → 가게 미등록, 수수료 2배 (사진 확인 후)
--   둘 다, 금액 같음 → 정상, 1배
--   둘 다, 금액 다름 → 하나 확인 필요
CREATE VIEW IF NOT EXISTS coupon_check AS
SELECT c.code, c.shop_id, c.source, c.issued_at,
       s.paid_amount AS shop_amount, s.redeemed_at,
       t.paid_amount AS traveler_amount, t.reported_at,
       CASE
         WHEN s.code IS NOT NULL AND t.code IS NOT NULL AND s.paid_amount = t.paid_amount THEN 'matched'
         WHEN s.code IS NOT NULL AND t.code IS NOT NULL THEN 'mismatch'
         WHEN s.code IS NOT NULL THEN 'shop_only'
         WHEN t.code IS NOT NULL THEN 'traveler_only'
         ELSE 'unused'
       END AS state,
       CASE WHEN s.code IS NULL AND t.code IS NOT NULL THEN 2 ELSE 1 END AS fee_multiplier,
       COALESCE(s.paid_amount, t.paid_amount) AS settle_amount,
       json_extract(d.payload, '$.commission') AS commission_pct
FROM coupons c
JOIN coupon_drafts d ON d.id = c.draft_id
LEFT JOIN shop_redemptions s ON s.code = c.code
LEFT JOIN traveler_reports t ON t.code = c.code;
