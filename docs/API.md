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
