# Codex Reset Credit Precise Consumption Specification

## 1. Scope & Goal

This specification documents the verified upstream OpenAI Codex rate-limit reset credit contract, the fail-closed engineering invariants enforced across CPAMP v1 and v2, the v2 manual card selection experience, and maintenance boundaries.

## 2. Verified Upstream Contract (`openai/codex`)

### Verified Facts (Primary Upstream Sources)

Verified directly from `openai/codex`:
- `codex-rs/backend-client/src/client/rate_limit_resets.rs`
- `codex-rs/backend-client/src/types.rs`
- `codex-rs/backend-client/src/client/rate_limit_resets_tests.rs`
- `codex-rs/app-server/src/request_processors/account_processor/rate_limit_resets.rs`
- `codex-rs/app-server/README.md`
- `codex-rs/tui/src/chatwidget/usage.rs`
- Upstream PR `#30395`, PR `#30488`

1. **List endpoint**: `GET https://chatgpt.com/backend-api/wham/rate-limit-reset-credits`
   - Response JSON shape:
     ```json
     {
       "available_count": 2,
       "total_earned_count": 3,
       "credits": [
         {
           "id": "cr_...",
           "reset_type": "codex_rate_limits",
           "status": "available",
           "granted_at": "2026-06-01T00:00:00Z",
           "expires_at": "2026-06-30T00:00:00Z",
           "redeem_started_at": null,
           "redeemed_at": null,
           "title": "Bonus reset",
           "description": "..."
         }
       ]
     }
     ```
2. **Consume endpoint**: `POST https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume`
   - Request header includes `Content-Type: application/json` plus standard Codex usage headers (`Chatgpt-Account-Id` when resolved).
   - Request body accepts:
     ```json
     {
       "redeem_request_id": "<non-empty-uuid>",
       "credit_id": "<non-empty-opaque-id>"
     }
     ```
   - Response JSON shape:
     ```json
     {
       "code": "reset | already_redeemed | nothing_to_reset | no_credit",
       "credit": { "id": "cr_..." },
       "windows_reset": 2
     }
     ```
3. **Key Upstream Semantics**:
   - Omitting `credit_id` lets upstream pick an unspecified "next available credit" with **no guaranteed FEFO ordering**.
   - Returning `code: "already_redeemed"` is an idempotent success for the same `redeem_request_id`.
   - Returning `code: "no_credit"` when `credit_id` was explicitly supplied means **that specific credit is no longer available**; other valid credits may still remain on the account.

### Fact vs. Inference Boundaries

- **Fact**: Passing both `redeem_request_id` and `credit_id` targets a specific credit and provides idempotency for that request ID.
- **Inference / Defensive Assumption**:
  - Upstream may return count-only payloads, truncated `credits` lists (`available_count > credits.length`), expired entries still carrying `status: "available"`, or temporarily reject `credit_id` if a server variant diverges. CPAMP treats all of these fail-closed rather than guessing or falling back.
  - Transport timeouts, network drops, HTTP 408/5xx, HTTP 409 without an explicit terminal business code, or 2xx responses without a recognized `code` may still have mutated upstream state; CPAMP classifies them as `outcome_unknown` and performs read-only reconciliation rather than blind retries or automatic cooldown clearing.

## 3. Mandatory Fail-Closed Invariants (v1 and v2)

1. **Explicit `credit_id` Only — Zero Silent Fallback**:
   - `consumeCodexRateLimitResetCredit` requires non-empty trimmed `creditId` and `redeemRequestId`, valid `authIndex`, and `!isCodexChatgptAccountIdInvalid(file)` before any HTTP request is issued.
   - Always sends `'Content-Type': 'application/json'`, `{ redeem_request_id, credit_id }`, and explicit `15_000` ms timeout without mutating caller `requestScope`.
   - Never consumes cached/snapshot credit IDs; always requires a live `GET /wham/rate-limit-reset-credits` observation (`isRealtime: true`, `creditsObserved: true`).
   - Refuses consumption (never falls back to omitting `credit_id`) on:
     - `count_only_no_details`
     - live detail fetch error or invalid payload (`invalid_payload` / `invalid_credit_payload`)
     - `no_valid_credits` / `all_credits_expired`
     - `account_mismatch` (payload or credit `account_id` differs from target account)
     - `selected_credit_unavailable` during pre-submit revalidation (never silently switches to another card)
     - `unsupported_credit_id` (upstream 400/422 rejecting `credit_id`)
2. **Strict Card Filtering & Deterministic FEFO Order**:
   - Consumable filter: non-empty trimmed `id`, no conflicting duplicate `id` entries, matching `accountId` when present, `resetType === 'codex_rate_limits'` (case-insensitive), `status === 'available'` (case-insensitive), valid finite positive ISO-8601 `expiresAt` strictly greater than `nowMs`, and valid `grantedAt` when non-empty.
   - Locale-independent FEFO sort (`compareConsumableCodexResetCredits`):
     1. `expiresAtMs` ascending
     2. `grantedAtMs ?? +Infinity` ascending
     3. `id` code-point ascending (`<` / `>`, never `localeCompare`)
3. **Outcome & Cooldown Discipline**:
   - CPA `POST /v0/management/reset-quota` and Manager `recoverQuotaCooldown` run **only** on explicit `reset` or `already_redeemed`, scoped strictly to the verified `authIndex` / credential.
   - If `body.credit?.id` is returned on success and differs from `requestedCreditId`, `consumedCreditMismatch` is flagged and surfaced to the user without double-consuming.
   - On `no_credit`, CPAMP never blindly forces `availableCount = 0` or wipes other cards; it marks details stale and performs a read-only live refresh to converge.
   - On `outcome_unknown`, CPAMP never auto-retries `POST /consume` and never auto-clears cooldowns; it executes read-only reconciliation (`reconcileCodexResetUnknownOutcome`).

## 4. v1 vs. v2 UX & State Machine

| Aspect | CPAMP v1 | CPAMP v2 |
| --- | --- | --- |
| Live detail verification | Mandatory fail-closed live `GET` before confirm | Mandatory fail-closed live `GET` before confirm |
| Default card selection | Deterministic FEFO earliest-expiring card | Deterministic FEFO earliest-expiring card (`Recommended · Earliest expiry`) |
| Manual card selection | Not exposed (FEFO only) | Accessible `radiogroup` in `CodexResetCreditModal` + clickable credit rows in `AccountQuotaTab` |
| Non-FEFO safeguard | N/A | Prominent semantic warning banner when `selected.expiresAtMs > candidates[0].expiresAtMs` |
| Unknown outcome recovery | Read-only reconciliation + safe user notice | Read-only reconciliation + in-modal `outcome_unknown` panel with read-only `Verify live status` action only |

### State Machine (`AccountsPage.tsx` + `CodexResetCreditModal.tsx`)

```text
idle
  └─(trigger / card click)─▶ verifying (live GET + lock acquire)
                               ├─ active unknown-outcome guard ─▶ live read-only reconcile against guarded creditId
                               │                                    ├─ unresolved_unknown ─▶ outcome_unknown (preserve guard; reopen read-only modal)
                               │                                    ├─ confirmed_unconsumed ─▶ clear guard + notify ─▶ idle
                               │                                    └─ target_* changed ─▶ clear guard + read-only summary refresh (no cooldown clear) ─▶ idle
                               ├─ blocked / error / lease lost ─▶ idle (release lock + audit)
                               └─ valid live cards ─▶ confirming (modal open, single redeemRequestId per intent, 20s lease keepalive)
                                                        ├─ clicked card vanished ─▶ confirming (selectedCreditId = null; explicit user pick required)
                                                        ├─ user switches card ─▶ confirming (bind fresh redeemRequestId)
                                                        ├─ user clicks Refresh ─▶ checked renew() + live GET (preserve redeemRequestId if same card; null selection if vanished)
                                                        ├─ user cancels / closes ─▶ idle (release lock + audit)
                                                        └─ user clicks Confirm ─▶ checked renew() ─▶ revalidating (locked modal; re-check mount/connection/cache/quotaGen/live file + live GET requiring exact creditId)
                                                                                    ├─ card disappeared & others remain ─▶ confirming (selectedCreditId = null + invalidated notice; NEVER silent switch)
                                                                                    ├─ blocked / error / lease lost ─▶ idle (release lock + audit)
                                                                                    └─ exact creditId verified + checked renew() ─▶ consuming (POST with explicit credit_id + fixed redeem_request_id)
                                                                                                                                      └─▶ reconciling
                                                                                                                                            ├─ reset / already_redeemed ─▶ quota refresh + scoped cooldown clear ─▶ idle
                                                                                                                                            ├─ nothing_to_reset / unsupported_credit_id / rejected ─▶ idle
                                                                                                                                            ├─ no_credit ─▶ mark stale + read-only live refresh ─▶ idle
                                                                                                                                            └─ outcome_unknown ─▶ read-only reconcile
                                                                                                                                                                    ├─ confirmed_unconsumed ─▶ clear guard ─▶ idle
                                                                                                                                                                    ├─ target_* changed ─▶ clear guard + read-only summary refresh (no cooldown clear) ─▶ idle
                                                                                                                                                                    └─ unresolved_unknown ─▶ persist guard ─▶ outcome_unknown (modal stays open, 20s lease keepalive; Verify live status / Close only)
```

## 5. Concurrency Scope Boundaries & Privacy-Safe Audit

- **Client Lock & Keepalive (`resetCreditLock.ts` + `AccountsPage.tsx`)**:
  - Key: `accountId ? `${connectionFingerprint}::codex-account::${accountId}` : `${connectionFingerprint}::codex-cred::${storeKey}``.
  - Blocks double-clicks, same-account multi-credential collisions, and same-browser cross-tab overlaps via `localStorage` leases (60s TTL, owner-verified `renew()` and `release()`), without blocking unrelated accounts.
  - `renew()` verifies `localStorage` write success and reads back storage to confirm `ownerId` still matches before returning `true`.
  - While the modal is active in `confirming` or `outcome_unknown`, a keepalive heartbeat renews the lease every `20_000` ms and cleans up on release, unmount, connection switch, or phase change. Every refresh, verify, revalidation, and `POST /consume` checks `if (!tx.lockHandle.renew())` and fails closed (`lock_busy`) without issuing `POST /consume` if renewal fails.
  - **Enforced Unknown-Outcome Guard**: Persisted in `sessionStorage` (`15m` TTL). Automatic `reset-records` detail auto-fetch skips while the guard is active, and `resetCodexQuotaForRow` reconciles live state against the guarded `(creditId, redeemRequestId)` before clearing the guard or allowing a new selection.
  - **Boundary**: Browser-level locks cannot coordinate across separate browsers, devices, or external CLI sessions. Cross-device safety relies on pre-submit live revalidation and upstream `redeem_request_id` idempotency.
- **Audit (`resetCreditAudit.ts`)**:
  - Records bounded (50-entry) sanitized structured entries to `sessionStorage` and `console.info`, redacting Bearer/Basic tokens (including trailing base64 `=` padding), JWTs, API/session keys, and structured/JSON-quoted secret fields. Never logs raw headers, cookies, or full upstream payloads. Records `consumedCreditId: consumeResult.consumedCreditId ?? null` verbatim without coercing missing echoes.

## 6. Maintenance Rules

1. Never remove `credit_id` from `POST /wham/rate-limit-reset-credits/consume` or add fallback retries without `credit_id`.
2. Keep `compareConsumableCodexResetCredits` strictly locale-independent (`expiresAtMs` -> `grantedAtMs ?? +Infinity` -> code-point `id`).
3. Keep `resettingQuotaKeysRef` populated with `${CODEX_CONFIG.type}:${storeKey}` alongside the account-scoped lock, releasing it only when the transaction owns the active lock handle.
4. Any UI updates to `CodexResetCreditModal` or `AccountQuotaTab` must conform strictly to `docs/development/ui-design-system.md` and pass `npm run check:design-tokens`.
5. Keep all four locale catalogs (`en.json`, `zh-CN.json`, `zh-TW.json`, `ru.json`) in key/placeholder parity without i18next plural suffix collisions, verified via `npx vitest run tests/localePluralForms.test.mjs`.
