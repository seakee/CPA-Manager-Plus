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
      "redeem_request_id": "<non-empty-string>",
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

- **Fact**: Passing both `redeem_request_id` and `credit_id` targets a specific credit and provides idempotency for that request ID. Upstream `openai/codex` accepts any non-empty string `redeem_request_id` (`consumeCodexRateLimitResetCredit` enforces non-empty trimmed strings), while the CPAMP UI generator (`createCodexRedeemRequestId`) emits RFC 4122 UUID v4 identifiers for fresh intents.
- **Inference / Defensive Assumption**:
  - Upstream may return count-only payloads, truncated `credits` lists (`available_count > credits.length`), expired entries still carrying `status: "available"`, or temporarily reject `credit_id` if a server variant diverges.
  - Transport timeouts, network drops, HTTP 408/5xx, HTTP 409 without an explicit terminal business code, or 2xx responses without a recognized `code` may still have mutated or delayed upstream completion; CPAMP classifies them as `outcome_unknown` and performs read-only reconciliation (`reconcileCodexResetUnknownOutcome`) rather than auto-retrying or clearing cooldowns.
  - A single read-only `GET /rate-limit-reset-credits` showing `status: "available"` after an `outcome_unknown` (`still_available_unverified`) does **not** guarantee the earlier timed-out `POST` failed — upstream may still be processing or complete it later. Therefore `still_available_unverified` and `target_redeeming` remain non-terminal guarded states until explicit terminal confirmation or an explicit user-confirmed retry reusing the **exact** persisted `(credit_id, redeem_request_id)`.
## 3. Mandatory Fail-Closed Invariants (v1 and v2)

1. **Explicit `credit_id` Only — Zero Silent Fallback**:
   - `consumeCodexRateLimitResetCredit` requires non-empty trimmed `creditId` and `redeemRequestId` (matching upstream non-empty string validation, while `createCodexRedeemRequestId()` produces RFC 4122 UUID v4), valid `authIndex`, and `!isCodexChatgptAccountIdInvalid(file)` before any HTTP request is issued.
   - Always sends `'Content-Type': 'application/json'`, `{ redeem_request_id, credit_id }`, and explicit `15_000` ms timeout without mutating caller `requestScope`.
   - Never consumes cached/snapshot credit IDs; always requires a live `GET /wham/rate-limit-reset-credits` observation (`isRealtime: true`, `creditsObserved: true`).
   - Refuses consumption (never falls back to omitting `credit_id`) on:
     - `count_only_no_details`
     - live detail fetch error or invalid payload (`invalid_payload` / `invalid_credit_payload`)
     - `no_valid_credits` / `all_credits_expired`
     - `account_mismatch` (payload or credit `account_id` differs from target account)
     - `incomplete_credit_details` in automatic v1 FEFO selection (`allowIncompleteList: false`) when `available_count > candidates.length`
     - `selected_credit_unavailable` during pre-submit revalidation (never silently switches to another card)
     - `unsupported_credit_id` (upstream 400/422 rejecting `credit_id`)
   - **Partial / Truncated List Policy (`available_count > candidates.length`)**:
     - **v1 (`allowIncompleteList: false`)**: fails closed (`incomplete_credit_details`) because global FEFO across hidden credits cannot be guaranteed.
     - **v2 (`allowIncompleteList: true`)**: permits manual selection strictly from the verified live entries returned, explicitly discloses observed-only truncation (`isListTruncated`), and labels item `0` as `Earliest observed` rather than claiming global FEFO. During unknown-outcome reconciliation, if the target credit is absent from a truncated list, reconciliation stays non-terminal (`unresolved_unknown`).
   - Consumable filter: non-empty trimmed `id`, no conflicting duplicate `id` entries, matching `accountId` when present, `resetType === 'codex_rate_limits'` (case-insensitive), `status === 'available'` (case-insensitive), valid finite positive ISO-8601 `expiresAt` strictly greater than `nowMs`, and valid `grantedAt` when non-empty.
   - Locale-independent FEFO sort (`compareConsumableCodexResetCredits`):
     1. `expiresAtMs` ascending
     2. `grantedAtMs ?? +Infinity` ascending
     3. `id` code-point ascending (`<` / `>`, never `localeCompare`)
3. **Outcome & Cooldown Discipline**:
   - CPA `POST /v0/management/reset-quota` and Manager `recoverQuotaCooldown` run **only** on explicit `reset` or `already_redeemed`, scoped strictly to the verified `authIndex` / credential.
   - If `body.credit?.id` is returned on success and differs from `requestedCreditId`, `consumedCreditMismatch` is flagged and surfaced to the user without double-consuming.
   - On `no_credit`, CPAMP never blindly forces `availableCount = 0` or wipes other cards; it marks details stale and performs a read-only live refresh to converge.
   - On `outcome_unknown`, CPAMP never auto-retries `POST /consume` and never auto-clears CPA or Manager cooldowns; it records `status: 'outcome_unknown'` in the persistent write-ahead intent journal and executes read-only reconciliation (`reconcileCodexResetUnknownOutcome`).
   - Reconciliation classifies `available` as non-terminal `still_available_unverified` (never `confirmed_unconsumed`), splits `redeeming` (`target_redeeming`, non-terminal, retry blocked) from `redeemed` (`target_redeemed`, terminal), and distinguishes `target_expired` / `target_no_longer_available` (terminal) vs `unresolved_unknown` (non-terminal).
## 4. v1 vs. v2 UX & State Machine

| Aspect | CPAMP v1 | CPAMP v2 |
| --- | --- | --- |
| Live detail verification | Mandatory fail-closed live `GET` before confirm | Mandatory fail-closed live `GET` before confirm |
| Default card selection | Deterministic FEFO earliest-expiring card (fails closed on truncated lists) | Deterministic FEFO earliest-expiring card (`Recommended · Earliest expiry`, or `Earliest observed` when truncated) |
| Manual card selection | Not exposed (FEFO only) | Accessible `radiogroup` in `CodexResetCreditModal` + clickable credit rows in `AccountQuotaTab` (truncated lists disclosed) |
| Non-FEFO safeguard | N/A | Prominent semantic warning banner when `selected.expiresAtMs > candidates[0].expiresAtMs` |
| Unknown outcome recovery | Write-ahead journal + read-only reconciliation + same-ID recovery path | Write-ahead journal + in-modal `outcome_unknown` panel with primary read-only `Verify live status` and conditional secondary `Retry same request` (only on `still_available_unverified`, locked to exact persisted `(credit_id, redeem_request_id)`) |

### State Machine (`AccountsPage.tsx` + `CodexResetCreditModal.tsx`)

```text
idle
  └─(trigger / card click)─▶ verifying (async Web Lock / lease acquire + pending intent check)
                               ├─ active pending intent in localStorage ─▶ live read-only reconcile against preserved (creditId, redeemRequestId)
                               │                                             ├─ terminal (target_redeemed / target_expired / target_no_longer_available) ─▶ clear intent (ownership-checked) + read-only summary refresh (no cooldown clear) ─▶ idle
                               │                                             ├─ target_redeeming / unresolved_unknown ─▶ update intent + open read-only outcome_unknown modal (NO retry button)
                               │                                             └─ still_available_unverified ─▶ update intent + open outcome_unknown modal (Verify live status + explicit Retry same request locked to same creditId + redeemRequestId)
                               ├─ blocked / error / lease lost ─▶ idle (ownership-checked release + audit)
                               └─ valid live cards ─▶ confirming (modal open, single redeemRequestId per intent, 20s lease keepalive)
                                                        ├─ clicked card vanished ─▶ confirming (selectedCreditId = null; explicit user pick required)
                                                        ├─ user switches card ─▶ confirming (bind fresh redeemRequestId)
                                                        ├─ user clicks Refresh ─▶ checked renew() + live GET (preserve redeemRequestId if same card; null selection if vanished)
                                                        ├─ user cancels / closes ─▶ idle (release lock + audit)
                                                        └─ user clicks Confirm ─▶ checked renew() ─▶ revalidating (locked modal; re-check mount/connection/cache/quotaGen/live file + live GET requiring exact creditId)
                                                                                    ├─ card disappeared & others remain ─▶ confirming (selectedCreditId = null + invalidated notice; NEVER silent switch)
                                                                                    ├─ blocked / error / lease lost ─▶ idle (release lock + audit)
                                                                                    └─ exact creditId verified + checked renew() ─▶ persist write-ahead pending intent (status: 'in_flight') ─▶ consuming (POST with explicit credit_id + fixed redeem_request_id)
                                                                                                                                                                                              └─▶ reconciling
                                                                                                                                                                                                    ├─ terminal POST (reset / already_redeemed / nothing_to_reset / no_credit / unsupported_credit_id / rejected) ─▶ clear pending intent (ownership-checked BEFORE UI context checks)
                                                                                                                                                                                                    │    ├─ reset / already_redeemed (if UI context current) ─▶ quota refresh + scoped cooldown clear ─▶ idle
                                                                                                                                                                                                    │    ├─ nothing_to_reset / unsupported_credit_id / rejected ─▶ idle
                                                                                                                                                                                                    │    └─ no_credit ─▶ mark stale + read-only live refresh ─▶ idle
                                                                                                                                                                                                    └─ outcome_unknown ─▶ persist status: 'outcome_unknown' immediately ─▶ read-only reconcile (ALWAYS persists result even after unmount / connection switch / reload)
                                                                                                                                                                                                                            ├─ terminal (target_redeemed / target_expired / target_no_longer_available) ─▶ clear intent + read-only summary refresh (no cooldown clear) ─▶ idle
                                                                                                                                                                                                                            └─ non-terminal (still_available_unverified / target_redeeming / unresolved_unknown) ─▶ update intent (keep guard intact) ─▶ outcome_unknown (modal if context current)
```

### Explicit Same-Intent Retry (`handleCodexResetRetrySameIntent`)

- Available **only** when `unknownOutcomeStatus === 'still_available_unverified'` and explicitly triggered by the user clicking **Retry same request** (`data-codex-reset-retry-same="true"`).
- Blocked while `target_redeeming`, `unresolved_unknown`, or any other non-terminal state; cannot switch to another `credit_id` and never generates a new `redeem_request_id`.
- Transitions through live `revalidating` first: if live GET now reports `target_redeemed` / `target_expired` / `target_no_longer_available` (e.g., delayed upstream completion of the earlier timed-out POST), clears the intent and exits without sending a second `POST`; if `target_redeeming` or `unresolved_unknown`, returns to `outcome_unknown`; only if still `still_available_unverified` does it re-persist `status: 'in_flight'` and dispatch `POST /consume` with the exact persisted `(credit_id, redeem_request_id)`.

## 5. Concurrency Scope Boundaries & Privacy-Safe Audit

- **Client Lock, Web Locks & Keepalive (`resetCreditLock.ts` + `AccountsPage.tsx`)**:
  - Key: ``accountId ? `${connectionFingerprint}::codex-account::${accountId}` : `${connectionFingerprint}::codex-cred::${storeKey}` ``.
  - `acquireCodexResetLockWithWebLock` combines atomic cross-tab `navigator.locks.request(..., { ifAvailable: true })` (where supported) with `localStorage` lease records (`cpamp:codex-reset-credit-lock:v1:`, 60s TTL, owner-verified `renew()` and `release()`), synchronous in-memory `pendingAcquireLeases` to prevent concurrent async re-entry, and graceful memory-only degradation if `localStorage` throws or is unavailable.
  - `renew()` verifies active Web Lock retention (when acquired), in-memory ownership, and `localStorage` read-back `ownerId` before returning `true`.
  - While the modal is active in `confirming` or `outcome_unknown`, a keepalive heartbeat renews the lease every `20_000` ms. Every refresh, verify, revalidation, and `POST /consume` checks `if (!tx.lockHandle.renew())` and fails closed (`lock_busy`) without issuing `POST /consume` if renewal fails.
  - Cleanup (`releaseCodexResetTransaction`) is ownership-checked by both `transactionId` and `lockHandle` so a stale deferred request resolving after a connection switch never strips a newer transaction's `resettingQuotaKeys` busy state, lock entry, or modal.
  - **Write-Ahead Pending Intent Journal (`cpamp:codex-reset-pending:v2:`)**:
    - Persisted in shared `localStorage` (with in-memory fallback when storage fails) **immediately before** `POST /consume` (`status: 'in_flight'`), with **zero TTL auto-clearing**, surviving browser reloads, unmounts, connection switches, and tab switches.
    - Post-`POST` settlement updates or clears the pending intent (ownership-checked by `transactionId`) **before** any UI mount, `connectionFingerprint`, `cacheGeneration`, or modal ref checks so background completion/reconciliation is never discarded on navigation.
    - Automatic `reset-records` detail auto-fetch skips while a pending intent exists; `loadCodexResetCreditDetails`, `refreshQuotaForRow(..., 'detail')`, and `resetCodexQuotaForRow` reconcile against the persisted intent and clear it **only** on terminal outcomes (`reset`, `already_redeemed`, `nothing_to_reset`, `no_credit`, `unsupported_credit_id`, `rejected`, `target_redeemed`, `target_expired`, `target_no_longer_available`).
    - **Boundary**: Browser-level locks and `localStorage` journals cannot coordinate across separate browsers, devices, or external CLI sessions. Cross-device safety relies on pre-submit live revalidation and upstream single-ID `redeem_request_id` idempotency.
- **Audit (`resetCreditAudit.ts`)**:
  - Records bounded (50-entry) sanitized structured entries to `sessionStorage` and `console.info`, redacting Bearer/Basic tokens (including trailing base64 `=` padding), JWTs, API/session keys, and structured/JSON-quoted secret fields. Never logs raw headers, cookies, or full upstream payloads. Records `consumedCreditId: consumeResult.consumedCreditId ?? null` verbatim without coercing missing echoes.

## 6. Maintenance Rules

1. Never remove `credit_id` from `POST /wham/rate-limit-reset-credits/consume` or add fallback retries without `credit_id`.
2. Keep `compareConsumableCodexResetCredits` strictly locale-independent (`expiresAtMs` -> `grantedAtMs ?? +Infinity` -> code-point `id`).
3. Keep `resettingQuotaKeysRef` (`Map<string, string>` keyed by `${CODEX_CONFIG.type}:${storeKey}`) ownership-checked by `transactionId` alongside `activeCodexResetLocksRef` handle identity so stale resolutions after connection changes never remove a newer transaction's busy state or lock.
4. Keep write-ahead pending intent updates (`recordCodexResetPendingIntent` / `updateCodexResetPendingIntent` / `clearCodexResetPendingIntent`) ownership-checked by `transactionId` and decoupled from UI mount/connection lifetime checks.
5. Any UI updates to `CodexResetCreditModal` or `AccountQuotaTab` must conform strictly to `docs/development/ui-design-system.md` and pass `npm run check:design-tokens`.
6. Keep all four locale catalogs (`en.json`, `zh-CN.json`, `zh-TW.json`, `ru.json`) in key/placeholder parity without i18next plural suffix collisions, verified via `npx vitest run tests/localePluralForms.test.mjs`.
