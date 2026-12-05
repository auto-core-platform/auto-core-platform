# CTI-Light evaluation: caller number to customer and open orders (AUT-1143)

Status: findings, evaluation only. No runtime code, schema change or endpoint in this ticket.
Source: Navigator DMS analysis (2026-12-01, recommendation N4). Related: AUT-372 (E.164, SMS channel).

## Recommendation (short)

Build the **click-to-open lookup first** and skip telephony protocols. A phone system (or a bookmark/softphone "open URL on incoming call" rule) opens `/customers/lookup?phone=<caller number>` in the counter staff's browser. ACP normalises the number, matches **exactly one** customer within the tenant and shows the customer card with open orders. Zero or several matches show "unknown" or a pick list, never a guess. A per-tenant flag (default off) hides the UI and denies the endpoint. Webhook and TAPI helper stay out until a pilot shows the URL approach is not enough.

## 1. Integration options surveyed

Based on general knowledge of the product classes; vendor capabilities must be confirmed with the pilot customer's actual phone provider before the first implementation ticket starts (see open questions).

| Option | How the number arrives | Fits | Effort and risk |
|---|---|---|---|
| A. Click-to-open URL | PBX or softphone client opens a configured URL with a `{caller}` placeholder on an incoming call | Most cloud PBX and softphone clients offer "open URL / CRM popup on call" | Smallest. ACP only needs one page; works with the staff member's logged-in session, no inbound network exposure. |
| B. Outbound webhook | PBX POSTs call events to an ACP endpoint | Cloud PBX with API/webhook support | Needs a public endpoint, per-tenant secret, signature check, replay protection, and a way to push the result to the right user's screen (SSE/websocket). Much larger. |
| C. TAPI / desktop helper | Windows TAPI driver or helper tool on the counter PC reads the line and opens a URL or calls ACP | On-prem PBX (typical older Austrian workshop setups) | Needs installed software per PC; support burden. A helper would in the end just do option A. |
| D. Manual paste | Staff pastes/types the number into search | Always | Already possible through global search (see section 2). |

Conclusion: A covers cloud PBX and, through a thin helper, on-prem. B and C are later options, not part of the smallest cut.

## 2. What ACP has today for phone matching

Checked on `main` (ca30847e):

- `Customer.phone` (free text) and `Customer.phone_digits` (AUT-698), written by every customer write path via `withPhoneDigits` in `apps/core-api/src/customer/customer-phone.util.ts`; indexed `(tenant_id, phone_digits)` and trigram on `phone`.
- `normalizePhone`: strips non-digits; `+43` / `0043` / leading `43` become national `0…`; other `00<cc>` prefixes drop `00` and keep the country code. Known gap: this is **not E.164**. Foreign numbers are stored without `+` and a leading-`43` national number is ambiguous, so equality is only safe on a canonical form.
- Global search (`apps/core-api/src/search/providers/customer-match.ts`) matches phone in tiers (including contains/tail variants). That is fine for typeahead, but **partial matching is exactly what the anti-criterion forbids** for call assignment.
- Duplicate check has a phone probe (`customer-duplicate-check.phone-probe.ts`), also tail/variant based.
- `CustomerContactPoint` (consent model, AUT-374) holds encrypted SMS/email addresses; AUT-372 adds validated E.164 for SMS. Not usable for lookup until populated; plain `Customer.phone` remains the source for CTI-Light.
- Only one phone per customer. Several customers can share a number (family, company switchboard), so uniqueness is not guaranteed. No telephony or call-event code exists.
- Open orders: `WorkshopOrder` (`customer_id`, `bill_to_customer_id`, `status`). "Open" proposal: status in `SCHEDULED`, `INTAKE`, `IN_PROGRESS` (completed but not invoiced is a product decision, see open questions).

## 3. Smallest viable integration

1. Flag `cti_lookup_enabled` per tenant, default off.
2. Endpoint `GET /customers/lookup?phone=` (authenticated, tenant-scoped, permission-gated like customer read). Flag off: denied (403/404, same as other disabled features). Rules:
   - Normalise input with the same canonical function as the stored key; require full-number equality on `phone_digits`, no tail/contains/trigram.
   - Exactly one customer: return the customer plus open orders. Several: return a pick list (names only, no auto-open). None, empty or unparseable input: "unknown".
   - Never match on a partial number, short number (for example fewer than 6 digits), or number withheld.
3. Web page `/customers/lookup`: renders result state; hidden entirely when flag off (also Cmd+K entry). Customer card reuse where possible.
4. Docs for setup of the URL placeholder in common PBX clients (after pilot confirmation).

No new tables. Normalisation upgrade to E.164 comes from AUT-372 and improves match quality, but is not a blocker: a stored `phone_digits` equality on the canonical form is enough for the first cut, and results stay "unknown" when ambiguous.

## 4. Ticket cut

Every ticket carries these shared rules: per-tenant flag `cti_lookup_enabled` (default off), on/off tests, anti-criterion "never assign a call to a customer on a partial or ambiguous number match", tests only with synthetic data (no real names or numbers), i18n DE/EN, 375/1280 e2e, Cmd+K where a page is added.

**T1: Tenant flag `cti_lookup_enabled`**
- Scenarios: WHEN flag off THEN endpoint denied and UI entry hidden; WHEN on THEN both available; WHEN toggled THEN behaviour switches without redeploy.
- Anti-criteria: default off for existing and new tenants; flag only changeable by tenant admins.
- Tests: on/off, role matrix 403.

**T2: Exact-match lookup endpoint**
- Scenarios: WHEN a known number is sent THEN one customer with open orders is returned; WHEN unknown, empty or matching several customers THEN no customer is returned (empty or candidate list); WHEN flag off or no number THEN denied or unchanged.
- Anti-criteria: no partial, tail, contains or trigram match; no cross-tenant match; no call assigned on ambiguity; ambiguous list shows no order data.
- Tests: normalisation variants (`+43`, `0043`, national, spaces), two customers with the same number, other-tenant number, flag on/off, role matrix 403.

**T3: Lookup page and customer card hand-over (UI)**
- Scenarios: WHEN URL opened with a known number THEN the customer card with open orders opens; WHEN unknown THEN "unknown" with link to create customer prefilled; WHEN several THEN pick list.
- Anti-criteria: never auto-open a customer on ambiguity; flag off hides page and Cmd+K action; number in URL must not leak into logs/analytics beyond the existing access log policy.
- Tests: 375/1280 e2e with named screenshot attachments, DE/EN, flag on/off.

**T4: Normalisation hardening (depends on AUT-372, optional)**
- Scenarios: WHEN a foreign number is stored or looked up THEN it compares in E.164 form; WHEN a legacy number cannot be resolved to a country THEN it is not matched.
- Anti-criteria: no guessed country prefix.
- Tests: Austrian, German, foreign, malformed; flag on/off for lookup behaviour.

**T5 (later, only if pilot needs it): PBX webhook receiver**
- Own evaluation of security and push-to-screen first; per-tenant flag as above; signed requests, replay protection, no auto-assignment.

## 5. Open questions

- Which phone system does the pilot customer use and does it support an open-URL-on-call rule?
- Should "open" include completed-but-not-invoiced orders?
- Is a customer's single phone field enough, or do mobile and landline need separate fields (relates to AUT-372)?

## Scope check

Docs only: no runtime code, no schema change, no new endpoints. Examples use synthetic data; no real customer names or phone numbers appear here.
