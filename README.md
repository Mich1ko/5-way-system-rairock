# RaiRock Seafoods POS

## Four-step ordering, item notes and shared discounts

The cashier flow is **1 Table → 2 Order → 3 Complete order → 4 Pay & print**.
Step 3 saves the order as unpaid, sends its ticket to the kitchen and offers a
**cashier order copy** marked **UNPAID**. Choose **Pay later · back to tables** to
leave it open. Resume it from **Unpaid orders** or the occupied table's **Pay order**
button, including on another signed-in cashier device. Step 4 collects cash and
offers the final numbered billing receipt. Unpaid orders do not count as sales,
and a table with unpaid orders cannot be released. Kitchen progress carries
through payment. Stock is deducted on completion and is not deducted again when
the order is paid. Barista retains its existing counter checkout.

Each cart line has an optional **Add note** button. Notes appear below the item,
on confirmation/payment summaries, on the kitchen display and on printouts.
For a quantity greater than one, **Apply to just one** makes a separate line for
that portion. Adding another ordinary item does not merge it into a noted line.
Notes survive drafts, receipt corrections and offline synchronization.

The **Discount** dialog offers 5%, 10%, 15% and 20% buttons and custom amounts.
Choose **Shared bill · Senior / PWD** to enter the number sharing the selected
food, senior/PWD counts and the quantities included in the shared discount.
Excluded quantities stay on the same bill at full price. Count a diner with both
IDs once. The calculation is:

`selected food amount ÷ sharing diners × eligible diners × discount percentage`

For example, ₱1,000 of selected food shared by five people with two eligible diners
at 20% gives an ₱80 discount. Another ₱200 excluded meal remains full price, making
the bill ₱1,120 before any configured tax. If one diner eats only an excluded meal,
use four as the sharing count instead; table occupancy can still remain five.
The final deduction is rounded once to centavos. Existing tax handling is retained;
this update does not add automatic VAT exemptions or ID verification.

Unpaid completion and payment operations can queue offline, retain their separate
identifiers and synchronize in order. Offline kitchen instructions still need to
be relayed by staff. Receipts remain provisional until synchronization assigns
the final number. Printer choices and the Windows helper continue to work.

## Ambiente prototype updates, adapted for RaiRock

Compared with [Ambiente-Proto at b423f91](https://github.com/TooManyWordss/Ambiente-Proto/tree/b423f91b1c5982b6092733a5eccc36b00dc5ecf6).
This remains the standalone RaiRock app: the original menu, prices, portion editor,
paid table workflow, saved drafts, offline sales queue, green branding, database,
and Windows printer helper are retained. Updates are local source changes; they
have not been deployed to the live Railway service.

- **Menu:** serving variants share a card, with separate buttons for each size,
  quantities already in the order, and an information button. Portion-priced
  dishes still open the RaiRock weight/price editor. The refreshed floor map
  keeps the existing layout, draft markers and kitchen status; dragging a table
  in Admin snaps it to nearby rows and tables.
- **Kitchen:** each item moves from Waiting to Cooking to Ready. Start/Done still
  work for an entire ticket. Completed orders appear on the selling till as
  **Ready to collect**, with a chime and **Picked up**. Dismissal is remembered on
  that browser; the list includes orders completed in the last hour.
- **Owner:** **Live panel** shows screen connections, both tills, latest receipts,
  kitchen items, occupied tables and low stock. **Trends & events → Table heatmap**
  compares seatings, guests and recorded occupancy for 1/7/30/90 days. Multiple
  receipts for one seating count as one party. **Sales & receipts** gains receipt
  editing and voiding, retaining individual portion weights/prices. **Tables &
  menu** also edits menu names, categories, prices and kitchen routing. **Staff &
  access** can change the owner password after checking the current password.
- **Recipes:** **Admin → Inventory → What each menu item uses** links a sold menu
  item to stock. Amounts apply per sold item/portion, not automatically per gram
  of entered weight. New sales deduct stock, receipt edits adjust it, and voids
  return it. The deduction keeps its original recipe, even if the owner changes
  that recipe later. Earlier sales and sales without a recipe are not deducted
  retrospectively. Offline deductions appear when the sale synchronizes.
- **General terminal:** `/rairock/terminal` lets staff choose a panel and sign in.
  `/rairock/terminal/all` requires the owner and shows all five interactive screens
  side by side. Its mirrored kitchen does not count as a physical kitchen device
  and does not automatically print tickets. The app opens directly on the general
  terminal. It is also accessible from the POS More menu or owner sidebar.
- **Printing:** **POS/Barista → More → Printer** retains Windows-helper and browser
  printing and adds direct Chrome Bluetooth LE, WebUSB and Android RawBT options.
  Tablet/browser receipts support the RaiRock logo, 58/80 mm paper, roomier item
  lines, cash/change and discounts. Bluetooth controls expose piece size, write
  mode, channel and the last transfer report. Reconnection uses previously
  authorized devices where supported. Windows-helper output remains 58 mm text.
  Chrome hardware printing requires HTTPS or localhost and compatible hardware;
  classic Bluetooth printers can continue using the Windows helper or RawBT.
- **Kitchen printing:** the till can print a separate, price-free kitchen slip
  when no kitchen screen is connected, on every sale, or never. The default is
  automatic; choosing No for the customer receipt still prints a needed kitchen
  slip. **Kitchen → Printer** optionally sends incoming orders and changed/voided
  tickets to that kitchen tablet's own USB/BLE printer. Enabling it skips tickets
  already on screen. Successful transfers are remembered for seven days;
  interrupted transfers require checking the printer before a manual retry.

Run `npm run build` and restart the RaiRock server after updating, then reload
each device. Schema changes are additive and do not replace the store database.
The prototype's Ambiente menu/furniture layout, separate unpaid-tab workflow,
second-store database, and Termux hosting/installer are not activated here.

Validation includes domain/API tests, simulated Bluetooth and USB printing,
browser feature tests, and the existing tablet/offline suite. Automated printer
tests verify transmitted data; physical paper output still needs a test on the
actual printer. See [PROTOTYPE-UPDATE.md](PROTOTYPE-UPDATE.md) for the change map.

## Direct USB receipt printing on Windows

Live POS: https://rairock-pos-production.up.railway.app/rairock/pos

The laptop's configured printer helper can be restarted after Windows restarts by
double-clicking **Start Printer Helper.cmd** in this folder. It runs in the
background and avoids starting another copy when one is already running.
On the configured laptop, the **RaiRock Printer Helper** scheduled task also starts
it at Windows sign-in. The laptop must remain awake and connected to the internet.

### Railway and Bluetooth printing

Deploy with Node 24, a single replica, and a persistent Railway volume mounted at
`/data`. Set `DATA_DIR=/data`, `TRUST_PROXY=1`, and the required credentials from
`.env.example`. Railway supplies `PORT`. Leave `RECEIPT_PRINTER` unset on Railway.
For a fresh launch, the app creates an empty sales database and seeds its menu;
do not upload the laptop database or `.env`. `.railwayignore` excludes those files.

Set a random `PRINT_BRIDGE_TOKEN` (32+ characters) in Railway. On the laptop, copy
`.env.print-bridge.example` to `.env.print-bridge`, enter the Railway HTTPS URL and
the matching token, and run `npm run print:bridge`. Keep the helper running,
Bluetooth enabled, and the printer in range. Tablets using the Railway POS send
their print requests through this same laptop; the helper makes outbound HTTPS
requests and requires no public laptop port. The helper token only accesses print
jobs. Keep it private and rotate it in both locations if exposed.

The POS reports queued and submitted jobs separately. Windows submission does not
prove paper output. Jobs are claimed only once; failed or uncertain jobs require
checking the printer before a manual reprint. Queued jobs expire after two minutes
to avoid printing stale receipts when the helper reconnects. The helper must have
contacted the server within 15 seconds before a new job can be queued. Job payloads
are cleared after acknowledgement; job status history is retained for seven days.

### Local Windows server

Install a Windows `Generic / Text Only` printer queue on the receipt printer's
USB port (this laptop uses `USB001`), named `Officom Receipt USB`. Set
`RECEIPT_PRINTER="Officom Receipt USB"` in `.env` and restart the server.
In **More → Printer**, direct USB printing uses 58 mm ESC/POS text receipts.
Use **Print a test receipt** before trading. Browser printing remains selectable.
The Windows laptop running the server must stay on with the printer connected;
tablets connected to this same server can use the same printing route.
A cloud-hosted server cannot access this laptop's USB printer with this setting.
For this laptop's paired `Printer001`, Bluetooth printing was also verified with
USB unplugged. Its outgoing serial port is `COM5:`. The Windows queue
`Officom Receipt Bluetooth` uses `Generic / Text Only` on that port. Set
`RECEIPT_PRINTER="Officom Receipt Bluetooth"` and restart the server to use it.
Keep laptop Bluetooth enabled and the printer powered on and within range.
Port numbers may differ after re-pairing or on a different laptop. Direct printing
uses the configured queue; it does not automatically switch between USB and Bluetooth.
Success means Windows accepted the job, not proof that paper printed. Check the
printer/Windows queue before retrying failed or timed-out jobs to avoid duplicates.
Test receipts do not create sales. Direct printing does not trigger the cash drawer.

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

Opening http://localhost:3001 or `/rairock/` goes straight to the general terminal.
Short addresses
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

The cashier starts with the RaiRock table map, completes the order and sends it
to the kitchen in Step 3, then takes payment in Step 4. Choose **Takeout · no table**
for a counter order. RaiRock's fixed menu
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

## Faster cashier workflow

- Unfinished orders save automatically on the same browser/device, separately for
  each table and for takeout on each till. **Saved on this device** confirms storage;
  **Resume unfinished order** restores items, portion weights/prices, discounts,
  and entered cash after reopening or signing back in. **Discard draft** removes
  the selected draft after confirmation. Receipt edits are not draft orders.
- Switching tables resumes that table's draft. **Change table** moves the current
  order; an existing destination draft must be resumed or the move cancelled.
  If a seating session has changed, select the destination again before payment.
- Checkout retains a stable sale identifier and saved submission. Interrupted
  checkout offers **Check and finish checkout** instead of creating another sale.
  A completed offline sale moves to the existing synchronization queue. If local
  storage cannot save the draft or queue, keep the screen open and resolve the
  displayed error; checkout will not silently discard the order.
- Cash received and final portion prices have built-in number keypads. Physical
  keyboards, quick-cash amounts, and **Exact** remain available. Weight and other
  numeric fields keep their existing controls.
- Table maps and details show **Waiting**, **Preparing**, **Partly ready**, or
  **Ready** automatically when the kitchen updates its tickets. Ready means all
  of the party's kitchen tickets are ready, not that food has been served or the
  table is free. Staff still release the table when guests leave.
- The dashboard's best-seller card has its own date picker and quantity/sales
  ranking, independent of live cards and table-service KPI dates. **View all**
  opens that day in **Sales & receipts**, which also offers both rankings.
  Daily results use Asia/Manila dates and retained paid receipts, exclude voids,
  and reflect later receipt corrections. Item sales values precede receipt
  discounts and tax; these are not immutable end-of-day snapshots.

Drafts do not synchronize between devices. Clearing browser data removes them.
No database migration is required for these workflow changes.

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

### Discounts

On POS or Barista, add the items, then choose **Discount** in the order panel.
Select **Percentage** or **Fixed pesos**, enter the value, select **PWD**, **Senior**,
or **General**, and enter a reason. The app subtracts the discount, recalculates
the configured tax and change, and saves the discount with the receipt. The
deduction appears in the order, payment summary, printed receipt, and Admin
receipt details. Discounted sales keep their discount when queued offline.
Use **Remove discount** or **Undo discount** before payment, or edit the receipt
to change its discount afterward; the app shows the amount to collect or return.

Percentage and fixed discounts apply to the whole receipt. The shared-bill option
allocates the selected food to the eligible diners as described above. PWD and
Senior labels do not automatically verify eligibility or apply category-specific
tax exemptions. Staff enter approved amounts and verify IDs under the business's rules.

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
