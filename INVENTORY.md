# Kitchen inventory: RS / IN / OUT

Open **Inventory** for the kitchen stock book. Both inventory staff and admins
can open **Menu stock links → What each menu item uses** on this screen to set
packaged-item links and ingredient recipes. **Admin → Inventory** provides the
same editor and stock book. Like the paper, there are two books: **Kitchen**
(Beef, Goat, Chicken, Pig, Sizzling Seafoods, Seafoods Product, Breakfast,
Noodles / Pasta) and **Bar** (Drinks, Beers, Liquor / Wine); switch between
them at the top. The seven-day sheet follows the paper categories and names. **RS** is each day's closing remaining stock (the
current balance for today), **IN** is received/returned stock, and **OUT** is
orders, other usage and waste. Dates use Asia/Manila. Count corrections and opening
balances appear as **Adj** rather than deliveries or sales.

For direct access, press **Stock** beside a menu item in **Admin → Tables & menu**
or the searchable menu list under **Inventory → Menu stock links**. Its stock
editor opens with that menu item already selected. Inventory stock cards also
have **Menu links**, which preselects that stock when adding it to a menu recipe.

## Initial setup

Paper-sheet rows without configured stock display **Set up unit and opening
count**. Select a row, verify its name, choose its real unit, and enter the actual
count. The photographs contained no units, balances or recipe amounts; none are
inferred. Extra ingredients can be added under their own category. Owner stock
settings support reorder thresholds and receiving pack conversions (for example,
1 bag = 5 kg). Existing stock units cannot be relabeled after recording history.

Under **What each menu item uses**, select ingredient recipe, packaged stock, or
explicitly untracked. Recipes can combine fixed quantities per portion with
quantities per kg of entered seafood weight. For example, fish recorded in kg
uses 1 kg per kg of portion weight; oil can use a fixed 20 mL per portion.
Recipe changes affect future lines; existing lines retain their captured recipe.
Items marked as needing review retain their prior tracking until configured.

## Orders and staff updates

Sending an order deducts stock once; payment and printing do not deduct again.
The server checks combined ingredient requirements atomically. Shortages block
sending; an owner password and reason can approve that exact request for five
minutes, provided stock has not changed. The exception and negative stock remain
visible. New orders require online confirmation. Offline work remains a draft;
**Check and finish checkout** reuses its original identifier. Pre-existing offline
queues remain on the device and require explicit review before sending.

Reducing or voiding an order opens **Confirm unused stock**. Return only physically
recoverable quantities. Zero is the default; the remainder is classified as waste
without deducting it again. Historical receipts use their captured menu totals,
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
- Stock shortage responses use `STOCK_SHORTAGE`; recoverable-quantity challenges
  use `STOCK_RETURNS_REQUIRED`. The client handles these through explicit dialogs.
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
claims, duplicate operations, weighted portions, cancellations, rollback,
reconciliation, and migration/reopen behavior.
