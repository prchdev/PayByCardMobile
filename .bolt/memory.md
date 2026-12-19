# Project memory

## Product intent & audience

- Expo (React Native) mobile app, companion to a web app (repo: `github.com/prchdev/PayByCard`, develop branch) sharing the same Supabase backend/edge functions; "PBC"-prefixed headers indicate a branded platform.
- "My Cards" feature: users upload card photos per side (front/back); tap a submitted photo to view full-size.
- Payment flow: gateway runs in a WebView inside a Modal; status verified on dismissal before marking success/failure.
- Transaction history shows full payment lifecycle; invoice download available on mobile, reusing the website's invoice API.
- "My Rewards" screen mirrors the website's User Dashboard → My Rewards page, under More menu below My Cards; synced via shared edge functions.
- Expected dates feature: mobile mirrors the website's settlement/refund date logic in Make Payment summary/success and transaction history.

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; naming conventions shared with the web app.

## Visual design & UX direction

- Card detail: per-side photo slots via picker flow (`pickAndUpload`); tap-to-view full photo.
- Payment screen's close (X) is the intended exit; hardware back should not exit during payment.
- Status pills color-coded: amber for pending/review, blue for settlement, red for failures, green for completed/refunded. Filter chips in transaction history; dashboard recent list shares labels.
- Expanded transaction view intentionally minimal: Completed shows only Completion Date and UTR Number; Refunded shows only Refund Id and Refund Date. "To Be Refund" shows refund date once complete plus 5–7 business day note. Download Invoice button on Completed and Refunded, with spinner; failures inline.
- Expected dates UI: confirm-payment summary and success card show "Expected Settlement Date" row; transaction details show it only for in-progress statuses — never for terminal states (Completed, Refunded, To Be Refund, Failed, Transaction Failed, cancelled). "Expected Refund Date" appears below To Be Refund details.
- Actionable guidance: pending/review statuses show highlighted steps ("App/Website → More/Menu → My Cards → Verify Cards"); Merchant KYC Pending shows onboarding link with Copy Link + "Link Copied!" confirmation.
- My Rewards follows app theme: gift icon menu entry; summary card with active amount/count and Redeem button (enabled only when eligible); three tabs (Active, Claimed/Expired, Redemption) with counts and Refresh; redeem dialog validates multiples of 100, balance, minimum; success reloads and jumps to Redemption tab.

## Decisions, constraints & rationale

- Settlement/refund date logic: shared `settlementDate.ts` util — instant/same-day = transaction time + 2h; T+N = N working days (weekends + banking holidays skipped) at 11:00 PM IST; T+0 = same/next working day. Expected Refund Date = transaction date + 14 days. Holidays from shared `get-banking-holidays` edge function (single source of truth for web + mobile); no server changes needed.
- Expected Settlement Date deliberately hidden for Failed/Transaction Failed (incl. cancelled), matching website logic.
- My Rewards reuses shared `get-my-rewards` and `redeem-rewards` edge functions; balances sync across platforms.
- Invoice download (mobile): website's invoice function with payment id; returns base64 PDF. Android "Save to folder" dialog (`invoice-<reference>.pdf`), iOS save/share sheet; picker cancel exits quietly. Uses Expo's new `File`/`Paths` API.
- Merchant KYC link format: `{site}/merchant-onboarding?token=...`; server includes link per pending transaction in `get-user-transactions`.
- Private photo bucket: `get-user-cards` returns signed URLs (~1 hour). Photo path: `userId/cardId/side.jpg`; upload field name `side`; `userId` fallback if `x-pbc-session` header missing.
- Auth uses `Authorization` plus `x-pbc-session` header; server derives user from session token.
- Android back disabled during payment WebView via `BackHandler` effect; Modal has no-op `onRequestClose` safety net.
- Status derivation: Card Verification Pending vs In Review by photo submission; Merchant KYC Pending vs In Review likewise; Settlement Pending vs In Progress distinct; To Be Refund until completed, then Refunded/Completed.
- Payment resume flow (fixed bug): on Pay screen load, a stored "pending payment" marker was replayed; if the abandoned payment had ended failed/cancelled, the screen immediately showed "Payment Failed" while the user picked a beneficiary. Fix: failed/cancelled abandoned payments no longer hijack the screen (visible only in history); pending markers older than a day are ignored; pending marker is cleaned up if the gateway fails to open.
- Deploy only the specific function changed, syncing disk copies first; never blanket-deploy.
- Pre-existing CSS import typecheck error is known/unrelated; typecheck otherwise clean.

## Open questions & assumptions

- Assumption: web and mobile mirror each other in upload field names/payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` reliably set on all authenticated mobile requests; `userId` fallback is a safety net.
- Assumption: ~1 hour signed URL expiry acceptable; no refresh strategy for long view sessions.
- Unresolved: whether back presses during payment should warn instead of being silently swallowed.
- Unresolved: whether UTR should reappear in refunded view; currently omitted per user request.
- Unresolved: behavior of legacy photos (pre-current path format).
- Unverified: the payment resume-flow fix on device — confirm no spurious "Transaction Failed" right after beneficiary selection; also whether abandoned failed payments should ever surface a notice instead of only appearing in history.
- Unverified: Android save-to-folder and iOS share-sheet save on real devices; PDF renders properly.
- Unverified: KYC link copy interaction and verification-steps note with edge-case/missing data.
- Unverified: My Rewards screen end-to-end on device; expected settlement/refund dates end-to-end on device (holiday fetch, edge cases like holidays landing on T+0/last day); new failed-status date hiding on device.