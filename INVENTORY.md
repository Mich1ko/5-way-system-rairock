# Kitchen inventory: RS / IN / OUT

Open **Inventory** for the kitchen stock book. Both inventory staff and admins
can open **Menu stock links → What each menu item uses** on this screen to set
packaged-item links and ingredient recipes. **Admin → Inventory** provides the
same editor and stock book. Like the paper, there are three books: **Kitchen**
(Beef, Goat, Chicken, Pig, Sizzling Seafoods, Seafoods Product, Breakfast,
Noodles / Pasta), **Bar** (Drinks, Beers, Liquor / Wine) and **Ingredients**
(Groceries, Groceries Ingredients, Groceries Spices, Groceries for Sauce,
Others for Kitchen, Suka-Rai); switch between them at the top. The seven-day sheet follows the paper categories and names. **RS** is each day's closing remaining stock (the
current balance for today), **IN** is received/returned stock, and **OUT** is
orders, other usage and waste. Dates use Asia/Manila. Count corrections and opening
balances appear as **Adj** rather than deliveries or sales.

The screen opens on the **Stock board**: every item by paper category, low items in red, and any paper row
that isn't set up. Tap an item to record a delivery, a count, prepped portions, usage or waste, and to reach its
menu links, reorder level or settings.

For direct access, press **Stock** beside a menu item in **Admin → Tables & menu**
or the searchable menu list under **Inventory → Menu stock links**. Its stock
editor opens with that menu item already selected. The stock board's item window also
has **Menu links**, which preselects that stock when adding it to a menu recipe.

## Who can do what

- **Owner** (admin panel): adds stock items, sets them up, links them to the menu
  and changes any setting.
- **Inventory inspector** (inventory tablet): counts stock, records deliveries,
  usage and waste, links menu items, sets reorder levels, and adds or removes items.
- **Cashier** (POS → More → *Stock (staff code)*): counts stock, records
  deliveries, usage and waste, and sets reorder levels. It always opens with the
  cashier's personal staff code, and every change is recorded under that name.
  The cashier can also add or remove items and change menu links and prep lists.

Once anyone in a position has a staff code, the inspector's stock changes also
need a code. Items below their reorder level show at the top of every admin page.

## How weighed food is priced and measured

- 43 dishes are sold by weight, each with a **price per 100 g**. The cashier enters the weight and the till works out the
  price. A by-weight dish with no rate (empty in Admin → Tables & menu) still has its price typed in for each portion.
- The cashier's till asks for **today's prices per 100 g** at the first sign-in of the day, and **Today’s prices
  per 100 g** in the till's **More** menu opens them again at any time. Orders already sent keep their price. Creamy Dory is sold each, not by weight.
- The **weight** is what leaves stock. **Menu stock links → Dishes sold by weight** lists the dishes that take nothing
  out yet and links a whole menu group at once: 850 g on the scale takes 850 g out (1,000 g, or 1 kg, per kg sold).
  Dishes already linked per kg, or set as untracked, are left as they are. Change a dish's amount afterwards if the raw
  weight differs from the weight on the scale, e.g. 1,100 g per kg for 10% trimming.
- Stock for these dishes must be kept in **g or kg**. An item counted in pcs can't follow a weight; the screen says so.
  Lapu has two paper rows (Ulo and Unod), so staff choose which one it is cut from.

## Pieces weighed one by one (optional)

For whole fish, panga or buntot, tick **Weigh each piece when it comes in** on the item (g or kg only). Deliveries are then
entered as pieces, one weight each. At the till, **Weight / price** offers those pieces: tapping one fills in its weight, and
the price follows from it. A picked piece can't be sold twice and its weight can't be edited on the order. If the
order is voided before cooking starts, the piece goes back; after that it is waste, like the rest of the stock.
Typing a weight still works, so the pieces and the recorded grams can drift apart: the item window shows both and can set
the stock to the pieces. Tick **already in the recorded stock** when first weighing fish that was counted before.

## Portions the kitchen preps

Items counted in portions are of the kind **Portion**. **Menu stock links → What prepping a portion uses** lists what one
portion takes (180 g beef for one Tapa). Recording **IN · Prepped** 12 adds 12 portions and takes 12 × 180 g beef out. A
dish should then use the portion, not the raw beef as well, or the beef leaves stock twice. Amounts left blank, here and
on a dish, keep the link and take nothing out until they are entered.

## End-of-day count

**End-of-day count** is the screen staff use at closing. It lists every stock
item in the selected book with one box and its unit. Staff type what is on the
shelf and press **Save**. Blank rows are skipped. No reason is asked.

- The recorded balance is hidden, so the number typed is a real count and not
  a copy.
- Weighed items are always typed and shown in grams, including items stored in
  kg. Put the container on the scale and type the reading.
- A count far from the recorded balance (more than 25%, and more than 2 units
  or 200 g) comes back once under **Count again?**. Staff fix the number, or
  confirm that it is right. Nothing is saved until then.
- After saving, the screen lists every item whose count differed from the
  system. Each count is logged with the staff name, time and difference.

## Initial setup

The first start of the server loads every row of the three paper books as a stock item (182), once. Each starts at 0
and shows **Not counted** until staff count it: no balance is made up. The unit is a suggestion: grams for the rows the
paper records in grams or that are sold by weight, portions for kitchen dishes, bottles or cans for the bar and pcs
otherwise. **Check it before the first count.** The owner corrects it under the item's **Settings**; once the item was
counted, moved or sold, the unit stays. (The inspector or cashier can instead remove the item and add it again.)

Dishes are linked at the same time where the paper has that same dish or bottle (one San Mig Light takes one SML, one
Beef Tapa takes one portion of Tapa), and dishes sold by weight are linked to their fish, except Lapu. The list is
`paperLinks` in `inventory-catalog.js`. Glasses and shots, San Mig Lemon, Fundador 70 cl and every recipe amount are left
for staff. Items already in the inventory, items removed earlier and dishes already linked or set as untracked are not
touched. An item removed later stays removed; its paper row returns under **not set up yet**. Set `PAPER_STOCK=off` to
start without the paper items.

Extra ingredients can be added under their own category. Owner stock settings support reorder thresholds and receiving
pack conversions (for example, 1 bag = 5 kg).

Under **What each menu item uses**, select ingredient recipe, packaged stock, or
explicitly untracked. Recipes can combine fixed quantities per portion with
quantities per kg of entered seafood weight. For example, fish recorded in kg
uses 1 kg per kg of portion weight; oil can use a fixed 20 mL per portion.
Recipe changes affect future lines; existing lines retain their captured recipe.
Items marked as needing review retain their prior tracking until configured.

## Orders and staff updates

Sending an order deducts stock once; payment and printing do not deduct again.
A sale is never refused for stock. If the recorded balance is too low, the order
still goes through and the item shows **Needs count** until the next physical
count corrects it. New orders require online confirmation. Offline work remains a draft;
**Check and finish checkout** reuses its original identifier. Pre-existing offline
queues remain on the device and require explicit review before sending.

By-weight menu items need a weight and a unit (g or kg) as well as the typed
price. The weight is what leaves stock, so the form shows it back in grams
before saving and asks once about a weight under 50 g or over 5,000 g.

Reducing or voiding an order asks nothing about stock. Lines that never go to
the kitchen (bottles, cans) return to stock. A kitchen line returns only while
its ticket is still **new**; once the kitchen has started it, the stock is
recorded as waste without deducting it again. Historical receipts use their captured menu totals,
not invented portion weights. Add new weight-tracked portions as a new order when
editing a legacy receipt cannot safely identify its original portion usage.

Staff can receive stock, record other usage or waste, and enter a physical RS count.
The form previews conversion and the resulting balance. Stale counts are rejected;
reload the balance and review before submitting again. Every write uses a retry
identifier. History is append-only, with actor, time, before/after balance, reason,
and order references. Corrections are new entries, not edits to old movements.

## Interfaces and deployment

- Stock write APIs require `operationId`; stock changes also require `expectedVersion`.
- Recipe writes require `operationId`, `expectedVersion`, `mode`, and ingredients.
  Ingredient `basis` is `portion` or `kg`, with `qty` in the stock item's unit.
- Order creation uses its existing `clientId`. Order edits and voids require
  `operationId` and `expectedVersion`. Retry the exact request with the same ID.
- `POST /api/inventory/counts` saves an end-of-day count: `operationId`,
  `entries` (`itemId`, `amount`, optional `unit`) and optional `confirmed` item
  IDs. A far-off entry that is not confirmed returns 409 `COUNT_CHECK` with the
  items to recount, and saves nothing.
- Order edits and voids may still send `stockReturns` and `stockReason` to split
  returned and wasted stock explicitly; without them the rule above applies.
- `GET /api/inventory/sheet?start=YYYY-MM-DD&days=7` supplies daily balances.
- `GET /api/inventory/history` supports `itemId`, `from`, `to`, `actor_name`,
  `kind`, `order_id`, and a `before` cursor, returning up to 100 rows per page.
- `GET /api/admin/inventory/reconciliation` compares balances against migration
  baselines plus subsequent movements. Nonzero differences need investigation.

Deployment uses an additive startup migration. If existing inventory is present,
the app first creates and integrity-checks a sibling database backup named
`rairock.db.before-inventory-<timestamp>.bak`. Existing balances and logs are kept;
historical sales are not replayed. Keep this backup with normal operational backups.
A rollback requires restoring the matching backup with the server stopped, rather
than running old inventory writers against the new ledger. Batch production,
expiry lots, purchasing and branch transfers are not part of this release.

Validation: `npm test`, `npm run typecheck`, `npm run build`, and
`node --test test/inventory-browser.mjs`. Inventory tests cover concurrent stock
claims, duplicate operations, weighted portions, cancellations, end-of-day
counts, selling below zero, reconciliation, and migration/reopen behavior.
