# Login redirect incident — November 2, 2026

## Confirmed cause

POS, Kitchen, Barista, Inventory and Admin previously wrote the same
`session_rairock` browser cookie. Cookies are shared across tabs and windows in
the same browser profile. Signing in to POS replaced a Kitchen login, while the
Kitchen tab could still display its previously loaded screen and tickets.

The next Kitchen action carried the POS cookie. The server treated a role
permission mismatch as HTTP 401 (not signed in). The client responded by clearing
its cached sessions and navigating to login. Signing in again on another screen
could repeat the same cycle. This matches the user's confirmed same-browser setup.

A reproduction returned 200 for Kitchen tickets using the Kitchen session and
401 after replacing that browser cookie with the POS session. The single-cookie
behavior was also present in the committed code before the inventory work.
Earlier browser tests mainly used an owner login, which can access all screens,
and missed this combination of separate station logins in one browser profile.

## Fix

- Each role now has its own signed, HttpOnly session cookie.
- API calls, page loads and live connections select the session for their screen.
- An authenticated action without permission returns HTTP 403, which does not
  trigger the client's login redirect.
- Signing out of a station preserves the other stations' cookies.
- Existing login cookies remain compatible. The owner can still open every screen.

## Verification and activation

An automated real-browser test signs in to Kitchen, then POS in another tab of
the same browser, sends an order, presses Kitchen Start and Done, and reloads
both pages. Both remain signed in. API tests cover all five simultaneous logins,
station permissions, live connections, and isolated sign-out.

The local development server on port 3001 reported that its running backend
matches the updated source. Refresh the application and sign in to each screen
once to establish its separate cookie. A separately hosted deployment must also
receive the updated server and frontend.

The fix does not reset orders or inventory. Live order history was not audited
as part of this diagnosis. A redirect does not prove that a POS order failed;
check the saved order before resending it.
