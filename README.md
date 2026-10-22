# RaiRock Seafoods POS

Standalone copy of the RaiRock app, with its own backend, React frontend, assets,
dependencies, settings and SQLite database. This folder can be moved elsewhere
and run without the original 5-way-system folder.

## Run

Requires Node.js 22.13 or newer.

```powershell
cd "$HOME\Documents\5-way-system-rairock"
npm ci
npm run build
npm start
```

Open http://localhost:3001/rairock/pos. The other screens are:

| Screen | Address |
| --- | --- |
| Barista | http://localhost:3001/rairock/barista |
| Kitchen | http://localhost:3001/rairock/kitchen |
| Inventory | http://localhost:3001/rairock/inventory |
| Admin | http://localhost:3001/rairock/admin |

Opening http://localhost:3001 redirects to the RaiRock launcher. Short addresses
such as `/pos` and `/admin` redirect to their RaiRock equivalents.

For development, run `npm run dev` and open
http://localhost:5174/rairock/pos. The API runs on port 3001.
Use the production build for everyday operation.

## Connect Kitchen, Barista and Admin devices

On the POS or Barista screen, open **More → Connect devices**. Choose **Kitchen**,
**Barista** or **Admin** to display a QR code for that RaiRock screen. Connect the
other device to the same Wi-Fi, scan the code with its camera, then sign in with
the screen's PIN (or the admin password for Admin).

When opened on localhost, the app detects the server's network address. If it
cannot find it, or selects the wrong network, enter the server's Wi-Fi address
and port in **Server address**, for example `http://192.168.1.20:3001`.
Keep the RaiRock server running while the other devices use it.
Printer settings, new menu items and sign-out are also in **More**.

## Tables and dashboard

The cashier starts with the RaiRock table map, then confirms the order before
payment. Choose **Takeout · no table** for a counter order. RaiRock's fixed menu
prices and employee-entered portion prices, including optional weights, work in
both flows. After payment, choose whether to print the receipt; the POS returns
to the table map. Occupied tables support additional orders and **Bill out**
when the guests leave.

Admin opens on the RaiRock KPI dashboard. **Tables & menu** lets the owner move,
rename, add, and remove tables. The initial layout has ten editable four-seat
tables; arrange these to match the actual RaiRock floor. The Cafe Ambiente floor
plan, menu, pages, and tablet-hosting features are not imported into this app.

The dashboard uses only this app's RaiRock sales, stock, kitchen, and table data.
Table service metrics group receipts for the same table and seating time into
one party. Arrival, kitchen completion, and table release supply the available
timings. Eating and bill-request durations remain blank because this payment
flow does not record those events. Counter and Barista sales remain included in
the daily business totals.

Table metadata is cached for offline orders and travels with the existing
offline receipt queue. Synchronize each device before relying on the shared
occupancy display. The existing `rairock.db` receives additive table columns and
a `floor_tables` table; menu prices and historical receipts are retained.

Validation: `npm test`, `npm run test:browser`, `npm run test:tablet`, and
`npm run typecheck`.

## Existing settings and data

The local `.env` contains a private copy of the original settings, with port 3001
and a local database directory. Existing RaiRock PIN overrides and the owner
password continue to work. PINs changed in Admin are retained in the database.
For a fresh installation, copy `.env.example` to `.env` and fill in its values.
Keep `.env` private.

`rairock.db` is a consistent snapshot of the original RaiRock database at the time
of separation. It retains menu items, sales, receipt numbers, inventory, staff,
passkeys and saved settings. The server opens only this database; it does not
create or use an Ambiente `data.db`. Back up `rairock.db` regularly.

The original app and database remain in `../5-way-system`. Future changes made
in either app stay in that app's database. Use the new app for future RaiRock
transactions after switching devices over. The Ambiente dashboard in the
original app will continue to show its original RaiRock database, rather than
live sales from this standalone copy.

Devices must sign in on the new address. Browser drafts and offline sales are
stored per address: synchronize any pending sales on the original app before
switching devices. Passkeys still require their original hostname/origin;
register them again if the address changes. Browser receipt printing is retained.

## Features retained

The supplied menu is imported automatically on startup. See [MENU-AUDIT.md](MENU-AUDIT.md)
for the photo reconciliation and serving variants. Only items without a listed
price open **Weight / price**; priced dishes add directly at their menu price.
The five Pulutan dishes cost 199 pesos each. Weight and unit
are optional; an entered weight must use grams or kilograms. Weight does
not calculate the price. Portions can also be edited from the cart.
Weights and prices are retained on offline sales, receipts and kitchen tickets.

POS and Barista cash checkout, separate receipt numbering, receipt printing,
receipt edits and voids, menu requests and approvals, availability, live kitchen
tickets, inventory and low-stock alerts, sales reports and events, staff,
passkeys, and shared PIN management use the original RaiRock implementation.
The existing device queue for offline sales is preserved. Ambiente's table
service remains disabled for RaiRock, as it was before separation.

## Checks

```powershell
npm test
npm run typecheck
npm run test:browser
npm run test:tablet
```

Checks use temporary databases, never the copied store database. Browser checks
use installed Edge/Chrome or Playwright Chromium. For deployment, set this folder
as the service root; `railway.json` retains build and health-check configuration.
Set `PORT` as required and `DATA_DIR` to a persistent volume, and transfer the
copied `rairock.db` there before accepting sales.

## Redmi Pad 2

The app supports portrait and landscape in the browser and as an installed app.
Landscape keeps the order beside the menu. Portrait uses a full-width menu above
the order and payment panels. Menus, orders, wide report tables, and dialogs
scroll within their own areas. Touch controls have a minimum 44px target.

The tablet test suite checks six viewport sizes, rotation while entering a
portion, reduced keyboard viewports, all five logins, checkout, kitchen updates,
receipts and stock, admin reports and staff controls, and an offline reload and
sale sync. See [TABLET-CHECK.md](TABLET-CHECK.md) for scope and device limits.
