# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product with a web app (repo: `github.com/prchdev/PayByCard`, develop branch) sharing the same backend/API; "PBC"-prefixed headers indicate a branded platform.
- "My Cards" feature: users upload card photos per side (front/back); tap a submitted photo to view full-size.
- Payment flow: gateway runs in a WebView inside a Modal; status verified on dismissal before marking success/failure.
- Backend uses Supabase storage with a private photo bucket; card photo viewing requires short-lived (~1 hour) signed URLs.
- Transaction history shows full payment lifecycle; invoice download added for mobile, reusing the website's invoice API.

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; naming conventions shared with web app.

## Visual design & UX direction

- Card detail: per-side photo slots via picker flow (`pickAndUpload`); tap-to-view full photo.
- Payment screen's close (X) is the intended exit; hardware back should not exit during payment.
- Status pills color-coded: amber for pending/review, blue for settlement, red for failures, green for completed/refunded. Filter chips for statuses in transaction history; dashboard recent list shares labels.
- Expanded transaction card shows refund details (refund date/time, refund reference, UTR, 5–7 business day note for pending) and completed details (completion/settlement date/time, payout reference, UTR). Download Invoice button with spinner while generating; failures shown inline.

## Decisions, constraints & rationale

- Invoice download (mobile): calls same invoice function as website with payment id; function returns base64 PDF (refund-style for refunds, settlement-style for completed); mobile decodes base64 to bytes and writes via expo's new `File`/`Paths` file-system API, then opens share/save sheet. App-side only; reaches users on next app release.
- Transaction API (`get-user-transactions`) already returns payout details (refund reference, UTR, dates) — no server change needed for refund/completed detail display.
- Private bucket: stored paths not directly viewable; `get-user-cards` converts photos to signed URLs before returning (blank-preview fix).
- Deploy only the specific function changed, syncing disk copies first (upload's disk copy is stale); never blanket-deploy.
- Photo path format: `userId/cardId/side.jpg`; upload field name is `side` (not `photoSide`); `userId` appended as fallback if `x-pbc-session` header missing.
- Auth uses `Authorization` plus `x-pbc-session` header; server derives user from session token.
- Android back disabled during payment WebView via `BackHandler` effect; Modal has no-op `onRequestClose` safety net.
- Status derivation: Card Verification Pending vs In Review distinguished by photo submission; same for Merchant KYC Pending vs In Review; Settlement Pending vs In Progress distinct; refund payments show To Be Refund until completed; also Refunded and Completed. Cards table read to derive card-status stages.
- Pre-existing CSS import typecheck error is known/unrelated; typecheck otherwise clean.

## Open questions & assumptions

- Assumption: web and mobile mirror each other in upload field names/payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` reliably set on all authenticated mobile requests; `userId` fallback is a safety net.
- Assumption: ~1 hour signed URL expiry acceptable; no refresh strategy for long view sessions.
- Unresolved: whether back presses during payment should warn instead of being silently swallowed.
- Unresolved: behavior of legacy photos (pre-current path format).
- Unverified: new status stages appear correctly for edge cases in production data.
- Unverified: invoice PDF rendering and share/save flow on real devices across Android/iOS.