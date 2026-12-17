# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product with a web app sharing the same backend ("PBC"-prefixed headers suggest a branded platform).
- "My Cards" feature: users upload card photos per side (front/back) and can tap a submitted photo to view it full-size.
- Payment flow: gateway runs in a WebView inside a Modal; payment status is verified on dismissal before marking success/failure.
- Backend uses Supabase storage with a private photo bucket; card photo viewing requires short-lived (~1 hour) signed URLs.
- Transaction history shows full payment lifecycle stages; recent work expanded status coverage end-to-end (server → history filters → dashboard).

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; consistent naming conventions shared with the web app.

## Visual design & UX direction

- Card detail view has per-side photo slots via a picker flow (`pickAndUpload`); tap-to-view shows full photo, sharing URLs from the cards list.
- Payment screen's close (X) is the intended exit; hardware back should not exit during payment.
- Status pills are color-coded: amber for pending/review stages, blue for settlement, red for failures, green for completed/refunded.
- Transaction history uses filter chips for statuses; dashboard recent-transactions list shares the same labels.

## Decisions, constraints & rationale

- Private bucket: stored paths not directly viewable; `get-user-cards` must convert photos to signed URLs before returning (was serving raw paths, causing blank previews; force-redeployed to fix).
- Upload function is stable; never blanket-deploy. Only deploy the specific function changed, syncing disk copies first (upload's disk copy is stale vs deployed behavior).
- Photo path format: `userId/cardId/side.jpg`; DB paths verified consistent.
- Upload form data matches web/server conventions: field name `side` (not `photoSide`); `userId` appended as fallback if `x-pbc-session` header missing.
- Auth uses `Authorization` plus `x-pbc-session` header; server derives user from session token.
- Android hardware back disabled during payment WebView via `BackHandler` effect; Modal has no-op `onRequestClose` safety net.
- Transaction status derivation in `get-user-transactions` emits full lifecycle: Card Verification Pending vs Card In Review distinguished by whether card photos are submitted; Merchant KYC Pending vs In Review distinguished similarly; Settlement In Progress is its own stage (separate from Settlement Pending); refund payments show To Be Refund until completed. Also includes Refunded and Completed.
- Cards table (card review state) is read by the transactions function to derive card-status stages; DB schema supports a per-payment card verification field.
- Status labels/filters updated in both transaction history and dashboard screens; updated server function deployed live.
- Pre-existing CSS import typecheck error is known and unrelated; typecheck otherwise kept clean.

## Open questions & assumptions

- Assumption: web app and mobile mirror each other in upload field names/payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` reliably set on all authenticated mobile requests; `userId` fallback is only a safety net.
- Assumption: signed URLs' ~1 hour expiry acceptable; no refresh strategy for long-lived view sessions.
- Unresolved: whether back presses during payment should warn instead of being silently swallowed.
- Unresolved: how legacy photos (pre-current path format) behave.
- Unverified: whether all new status stages (e.g. Settlement In Progress) appear correctly for edge cases in production data.