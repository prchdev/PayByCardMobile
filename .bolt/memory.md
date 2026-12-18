# Project memory

## Product intent & audience

- Expo (React Native) mobile app, companion to a web app (repo: `github.com/prchdev/PayByCard`, develop branch) sharing the same Supabase backend/edge functions; "PBC"-prefixed headers indicate a branded platform.
- "My Cards" feature: users upload card photos per side (front/back); tap a submitted photo to view full-size.
- Payment flow: gateway runs in a WebView inside a Modal; status verified on dismissal before marking success/failure.
- Transaction history shows full payment lifecycle; invoice download available on mobile, reusing the website's invoice API.
- "My Rewards" feature (new): mobile screen mirrors the website's User Dashboard → My Rewards page, placed under More menu directly below My Cards. Mobile app and website stay in sync by calling the same shared edge functions.

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; naming conventions shared with the web app.

## Visual design & UX direction

- Card detail: per-side photo slots via picker flow (`pickAndUpload`); tap-to-view full photo.
- Payment screen's close (X) is the intended exit; hardware back should not exit during payment.
- Status pills color-coded: amber for pending/review, blue for settlement, red for failures, green for completed/refunded. Filter chips for statuses in transaction history; dashboard recent list shares labels.
- Expanded transaction view intentionally minimal per user request: Completed shows only Completion Date and UTR Number; Refunded shows only Refund Id and Refund Date. "To Be Refund" shows refund date once complete plus a 5–7 business day note. Download Invoice button on Completed and Refunded, with spinner while generating; failures inline.
- Actionable guidance: Card Verification Pending / Card In Review show highlighted steps ("App/Website → More/Menu → My Cards → Verify Cards"); Merchant KYC Pending shows onboarding link with Copy Link (clipboard) + "Link Copied!" confirmation.
- My Rewards screen follows app's existing look/theme/layout: gift icon menu entry matching More menu style; summary card with total active amount/count and Redeem button (enabled only when redemption on and balance ≥ minimum); helper text ("Redeem from ₹X — ₹Y more needed" / "Eligible to redeem"); three tabs (Active, Claimed/Expired, Redemption) with counts and Refresh; redeem dialog validating multiples of 100, within balance, minimum amount, with clear errors; after success, reload and jump to Redemption tab.

## Decisions, constraints & rationale

- My Rewards reuses shared edge functions `get-my-rewards` and `redeem-rewards` from the web repo — no new server work; balances/redemptions sync across platforms.
- Invoice download (mobile): calls the website's invoice function with payment id; returns base64 PDF (refund-style for refunds, settlement-style for completed).
- Invoice hand-off UX (per user request to avoid a share prompt): Android uses "Save to folder" system dialog, file saved as `invoice-<reference>.pdf`; iOS uses standard save/share sheet; picker cancel exits quietly.
- File write uses Expo's new `File`/`Paths` file-system API (base64 to bytes); Android sharing via sharing package's storage-backed save.
- Merchant KYC link format: `{site}/merchant-onboarding?token=...`; server includes link per pending transaction in `get-user-transactions` (server live; app part on next release).
- Private photo bucket: paths not directly viewable; `get-user-cards` converts photos to signed URLs (~1 hour) before returning.
- Deploy only the specific function changed, syncing disk copies first; never blanket-deploy.
- Photo path format: `userId/cardId/side.jpg`; upload field name is `side` (not `photoSide`); `userId` fallback if `x-pbc-session` header missing.
- Auth uses `Authorization` plus `x-pbc-session` header; server derives user from session token.
- Android back disabled during payment WebView via `BackHandler` effect; Modal has no-op `onRequestClose` safety net.
- Status derivation: Card Verification Pending vs In Review distinguished by photo submission; Merchant KYC Pending vs In Review likewise; Settlement Pending vs In Progress distinct; refunds show To Be Refund until completed, then Refunded/Completed.
- Pre-existing CSS import typecheck error is known/unrelated; typecheck otherwise clean.

## Open questions & assumptions

- Assumption: web and mobile mirror each other in upload field names/payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` reliably set on all authenticated mobile requests; `userId` fallback is a safety net.
- Assumption: ~1 hour signed URL expiry acceptable; no refresh strategy for long view sessions.
- Unresolved: whether back presses during payment should warn instead of being silently swallowed.
- Unresolved: whether UTR should reappear in refunded view; currently omitted per user request.
- Unresolved: behavior of legacy photos (pre-current path format).
- Unverified: Android save-to-folder dialog and iOS share-sheet save on real devices; PDF renders properly.
- Unverified: KYC link copy interaction and verification-steps note with edge-case/missing data.
- Unverified: My Rewards screen end-to-end on device (redeem flow, tab behavior, sync with website data).