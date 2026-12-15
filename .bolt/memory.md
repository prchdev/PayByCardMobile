# Project memory

## Product intent & audience

- Expo (React Native) mobile app, part of a broader product that includes a web app sharing the same backend ("PBC"-prefixed headers suggest a branded platform).
- Includes a "My Cards" feature with photos: users can upload card photos per side (e.g. front/back) from mobile.
- Backend is Node.js with upload endpoints such as `upload-card-photo`; server derives user identity from a session token when `userId` isn't supplied.

## Brand personality & voice

- Not yet strongly inferred beyond `.bolt/prompt`; product code favors standard, consistent naming conventions shared with the web app.

## Visual design & UX direction

- Card photos are uploaded per side via a picker flow (`pickAndUpload`), implying a card detail view with per-side photo slots.
- Upload UX is non-blocking enough to use XHR with progress/response handling preserved; failures surface as upload errors (previously caused by field-name mismatch).

## Decisions, constraints & rationale

- Upload form data must match web-app/server conventions: field name is `side` (not `photoSide`); `userId` is appended to form data for consistency and as a fallback if the `x-pbc-session` header is ever missing.
- Auth uses an `Authorization` header plus an `x-pbc-session` session header; server can derive the user from the session token.
- `userId` comes from route params and is optional, so the append is guarded on its presence.
- Upload flow is intentionally stable: XHR transport, headers, and response handling must not change when fixing upload issues.
- Server code is off-limits for client-side fixes; the server is updated separately (it now accepts both field names and derives user from session token).
- Pre-existing CSS import typecheck error is known and unrelated; typecheck is otherwise kept clean.

## Open questions & assumptions

- Assumption: web app and mobile should mirror each other in upload field names and payload shape; other endpoints may have similar web/mobile mismatches worth auditing.
- Assumption: `x-pbc-session` header is reliably set on all authenticated mobile requests; fallback `userId` handling exists only as a safety net.