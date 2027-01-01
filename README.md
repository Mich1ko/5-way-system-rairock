# RaiRock Seafoods POS

Kitchen inventory now follows the paper sheet's daily **RS / IN / OUT** layout.
See [inventory setup and operation](INVENTORY.md) for stock counts, recipes,
weighted seafood, cancellation handling, and migration details. New orders remain
drafts while offline and require server confirmation before preparation.

## Tablets

| Tablet | Address | Can do | Cannot do |
| --- | --- | --- | --- |
| Waiter (1 or 2) | `/rairock/waiter` | Table map, seat a party, take table and takeout orders, add to an occupied table, mark items unavailable, food-ready alerts | Bill out, take payment, discounts, edit or void receipts, see receipts or the day's sales |
| Kitchen | `/rairock/kitchen` | Food tickets only: Start all, per-item progress, Done, kitchen printer | Drinks never appear here |
| Cashier | `/rairock/pos` | Everything the waiter does, plus bill out, payment, discounts, receipts, edits, voids and today's sales | — |

The Waiter tablet replaced the old Barista screen: `/rairock/barista` now opens
the Waiter tablet, and Barista staff, sign-ins and the shared PIN carry over
(an existing `BARISTA_PIN` still works until `WAITER_PIN` is set). Every tablet
puts orders on the one cashier till; the server enforces the limits above, so
hiding a button is not the only protection.

## Ordering, item notes and shared discounts

The cashier flow follows the latest Ambiente update: **1 Table -> 2 Order ->
3 Send** for dine-in, and **1 Table -> 2 Order -> 3 Pay & print** for takeout.
On the Waiter tablet, takeout is also **3 Send**: the customer pays at the cashier.
Review and send a table order once; it is saved unpaid, the food is sent to the
Kitchen, and the screen returns to Tables. Kitchen tickets print at the kitchen,
or at the cashier when the kitchen screen is absent. The customer's payment receipt
prints at bill out, rather than when the table order is sent.

Tap the occupied table, or its entry under **Unpaid orders**, to open bill out.
This collects all outstanding orders in one payment. Takeout has an explicit
order confirmation followed directly by cash and the receipt choice. Older
saved completed takeout drafts retain their original settlement and retry IDs.
Unpaid orders do not count as sales. Stock is deducted when an order is sent or
sold, and is not deducted again when a table pays. Item notes, independent portions
and selected-item shared discounts are preserved through the new flow.

## Table bill out

The cashier's table page gives the floor map the main screen area, with larger
table labels and a readable details panel. **Unpaid orders** opens the full list
without shrinking the map. On smaller tablets, swipe the map to reach tables,
use **+ / −** to enlarge or reduce them, or **Fit map** for an overview. The
table buttons below the map provide another way to select a table. Display
zoom does not change saved table names, positions, sizes or seating capacity.

Tap an occupied table in the cashier's floor map to open **Bill out · Table**.
The dialog shows every order, item notes, guest count and seating time. It has
**Discount (Senior / PWD)**, **Print bill**, a cash field, denomination shortcuts,
Exact, change and **Pay & print receipt**. Enter finishes cash entry without
submitting payment; the app keypad is shown by default, with the tablet keyboard available as an option. **Add an order**
returns to ordering for the same seated party.

Payment covers all outstanding orders at that table in one transaction and
frees the table. Previously paid orders are shown separately and never charged
again. Existing discounts are retained until changed; a new shared discount
can select quantities across the outstanding orders. The printed payment copy
lists the issued receipt numbers and the balance collected.

Bill printing does not take payment or reprint preparation tickets. Changes
from another cashier require a reload and review before payment. Table payment
requires a connection; an interrupted response can be recovered with **Check
saved payment for Table** after reload, using the original payment identifier.
Tables already paid have an explicit **Finish bill out · free table** action.

## Kitchen preparation (food only)

Open `/rairock/kitchen` for food. Beverages, juice, coffee, tea, shakes, beer,
wine, liquor and related drink categories need no preparation: they never reach
the kitchen screen or the **KITCHEN ORDER** ticket, and the waiter serves them.
The customer receipt keeps the full order; the kitchen ticket has only the food
items, quantities and notes.

The kitchen has **Start all**, individual preparation controls, and an explicit
**Done** button. Ready items stay visible until Done. The cashier and waiter
tablets get a "Ready to collect" alert when the kitchen finishes. Payment is
taken at bill out, and the kitchen's Done button collects no money.

Under **Admin → Tables & menu → Menu prices & preparation**, the owner can set
an item's **Preparation station** to Kitchen or No preparation (drinks). Changes
apply to future orders; sold lines retain their assigned destination. Editing a
sold food item's quantity or preparation note reopens the kitchen ticket; a
drink change does not.

The kitchen has its own printer settings and print/retry history.
Automatic printing defaults on for new station setups; an explicit saved Off
choice is respected. A start-time cutoff skips existing waiting tickets,
including older edited tickets, when printing is first enabled. Interrupted jobs
still require checking the paper before retrying. Owner terminal mirrors do not
automatically print or show station connection prompts.
If a station screen is absent, automatic cashier printing supplies that station's
paper ticket. Browser, USB/Bluetooth/RawBT and Windows-helper tickets use the
same separation. Existing completed history, receipts, prices and unpaid orders
are preserved by the additive routing migration.

Each cart line has an optional **Add note** button. Notes appear below the item,
on confirmation/payment summaries, on the kitchen display and on printouts.
For a quantity greater than one, **Apply to just one** makes a separate line for
that portion. Adding another ordinary item does not merge it into a noted line.
Notes survive drafts, receipt corrections and reconnect recovery.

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
- **Kitchen:** each item moves from Waiting to Cooking to Ready. **Start all**
  starts remaining items even after individual items have started. Ready items
  stay on the ticket, including after reload, until the cook presses **Done**.
  Done marks the entire ticket ready and closes it; item readiness alone never
  closes it. A ready item can be tapped to undo it before closing. Completed orders appear on the selling till as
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
- **Printing:** **POS → More → Printer** retains Windows-helper and browser
  printing and adds direct Chrome Bluetooth LE, WebUSB and Android RawBT options.
  Tablet/browser receipts support the RaiRock logo, 58/80 mm paper, roomier item
  lines, cash/change and discounts. Bluetooth controls expose piece size, write
  mode, channel and the last transfer report. Reconnection uses previously
  authorized devices where supported. Windows-helper output remains 58 mm text.
  Chrome hardware printing requires HTTPS or localhost and compatible hardware;
  classic Bluetooth printers can continue using the Windows helper or RawBT.
- **Preparation printing:** the till can print separate, price-free station tickets
  when the relevant screen is absent, on every order, or never. The default is
  automatic; choosing No for the customer receipt still prints needed station
  tickets. **Kitchen → Printer** optionally sends incoming orders and changed/voided
  tickets to the kitchen tablet's own USB/BLE printer. Enabling it skips tickets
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

## Features shared with Café Ambiente

Ported from Café Ambiente's own system in December 2026, in RaiRock's colours and with RaiRock's menu, floor and rules:

- **Moving and joining tables.** From a table's bill (or the waiter's add-on window) tap *Move or join tables*. The
  cashier moves a party at once; a waiter's move waits under *Requests* on the till. Joined tables open one bill, and
  paying it frees them all.
- **Takeout tabs.** *Takeout tab* sends the order to the kitchen now, under the customer's name, and it's paid at pickup.
  *Takeout · no table* still works as before.
- **Shifts.** *Today → End my shift* starts the next cashier at ₱0. The whole day stays below, and the owner sees each
  shift's report under Sales & receipts. *Receipts* on the till can also show and reprint an earlier day.
- **Edit menu from the till** (More menu). Always needs a staff code; an item's price can change once every 48 hours, and
  every admin is told.
- **On the house.** From a table's order. An admin with that right approves it; only then does the stock leave and the
  slip print. It is never counted as a sale. Nobody can approve until the owner ticks the right for an admin account.
- **Quick notes.** An item's note window has one-tap choices for spice, doneness and common requests.
- **Messages and chat.** The owner messages every screen, one screen or one person; staff can reply, or chat privately
  with one admin.
- **Admin accounts** (Staff & access). Owner, Manager (chosen pages), Viewer (read only) or Inventory office, each with
  their own password. The main owner password keeps the reset, the accounts and its own sign-in to itself.
- **Staff access.** One person can use several screens, and what they may do there can be limited. *PIN history* lists
  every use of a code. An owner can look up anyone's code with **Show** (an admin account's code: the main owner only).
  Managers and viewers can't, and the activity history says who looked. Codes are stored locked, so a copy of the
  database doesn't reveal them. Keep `SESSION_SECRET` the same: after a change, codes still work, but each can be shown
  again only once it has been used.
- **Owner's figures.** Suggestions and every item's sales on Overview, sales and profit per table, and a printable Table
  sheet with an Excel download.
- **Inventory in detail.** Cost per unit, stock value, what to buy, days left and a history per item. The cashier and the
  inspector can add and remove items with their staff code.
- **Price rise.** The main owner sets it under Tables & menu: off (the default) or a start date. It repeats every
  6 months and can be undone within 48 hours.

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

### Kitchen printer on the laptop

The laptop can drive two printers: the cashier receipt (`RECEIPT_PRINTER`) and
the Kitchen tickets (`KITCHEN_PRINTER`). A leftover `BARISTA_PRINTER` is ignored.
Install a `Generic / Text Only` Windows queue for each printer, then set the
names in `.env` (local server) or `.env.print-bridge` (Railway helper) and
restart. The cashier receipt keeps every item with prices and totals. The
server prints each station's ticket on its own printer as soon as an order is
sent, again marked **ORDER CHANGED** when that station's items change, and
**CANCELLED** when a printed order is voided. Tickets carry only that station's
items, with notes and no prices. Tickets open before a printer was first set up,
or more than 30 minutes old while it was off, are not printed.

While a laptop station printer is online, the till no longer prints that
station's ticket under the receipt (except for offline sales), and the station
tablet stops printing its own copy. A ticket that fails shows an alert on the
POS; tap **Retry** only after checking the printer for partial output.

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
| Waiter | http://localhost:3001/rairock/waiter |
| Kitchen | http://localhost:3001/rairock/kitchen |
| Inventory | http://localhost:3001/rairock/inventory |
| Admin | http://localhost:3001/rairock/admin |

Opening http://localhost:3001 or `/rairock/` goes straight to the general terminal.
Short addresses
such as `/pos` and `/admin` redirect to their RaiRock equivalents.

For development, run `npm run dev` and open
http://localhost:5174/rairock/pos. The API runs on port 3001.
Use the production build for everyday operation.

## Connect Waiter, Kitchen, Cashier and Admin devices

On the POS or Waiter screen, open **More → Connect devices**. Choose **Waiter**,
**Kitchen**, **Cashier** or **Admin** to display a QR code for that RaiRock screen. Connect the
other device to the same Wi-Fi, scan the code with its camera, then sign in with
the screen's PIN (or the admin password for Admin).

When opened on localhost, the app detects the server's network address. If it
cannot find it, or selects the wrong network, enter the server's Wi-Fi address
and port in **Server address**, for example `http://192.168.1.20:3001`.
Keep the RaiRock server running while the other devices use it.
Printer settings, new menu items and sign-out are also in **More**.

## Tables and dashboard

The cashier starts with the RaiRock table map and sends dine-in orders in Step 3.
Payment is taken from the table bill-out dialog. Choose **Takeout - no table**
for a counter order, confirm it, then pay in Step 3. Fixed menu prices and
employee-entered portion prices, including optional weights, work in both flows.
Takeout payment offers a receipt choice and returns to the table map. Occupied
tables support additional orders and **Bill out** when the guests leave.

Admin opens on the RaiRock KPI dashboard. **Tables & menu** lets the owner move,
rename, add, and remove tables. The initial layout follows the owner's sketch:
26 tables with the capacities drawn in the sketch: two six-seat tent tables,
one four-seat table above the cashier, three four-seat tables above the divider,
and a central cluster with six-, eight-, and ten-seat tables. Its lowest row has
two four-seat tables and one single-seat table. Twelve tables on the right (two
rows of six) each seat six, with two chairs on the left, two on the right, one
above, and one below. Tables of the same capacity share dimensions (rotated for
upright tables), and the single-seater uses the same readable tabletop size as
a four-seater. Table centres align to evenly spaced rows and columns within
each group. The main divider aligns with the tent's horizontal boundary;
seating uses the space up to that line with wider gaps between rows and the
right-hand tables. The background is plain, and no capacity label is drawn.
The cashier's map fills its available screen and fits all 26 tables by default.
Tablet rotation adapts the layout: the two six-table rows sit below the central
cluster on portrait tablets. Furniture stays in proportion, table labels remain
readable, and each table has a touch target of at least 44 pixels. Zoom remains
available; **Fit map** returns to the full-room overview. The map uses the screen
space previously occupied by the duplicate table-detail guide and tablet chip row.
Spacing is schematic; physical dimensions were not
provided. The original ten placeholder tables upgrade once while keeping IDs
and historical receipts; custom layouts are preserved. The Cafe Ambiente floor
plan, menu, pages, and tablet-hosting features are not imported into this app.

The dashboard uses only this app's RaiRock sales, stock, kitchen, and table data.
Table service metrics group receipts for the same table and seating time into
one party. Arrival, kitchen completion, and table release supply the available
timings. Eating and bill-request durations remain blank because this payment
flow does not record those events. Takeout sales (and any receipts from the retired
barista till) remain included in the daily business totals.

**Performance over time** uses one date range (up to 366 days) for the whole
dashboard and compares it with the equally long period just before:

- **Sales · all tills**: net sales, paid receipts, average receipt, discounts
  given (with a Senior / PWD / other breakdown) and voids across tables and
  takeout, plus daily net sales and receipt charts.
- **What sells**: best sellers for the range by quantity or sales value, the
  Kitchen vs Bar / drinks split, and sales by menu category.
- **Busiest hours**: a weekday × hour grid of net sales or receipts.
- **Download CSV**: one row per day with business and table-service figures.

`GET /api/admin/kpi?from=YYYY-MM-DD&to=YYYY-MM-DD` supplies these figures.
**Payments by method** splits customer bills between cash, card and QR.

## Payment methods

Checkout and **Bill out** offer **Cash**, **Card** and **QR**. Cash works as
before: enter the amount received and the till shows the change. Card and QR
are charged for the exact total on the card terminal or the customer's phone;
complete the sale only after the payment is approved. The approval code or QR
reference number is optional and prints on the receipt. Card and QR receipts
record no cash or change, and the cash drawer does not open for them.
Receipts, the till's **Today** view and **Sales & receipts** show totals by
method. Older receipts count as cash. Offline table payments keep their method
and send it when the connection returns.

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
  keyboards, quick-cash amounts, and **Exact** remain available. **Tablet keypad**
  opens the device keyboard for cash entry; **App keypad** switches back.
  Enter/Done finishes numeric or search entry without sending an order, applying
  a discount, or collecting payment. **Done typing** also dismisses keyboards
  without an Enter key. Multiline notes still accept line breaks.
- Tap an item's quantity to enter 1–99 directly or choose a quick quantity,
  then **Save quantity**. Preparation notes and portion prices stay on that line;
  **Undo** restores the previous quantity. Search has a **Clear** button, and
  tapping a menu item dismisses the keyboard while adding the item.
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

## Speed and reliability (December 25, 2026)

- **Small, cached downloads.** Built files are sent compressed and kept on the tablet for good (`http-speed.js`);
  lists are sent compressed. The logo and background have light copies (`client/public/brands/rairock/*.webp`):
  if the logo changes, replace `logo.webp` (screens) and `logo-receipt.webp` (receipts) as well as the PNG.
- **Opens on bad wifi.** Each tablet keeps its own copy of the app (`client/public/sw.js`) and opens from it when the
  server hasn't answered in 4 seconds.
- **Reconnects by itself.** A screen notices a dead connection within about 20 seconds, or at once when it wakes up,
  and refreshes what it missed. Updates that arrive together are answered with one refresh.
- **Stays quick as sales add up.** `db-care.js` adds indexes for the lists asked for after every order.
- **Daily copy.** The server keeps the last three daily copies of `rairock.db` in `rairock-backups`, in the same data
  folder, made between 3 and 9 AM. They cover a mistake or a damaged file, not the loss of the disk: still download
  a copy elsewhere now and then.
- **Tablet layout.** `client/src/tablet-layout.css` loads last and holds the fixes for real tablet sizes.
- **Printing.** Receipts, kitchen slips and reports printed from a device's own print screen came out blank, because
  the stock sheet's print rules hid everything else. Those rules now apply only while the stock sheet prints.
  An order voided while the kitchen tablet was offline or reloading now prints its CANCELLED slip when it returns.
  A ticket prints on the laptop or on the kitchen tablet, never on both: the tablet asks before it prints and tells the
  server what it printed.

## Production review (December 2026)

- **Unpaid orders** can be edited or cancelled at the till, from the table's bill or the Unpaid orders list, and by the
  owner under Sales & receipts. Cancelling a table's last order frees the table and its joined tables.
- **An answer that never came** (lost wifi, or the server restarting) leaves a sale "awaiting confirmation" on that tablet.
  Choose **Set aside** and serve the next customer; open it from the Tables screen later to finish it.
- **Orders held up on a tablet** are refused when their guests have paid, left or moved, and say so.
- **A tablet with the wrong time** still sells: the server puts its order and payment times right.
- **The till's day runs from 5 a.m. to 5 a.m.** Today, the shifts, today's receipts and the floor carry on past midnight
  for guests who stay late. The owner's sales reports go by calendar day, so a sale after midnight counts there on the
  new date.
- **Cancelling an order** returns drinks and dishes the kitchen hadn't started to stock. Started dishes stay used.
- **Staff codes** given along with an admin account can only be set by an owner.
- **Shifts** show the money taken in each one. The difference on a receipt changed after it was paid counts in the shift
  that collected it or gave it back.
- **Wrong PINs** lock only the tablet they were typed on: 5 wrong tries, 5 minutes. Devices nobody has signed in on yet
  share one count.
- **Limits on a person** (Staff & access) also hold when they sign in as themselves and no staff codes are in use.
  Someone who may not take payment can't change or void a paid receipt either.
- **A bill** says when an order for that table is still waiting to be confirmed on this tablet.
- **Changed and cancelled orders** reach a kitchen whose screen is off: the till prints a slip marked ORDER CHANGED or
  CANCELLED, or says to tell the kitchen when it prints no kitchen slips.
- **"COPY, PRINTED AT TILL"** on a kitchen ticket: the till already printed that slip while the kitchen screen was off.
- **The daily copy** of the sales: the owner's dashboard says when it couldn't be made, for example with a full disk.
- `test/production-ready.test.mjs` and `test/production-ready-browser.mjs` act these cases out.

## Existing settings and data

The local `.env` contains a private copy of the original settings, with port 3001
and a local database directory. Existing RaiRock PIN overrides and the owner
password continue to work. PINs changed in Admin are retained in the database.
For a fresh installation, copy `.env.example` to `.env` and fill in its values.
Keep `.env` private.

`rairock.db` is a consistent snapshot of the original RaiRock database at the time
of separation. It retains menu items, sales, receipt numbers, inventory, staff,
passkeys and saved settings. The server opens only this database; it does not
create or use an Ambiente `data.db`. Back up `rairock.db` regularly (the server also keeps
its last three daily copies, see above).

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

On POS, add the items, then choose **Discount** in the order panel.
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

POS cash checkout, historical Barista receipt numbering, receipt printing,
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

The tablet suite covers 16 main viewport sizes plus additional checkout and
keyboard configurations. It checks all five screens, each admin section,
rotation, numeric entry, bulk quantities, busy unpaid-order lists, checkout,
kitchen updates, receipts, inventory, and offline reload/synchronization.
Short portrait tablets place checkout panels side by side; taller portrait
tablets stack them. See [TABLET-CHECK.md](TABLET-CHECK.md) for scope and device limits.
