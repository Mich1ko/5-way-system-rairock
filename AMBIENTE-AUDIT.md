# Café Ambiente production system - December 23, 2026

Compared with [TooManyWordss/5-way-system](https://github.com/TooManyWordss/5-way-system) at commit `5a113df`.
The features added are listed in README.md under "Features shared with Café Ambiente".

Kept as RaiRock already had it: manual kitchen Done, offline orders and payments, the app keypad, portion pricing,
tax handling, colours, menu, floor plan and staff.

Not imported: add-ons attached to a drink, the drink sizes editor (sizes stay separate menu items here), the Barista
column and drinks printer, printers shared between tablets, the owner's cashier-copy switch (RaiRock asks each time), steak pieces and per-gram pricing, Ambiente's menu, floor and
staff data, and its tablet/cloud hosting scripts. Ambiente lists staff codes for the owner; since January 2027 RaiRock's owner can look them up one at a time too, and
each look-up is recorded.
The automatic price rise is included but ships switched off.

---

# Latest Ambiente integration - October 31, 2026

Reviewed [TooManyWordss/Ambiente-Proto](https://github.com/TooManyWordss/Ambiente-Proto)
at commit `381c433e612a17ec9af03a37ff65694a15073156`, fetched on October 31, 2026.
The two new commits since `4715b8554fd62e32c99028b00052cbb482fdb862`
change eight files: station-specific slips/printing, POS printing and the top-bar menu.
The current full POS flow was reviewed as well as that commit delta.

Applied to RaiRock:

- Three visible steps: Table -> Order -> Send for dine-in, then payment at table
  bill out; Table -> Order -> Pay & print for takeout, with explicit confirmation.
  Sending returns to Tables and prints only required preparation tickets.
- Kitchen/Barista automatic printing defaults on for new setups. A cutoff avoids
  printing an old waiting backlog, including pre-existing edited orders. Saved
  Off choices and uncertain-job records survive reload.
- Separate station slips, paper tear boundaries when there is no cutter,
  station-specific connection messages, and no print prompts in terminal mirrors.
- Navigation menus can extend below the header and appear above the screen panes.
- Printed prepayment bills are labeled BILL - UNPAID.

Already supported and retained: per-station printer ledgers and revision keys,
food/drink routing, cashier fallback printing, atomic multi-order bill out,
cent-exact discounts, notes, manual portion prices, captured recipes, offline
submission/recovery and independent manual station Done controls.

The source's short slip-content hash was not substituted for RaiRock's stored
station revision counters; the counters avoid hash collisions and retain old
print ledger keys. Source automatic item completion was not imported: the user
requires manual Done. Barista remains drinks-only rather than importing the
source's desserts routing. The current floor arrangement, larger map, app keypad,
manual portion pricing, terminal access and prior VAT choice remain in force.

The reference build, typecheck, 32 API/domain tests and 4 browser tests passed.
RaiRock passed 34 API/domain tests, 21 browser regression tests and 11 tablet
tests, plus TypeScript, production-build and whitespace checks. Five additional
WebKit checks passed for the new steps and station printing. Tests use temporary
databases and simulated printers, without production sales, physical print jobs,
remote writes or pushes.

---

The following is the earlier October 30 audit. Decisions about keeping four steps,
the Barista till, or omitting combined table payments have since been superseded
by the user's subsequent requests and the integration above.

# Ambiente comparison and kitchen workflow audit

Follow-up: the later Barista request supersedes the original "keep the till"
decision recorded below. `/rairock/barista` now uses a drinks preparation queue
with station authorization, independent Done confirmation and separate tickets.
See README.md and the preparation API/browser tests for the implemented routing.

Reviewed October 30, 2026 against
[TooManyWordss/Ambiente-Proto](https://github.com/TooManyWordss/Ambiente-Proto),
commit `4715b8554fd62e32c99028b00052cbb482fdb862`.
The previous integration used `b423f91b1c5982b6092733a5eccc36b00dc5ecf6`.
The comparison covers three newer commits and their 44-file change set, with
functional checks of kitchen, notes, payments, discounts, receipts, inventory,
station permissions, tablet entry and navigation.

The reference checkout is separate from RaiRock. Its dependencies, build and
tests ran there. All test servers used temporary databases; no production sales,
printer jobs, deployment, remote changes or pushes were performed.

## Kitchen changes applied to RaiRock

1. **Start all remains available** while any item is waiting. It works after
   another item starts or becomes ready, preserving existing preparation times
   and ready marks. It does not reset finished items.
2. **Item readiness never closes the ticket.** Every item can be ready while the
   ticket remains Preparing. It stays on the display after refresh and presents
   “All items ready - press Done to close this ticket.”
3. **Done explicitly completes the whole ticket.** It marks remaining items
   ready, closes the ticket and enables the cashier's ready-to-collect alert.
   Kitchen completion does not record payment or free an unpaid table.
4. A ready item can be undone before the ticket is closed. Done stays disabled
   until preparation has begun; Start all is disabled when nothing is waiting.
5. Ticket changes lock during the request, including rapid repeat taps.
   Version checks reject stale screens, load the current ticket, and show a
   retryable error rather than silently overwriting another staff member's work.
6. Bulk updates, item updates and audit records are transactional. Cancelled or
   voided orders cannot be started or finished. Kitchen actions remain restricted
   to kitchen staff and the owner. Disconnected controls stay disabled.
7. Old pending fetches cannot overwrite a newer live kitchen event. The footer
   keeps Start all and Done within the tablet workspace while long item lists
   scroll within the ticket.

No database migration is needed for these changes. Existing open tickets retain
their item states. Tickets already closed before this update are not reopened.

## Confirmed issues in the current upstream source

These findings describe the reference source, rather than faults introduced by
this RaiRock update. Its existing automated tests pass, but do not cover these
additional cases.

| Finding | Reproduction and effect | RaiRock handling |
| --- | --- | --- |
| Ticket auto-close and lost bulk-start action | `server/kitchen/routes.js` settles the ticket when the last line is ready; the client also filters out tickets without unfinished lines. Its single footer action switches away from Start all when any item begins. | Fixed with separate Start all/Done controls and explicit ticket completion. API and browser regressions cover partial preparation, all-ready persistence, refresh and final closure. |
| Different preparation notes collapse during receipt edits | Create two lines for the same menu item with “No onions” and “Sauce separately”, quantity 1 each. Edit the first quantity to 2. The reference returns HTTP 200 with one quantity-3 line containing only “Sauce separately”. Its `lineKey(menuItemId, grams)` and aggregate maps discard the original line identity. | Retains independent sold-line IDs, portion prices and notes. Existing note/portion tests plus the new kitchen tests verify preservation. |
| Unpaid overnight kitchen work disappears | Create a table order with `payLater:true` and yesterday's timestamp. It is saved with `status:'open'` and `kitchen_status:'new'`, but `/api/kitchen/tickets` omits it because of `created_at >= today`. | Pending kitchen work has no day cutoff. A regression checks that an unpaid order from the previous day remains visible. |
| Barista can update a kitchen food line | With a barista session, PATCH a kitchen food item's `/api/orders/:id/items/:itemId/kitchen` with `state:'ready'`. The reference returns HTTP 200 and marks it ready. The per-item route accepts both roles without checking the line's station, despite separate station screens. | Preserves the original kitchen-only preparation permission. Tests reject POS/barista calls to both bulk and item endpoints. |
| Consolidated bill allocation can become negative | Call `tableBill` with five orders of one cent each and a three-cent fixed discount. The total deduction is 3, but per-order deductions are `[1, 1, 1, 1, -1]` because each earlier share rounds up and the last gets the remainder. | The upstream consolidated allocator was not imported. RaiRock retains its existing order-level settlement and once-rounded selected-food discount calculation. A future consolidated billing feature needs a bounded allocation method and its own tests. |

Relevant upstream paths are `client/src/kitchen/Kitchen.tsx`,
`server/kitchen/routes.js`, `server/sales/routes.js`, and
`dining-domain.js`, all at the reviewed commit above.

## Feature comparison

| New upstream capability | RaiRock decision |
| --- | --- |
| Optional cook notes, quick note choices and printed notes | RaiRock already supports 300-character notes, independent lines and applying a note to one item from a quantity. Notes remain visible on order review, kitchen, receipts and kitchen slips. Upstream quick note chips were reviewed but not added in this kitchen fix. |
| Per-item pickup alerts before an entire ticket is finished | RaiRock intentionally releases the collection alert after the cook's manual Done confirmation. Item-ready marks alone keep the ticket open. |
| Pay-later table orders and a combined table bill | RaiRock retains the requested four-step flow: order, explicit completion/send, then payment and printing. Unpaid orders survive refresh/offline recovery and cannot release a table. Combining several completed orders into one payment is a distinct upstream feature and was not added. |
| Senior/PWD group discounts, VAT options and ID fields | Existing selected-food sharing discounts, exclusions and amount shortcuts are preserved. Tax/VAT behavior remains unchanged, consistent with the earlier instruction to skip that change. |
| Full letter/number keyboard replacing the tablet keyboard | RaiRock retains its built-in amount pads, optional native cash keypad, Enter/Done dismissal and Done typing fallback. The upstream keyboard can submit forms on Enter, which differs from the requested explicit order/payment confirmation. |
| Steaks automatically priced per gram and named by size | RaiRock retains its established final portion price and optional weight/unit workflow. Menu prices, portion semantics and existing sold lines were not replaced with the steak catalog. |
| Barista becomes a drinks preparation display | RaiRock keeps its original barista till and independent receipts. A separate drinks display would need explicit item-to-station routing and permission checks; it was not substituted for the till. |
| General-terminal picker removed; logos link to the main page | RaiRock retains the previously requested direct general terminal and current sign-out navigation. |
| Owner receipt edits, recipe adjustments, reporting, live screens and printer updates | Existing RaiRock integrations were regression-tested, including stock reconciliation, note/portion retention, paid/unpaid separation, receipt formatting and duplicate-print protection. |

The comparison therefore does not mean every new Ambiente product behavior was
copied into RaiRock. The kitchen correction follows the requested workflow;
the remaining differences above are recorded for a deliberate future feature
decision.

## Validation

| Project/check | Result |
| --- | --- |
| RaiRock API/data suite | 27 passed |
| RaiRock browser regression suite | 16 passed |
| RaiRock tablet suite, including 16 main screen profiles | 11 passed |
| New kitchen browser tests repeated with WebKit | 2 passed |
| RaiRock typecheck, production build and whitespace checks | Passed |
| Unmodified Ambiente reference API/data suite | 32 passed after preparing its required production build |
| Unmodified Ambiente reference browser suite | 4 passed |
| Unmodified Ambiente reference typecheck and production build | Passed |

The kitchen tests exercise paid and unpaid orders, notes and quantities,
partial/bulk preparation, undo, repeated taps, stale versions, cancellation,
overnight work, offline/reconnect behavior, explicit closure and cashier alerts.
Screenshots of the all-ready ticket awaiting Done were reviewed at 600×960 and
800×500; the new kitchen browser test also checks 768×1024, 1024×600 and
1366×1024. Browser checks do not operate a physical tablet keyboard or printer.

Run the RaiRock checks with `npm test`, `npm run typecheck`,
`npm run test:browser` and `npm run test:tablet`.
For the additional WebKit kitchen run, set `KITCHEN_BROWSER=webkit` and execute
`node --test --test-concurrency=1 test/kitchen-workflow-browser.mjs` after building.
