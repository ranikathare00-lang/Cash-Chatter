---
name: Autoscale session persistence
description: Authentication sessions must use shared storage when the published app runs on autoscaling instances.
---

Use a database-backed session store for Express authentication in autoscale publications; process-memory sessions can authenticate the login request and then disappear before the next API request.

**Why:** Production logs showed successful login responses immediately followed by unauthenticated `/api/auth/me` responses while the default Express MemoryStore was in use.

**How to apply:** When adding or debugging session-based auth in this project, verify the session store is shared across instances and test login followed by an authenticated request.

Also trust the published app's HTTPS ingress proxy before setting Secure session cookies.

**Why:** A database-backed store was correctly persisting sessions, but the deployed login returned 200 followed immediately by a 401 on the authenticated request. Without trusting the HTTPS proxy, Express considered the internal request insecure and omitted its Secure cookie.

**How to apply:** For proxy-related auth changes, check the actual Set-Cookie response behind HTTPS and verify a subsequent request with that cookie succeeds. In a local production-mode check, forward the HTTPS protocol header and confirm Secure and SameSite=None on the cookie; do not conclude that successful session database writes alone prove browser login works.

Authenticated session writes must validate the credential snapshot atomically when persisting the session. Express may save a session again as the response ends, even after an explicit save has succeeded.

**Why:** A PIN change could revoke sessions after explicit login persistence but before Express's response-end save, allowing the latter write to restore access with an old credential.

**How to apply:** When credential changes revoke sessions, guard every session `set` with a row lock and credential-match check at the storage boundary; test the overlap between credential verification, the PIN change, and response completion.