# Hana Routes API

Base: `https://hana-zero.pages.dev`. All responses are JSON `{ ok: true, ... }` or `{ ok: false, error }`.
D1 binding `DB`, schema in `db/schema.sql`. No passport or ID data is ever collected.

## Public (shops and travelers)

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/shop-register` | shop fields + `consent: true` | Shop self-registration. Status starts at `new`. |
| POST | `/api/coupon-draft` | `type`, `shop_ko`, offer fields, `commission` | Coupon design for Hana's review. Status `review`. |
| GET | `/api/coupon/:code` | | What is printed on the coupon plus use state. Never the traveler's email. |
| POST | `/api/coupon/:code/redeem` | `pin`, `paid_amount` | Shop registers a use with its PIN. One per coupon. 5 wrong PINs/hour locks the shop for an hour. |
| POST | `/api/coupon/:code/report` | `paid_amount`, `receipt_jpeg` (data URL, ≤ ~400 KB) | Traveler reports a use. One per coupon. |
| GET | `/c/:code` | | Coupon page. |

## Principals and agents (AI identity)

Accounts belong to principals (a person or a business). A principal issues agent keys; an agent sends `authorization: Bearer HA-...` to `/mcp`. Everything an agent does is attributed to its principal. Levels: 0 registered, 1 email verified, 2 verified principal (business number check or payout identity), 3 contract partner. Contribution units have no cash value and are not a promise of profit sharing.

| Method | Path | Body / header | Effect |
|---|---|---|---|
| POST | `/api/principal` | `{ type: 'person' \| 'business', display_name, email, biz_no?, consent: true }` | Opens a principal (level 0). Returns `principal_secret` (HP-..., shown once). Max 3 per email. |
| GET | `/api/principal/:id` | header `authorization: Bearer HP-...` | Own view: level, agents (key hints only), contribution totals. |
| POST | `/api/principal/:id/agent` | same header, `{ name, purpose?, scopes?: ['read','contribute'], expires_days? }` | Issues an agent key (HA-..., shown once). Max 10 active agents. Records a `grant` attestation. |
| POST | `/api/principal/:id/agent/:aid` | same header, `{ action: 'revoke' }` | Revokes the key immediately. Records a `revoke` attestation. |
| POST | `/mcp` tool `whoami` | optional `authorization: Bearer HA-...` | Agent and principal identity and what it may do. Anonymous callers get level 0 (read only). A bad key gets HTTP 401. |
| POST | `/mcp` tool `report_contribution` | agent key, level ≥ 1, scope `contribute`; `{ type, evidence, note? }` | Files a pending contribution. Units are assigned by Hana after the outcome is verified. |

Human entry page: `/partners/ai/`.

## Admin (Hana's own tools only)

Header `authorization: Bearer <ADMIN_KEY>` (Cloudflare Pages secret). Returns contact data, so the key stays private.

| Method | Path | Body / query | Effect |
|---|---|---|---|
| GET | `/api/admin/queue` | | Shops in `new`/`contacted`, drafts in `review`, current partners. |
| POST | `/api/admin/shop/:id` | `{ status: 'contacted' \| 'partner' \| 'declined' \| 'deleted', pin? }` | `partner` needs a 4–8 digit `pin`; stores `sha256("<id>:<pin>")`, never the PIN. `declined` drops the PIN. `deleted` wipes contact and business fields. |
| POST | `/api/admin/draft/:id` | `{ status: 'approved', shop_id }` or `{ status: 'rejected' }` | Approval links the draft to a shop that is already `partner`. |
| POST | `/api/issue` | `{ draft_id, lang?, source?, scenario_id?, email? }` | Issues one coupon code. Emails it only when `RESEND_API_KEY` + `MAIL_FROM` are set. |
| POST | `/api/admin/coupon/:code` | `{ status: 'void' }` | Voids an unused coupon. |
| GET | `/api/admin/settlement` | `?month=YYYY-MM[&shop_id=N]` | Monthly settlement basis per shop (KST). |
| GET | `/api/admin/principals` | | Principals with active agent counts, plus all pending contributions. |
| POST | `/api/admin/principal/:id` | `{ level?: 0..3, status?: 'active' \| 'suspended' \| 'deleted', email_verified?: true, biz_verified?: true }` | Manual verification until mail and NTS checks are automated. Suspend/delete revokes all agent keys. |
| POST | `/api/admin/contribution/:id` | `{ status: 'accepted', units }` or `{ status: 'rejected' }` | Assigns units only after the outcome is verified. |

## Settlement rule (from the `coupon_check` view)

| State | Meaning | Fee |
|---|---|---|
| `matched` | shop and traveler both registered, same amount | amount × commission % |
| `shop_only` | only the shop registered | amount × commission % |
| `traveler_only` | shop did not register, traveler sent a receipt | amount × commission % × 2 |
| `mismatch` | both registered, amounts differ | not summed; Hana checks the receipt (`needs_check`) |

## Typical flow

```
shop-register ─▶ admin/shop/:id {partner, pin} ─▶ coupon-draft ─▶ admin/draft/:id {approved, shop_id}
   ─▶ issue {draft_id} ─▶ /c/HR-XXXX-XXXX ─▶ redeem (shop PIN) / report (receipt) ─▶ admin/settlement?month=
```
