# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product with a web app sharing the same backend ("PBC"-prefixed headers suggest a branded platform).
- "My Cards" feature: users upload card photos per side (front/back) and can tap a submitted photo to view it full-size.
- Payment flow: gateway runs in a WebView inside a Modal; payment status is verified on dismissal before marking success/failure.
- Backend uses Supabase storage with a private photo bucket; card photo viewing requires short-lived (~1 hour) signed URLs.

## Brand personality & voice

- Not strongly inferred beyond `.bolt/prompt`; code favors consistent naming conventions shared with the web app.

## Visual design & UX direction

- Card detail view has per-side photo slots via a picker flow (`pickAndUpload`).
- Tap-to-view window shows the full photo; thumbnails and the viewer share the same URLs from the cards list.
- Payment screen's close (X) button is the intended exit; hardware back should not exit during payment.

## Decisions, constraints & rationale

- Private bucket: stored paths are not directly viewable; `get-user-cards` must convert each stored photo into a signed URL before returning. It was serving raw private paths (causing blank previews) and was force-redeployed to fix this.
- Upload function is stable and must not be redeployed or modified when fixing related issues; its disk copy is stale relative to deployed behavior, so blanket deploys would regress the upload fix. Only deploy functions that need changes, syncing disk copies first if a deploy is unavoidable.
- Photo path format: `userId/cardId/side.jpg`; database paths verified consistent with stored files.
- Upload form data matches web/server conventions: field name `side` (not `photoSide`); `userId` appended as fallback if `x-pbc-session` header is missing.
- Auth uses `Authorization` header plus `x-pbc-session` session header; server derives user from session token.
- Android hardware back is disabled while payment WebView is open via a `BackHandler` effect; Modal has a no-op `onRequestClose` safety net. Only the X button exits through the status-verifying dismiss flow.
- Server/edge function code is deployed via the platform's deploy tool; only the specific function needed is deployed.
- Pre-existing CSS import typecheck error is known and unrelated; typecheck otherwise kept clean.

## Open questions & assumptions

- Assumption: web app and mobile mirror each other in upload field names and payload shape; other endpoints may have similar mismatches worth auditing.
- Assumption: `x-pbc-session` is reliably set on all authenticated mobile requests; `userId` fallback is only a safety net.
- Assumption: signed URLs' ~1 hour expiry is acceptable; no refresh/re-fetch strategy for long-lived view sessions.
- Unresolved: whether back presses during payment should warn the user instead of being silently swallowed.
- Unresolved: behavior for photos uploaded before the current path format (older records may use different paths).