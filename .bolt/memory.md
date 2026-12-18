# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product with a web app (repo: `github.com/prchdev/PayByCard`, develop branch) sharing the same backend/API; "PBC"-prefixed headers indicate a branded platform.
- "My Cards" feature: users upload card photos per side (front/back); tap a submitted photo to view full-size.
- Payment flow: gateway runs in a WebView inside a Modal; status verified on dismissal before marking success/failure.
- Backend uses Supabase storage with a private photo bucket; card photo viewing requires short-lived (~1 hour) signed URLs.
- Transaction history shows full payment lifecycle; invoice download available on mobile, reusing the website's invoice API.

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; naming conventions shared with web app.

## Visual design & UX direction

- Card detail: per-side photo slots via picker flow (`pickAndUpload`); tap-to-view full photo.
- Payment screen's close (X) is the intended exit; hardware back should not exit during payment.
- Status pills color-coded: amber for pending/review, blue for settlement, red for failures, green for completed/refunded. Filter chips for statuses in transaction history; dashboard recent list shares labels.
- Expanded transaction view is intentionally minimal per user request: Completed shows only Completion Date and UTR Number; Refunded shows only Refund Id and Refund Date. "To Be Refund" shows refund date once complete plus a 5–7 business day note. Download Invoice button on Completed and Refunded, with spinner while generating; failures shown inline.
- Actionable guidance in expanded details: when status is Card Verification Pending (also Card In Review), show a highlighted note with steps "App/Website → More/Menu → My Cards → Verify Cards". When Merchant KYC Pending, show the KYC onboarding link with a Copy Link (clipboard) button that briefly confirms "Link Copied!".

## Decisions, constraints & rationale

- Invoice download (mobile): calls the website's invoice function with payment id; returns base64 PDF (refund-style for refunds, settlement-style for completed).
- Invoice hand-off UX (per user request to avoid a share prompt): on Android, a "Save to folder" system dialog lets the user pick a destination (e.g. Downloads); file saved as `invoice-<reference>.pdf`. On iOS, standard save/share sheet. Picker cancel exits quietly.
- File write uses Expo's new `File`/`Paths` file-system API (base64 to bytes); Android sharing via sharing package's storage-backed save.
- Merchant KYC link format: `{site}/merchant-onboarding?token=...`; server builds it from the onboarding token and now includes the link per pending transaction in `get-user-transactions` (server part live; app part ships on next release). Verified against real data.
- Simplified expanded detail fields driven by transaction API which already returns payout details — no server change needed for those.
- Private bucket: stored paths not directly viewable; `get-user-cards` converts photos to signed URLs before returning (blank-preview fix).
- Deploy only the specific function changed, syncing disk copies first (upload's disk copy is stale); never blanket-deploy.
- Photo path format: `userId/cardId/side.jpg`; upload field name is `side` (not `photoSide`); `userId` appended as fallback if `x-pbc-session` header missing.
- Auth uses `Authorization` plus `x-pbc-session` header; server derives user from session token.
- Android back disabled during payment WebView via `BackHandler` effect; Modal has no-op `onRequestClose` safety net.
- Status derivation: Card Verification Pending vs In Review distinguished by photo submission; Merchant KYC Pending vs In Review likewise; Settlement Pending vs In Progress distinct; refunds show To Be Refund until completed, then Refunded/Completed. Cards table read to derive card-status stages.
- Pre-existing CSS import typecheck error is known/unrelated; typecheck otherwise clean.

## Open questions & assumptions

- Assumption: web and mobile mirror each other in upload field names/payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` reliably set on all authenticated mobile requests; `userId` fallback is a safety net.
- Assumption: ~1 hour signed URL expiry acceptable; no refresh strategy for long view sessions.
- Unresolved: whether back presses during payment should warn instead of being silently swallowed.
- Unresolved: whether UTR should ever reappear in refunded view; currently omitted per user request.
- Unresolved: behavior of legacy photos (pre-current path format).
- Unverified: Android save-to-folder dialog and iOS share-sheet save behave correctly on real devices; PDF renders properly.
- Unverified: KYC link copy interaction and verification-steps note render correctly with edge-case/missing data in production.