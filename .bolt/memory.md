# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product that includes a web app sharing the same backend ("PBC"-prefixed headers suggest a branded platform).
- Includes a "My Cards" feature with photos: users can upload card photos per side (e.g. front/back) from mobile.
- Includes a payment flow: a payment gateway runs inside a WebView shown in a Modal; payment status is verified on dismissal before marking success/failure.

## Brand personality & voice

- Not yet strongly inferred beyond `.bolt/prompt`; product code favors standard, consistent naming conventions shared with the web app.

## Visual design & UX direction

- Card photos are uploaded per side via a picker flow (`pickAndUpload`), implying a card detail view with per-side photo slots.
- Payment screen has a close (X) button as the intended exit from the gateway; hardware back should not be an exit path during payment.

## Decisions, constraints & rationale

- Android hardware back button must be disabled while the payment gateway WebView is open; back presses caused dismissal that marked the transaction failed. Implemented via `BackHandler` effect swallowing back presses while checkout is open.
- The gateway WebView Modal has `onRequestClose` added as a no-op safety net (Android modals without it warn and can be dismissed by back).
- Only the X close button exits the gateway, going through the normal dismiss flow that verifies payment status before marking failure.
- Upload form data must match web-app/server conventions: field name is `side` (not `photoSide`); `userId` appended to form data as fallback if `x-pbc-session` header is missing.
- Auth uses `Authorization` header plus `x-pbc-session` session header; server derives user from session token.
- Upload flow is intentionally stable: XHR transport, headers, and response handling must not change when fixing upload issues.
- Server code is off-limits for client-side fixes; server updated separately (accepts both field names, derives user from session token).
- Pre-existing CSS import typecheck error is known and unrelated; typecheck otherwise kept clean.

## Open questions & assumptions

- Assumption: web app and mobile should mirror each other in upload field names and payload shape; other endpoints may have similar web/mobile mismatches worth auditing.
- Assumption: `x-pbc-session` header is reliably set on all authenticated mobile requests; fallback `userId` handling exists only as a safety net.
- Unresolved: whether back presses during payment should warn the user instead of being silently swallowed.