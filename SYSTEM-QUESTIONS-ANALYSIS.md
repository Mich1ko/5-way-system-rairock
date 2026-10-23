# RaiRock: customer timing and discount questions

Reviewed: October 23, 2026. Scope: this standalone RaiRock repository. Findings are based on source inspection and temporary-database verification; the live store database was not changed.

**Implementation update:** Following this initial analysis, manual discounts were enabled for RaiRock POS and Barista, including sale creation, receipt edits, payment summaries, printed receipts, and Admin receipt details. The discount-disabled findings below describe the original state before that change. Automatic eligibility, allocation, and category-specific tax rules remain outside the implemented manual workflow. See README's Manual discounts instructions for current use.

## 1. Does the system record customer time in and time out?

**Partly.** The system has seating and departure timestamps, but it does not yet have an independent customer check-in workflow.

| Question | Current behavior | Gap or limitation |
| --- | --- | --- |
| What time did customers arrive? | Selecting a free table captures `seatedAt`; completing the sale saves it as `seated_at`. | This is the time staff selected the table, not independently verified arrival. Seating is not shared occupancy until the sale is saved. |
| What time did they order? | `created_at` records when staff complete the sale. Additional sales have their own timestamps. | There is no separate saved timestamp for when staff first took or submitted an unpaid order in the active RaiRock flow. |
| What time did they pay? | The normal cashier flow collects payment when completing the sale. | Payment and order creation are effectively the same event; there is no separate later settlement workflow in this screen. |
| When did cooking start and finish? | Kitchen Start and Done actions save kitchen timestamps. | These depend on staff actions; Done does not establish that food reached the table. |
| What time did customers leave? | Staff select an occupied table and press **Bill out · table free**. The server saves `billed_out_at` and frees the table. | Departure is manual. Pressing early or late makes the recorded departure inaccurate. |
| Can we see how long they stayed? | Table screens show seated time and elapsed minutes. Admin metrics calculate occupancy for completed timestamp pairs. | Accuracy depends on selection and release actions. A full customer timeline is not presented as a dedicated history view. |
| Does it track each customer separately? | A party has a table, guest count, and optional VIP/repeat tag. | No individual arrival/departure tracking for each member of a party. |
| What happens overnight? | Shared occupancy is based on today's paid table receipts. | An unreleased party stops appearing occupied the next day without a recorded departure. |
| What happens offline? | Completed sales and their table metadata can be queued locally and synchronized. | Other devices cannot rely on unsynchronized occupancy. Bill out requires a server request and has no equivalent offline queue in this flow. |

### How timing currently works

1. Staff choose a free table. The device captures a seating time.
2. Staff enter items and collect payment.
3. **Complete sale** saves the seating time and transaction time, sends the order to the kitchen, and makes the occupied table visible to other connected devices.
4. Kitchen staff press **Start**, then **Done**.
5. Extra purchases are saved as additional paid receipts for the table, retaining the original seating time.
6. When the party leaves, staff press **Bill out · table free** to save departure and release the table.

The current **Bill out** action releases an already-paid table. It does not request a bill or collect a final unpaid balance.

### Proposed timing workflow

Create a saved table visit as soon as staff press **Seat guests**. Record arrival, order submission, kitchen progress, payment, and departure as separate events. If RaiRock wants payment after dining, support unpaid orders and a final settlement step; otherwise retain payment at order submission while still saving arrival independently.

Use **Release table / Guests left** for the departure action so its purpose is clear. Show the visit timeline and total duration in Admin. Keep an unresolved visit visible across midnight until staff release or correct it, and record who made a correction and why.

## 2. Are PWD, senior citizen, and other discounts working?

**They are not enabled for RaiRock.** There is reusable manual-discount code, but the active cashier screen hides it and the server ignores a submitted discount when creating a RaiRock sale.

| Question | Current behavior | Gap or limitation |
| --- | --- | --- |
| Can the cashier select PWD or Senior? | The shared editor contains PWD, Senior, and General labels. | The Discount button is restricted to the inactive Ambiente store path. |
| Can staff enter a percentage or peso amount? | Shared calculation code supports both and requires a reason. | This is not available through normal RaiRock checkout. |
| Will the server subtract a supplied discount? | RaiRock order creation sets the discount to null. | Sending a discount directly does not enable it. |
| Are PWD/Senior amounts calculated automatically? | Existing labels only identify a manual discount. | No category-specific eligibility or statutory calculation workflow is implemented in the shared editor. |
| Can only eligible diners/items receive a discount? | The shared manual calculation applies to the receipt subtotal. | No eligible-diner allocation or item-specific discount controls are provided there. |
| Are supporting customer details recorded? | The shared discount contains kind, value, label, and reason. | It has no structured beneficiary or ID-verification fields. |
| Will a discounted receipt be printed? | Receipt rendering contains discount rows. | That capability alone does not make RaiRock discounts functional. |
| Is there a dedicated discount approval/reporting process? | The shared calculation stores a discount and reason when enabled. | A RaiRock-specific approval policy and category report still need definition and verification. |

### Should the cashier calculate it and subtract the amount manually?

The proposed interface can let an authorized cashier select a category and enter a permitted percentage or fixed amount; the system should calculate and save the deduction, amount due, and change together. Simply accepting less cash against today's undiscounted total leaves the sale inconsistent and normal checkout blocks insufficient payment. Changing a portion price also does not produce a separate discount record.

For PWD and senior citizen discounts, the calculation rules, eligible charges, tax treatment, and required records must be specified and verified before implementation. This review does not establish legal rates or compliance. A generic whole-bill percentage is not enough to demonstrate that those requirements are met.

## 3. Questions to resolve before implementation

1. **When do customers pay?** On every order, or once after dining? The current cashier flow uses payment per sale.
2. **What starts arrival time?** Actual arrival, seating, or the cashier opening the table? Who records it?
3. **Who marks departure?** Cashier or floor staff, and should payment and table release remain separate?
4. **How are timing mistakes handled?** Should an owner correct missed arrival/departure events with a recorded reason?
5. **Which discount categories are required?** PWD, senior citizen, promotions, employee discounts, or other categories?
6. **Who can approve each discount?** Cashier permission, owner approval, and limits for manual amounts.
7. **How are mixed groups handled?** Identify eligible diners and applicable items or shares before calculating the deduction.
8. **What happens with additional orders?** Apply eligibility consistently across the party's receipts and avoid duplicate deductions.
9. **Can discounts be combined?** Define how competing discounts are selected and how edits, voids, and refunds affect them.
10. **What must receipts and reports show?** Original amount, category, applicable base, deduction, tax, final amount, and responsible staff.
11. **What must work offline?** Define seating, discounts, departure, and conflict handling when two devices act on the same table.

## 4. Suggested implementation order

1. Decide the payment model and approved discount rules.
2. Enable a complete RaiRock discount workflow in both frontend and backend, with receipt and sales-report verification.
3. Save seating independently of payment and separate order, payment, and departure events.
4. Add visit history, corrections, overnight handling, and synchronization safeguards.

## Evidence and verification

- `client/src/tables/TablesBoard.tsx`: seating time capture, occupied-table display, and release button.
- `client/src/main.tsx`: sale timestamp capture, payment flow, offline sale queue, receipt rendering, and Ambiente-only Discount control.
- `rairock-tables.js`: saved seating/departure columns, paid-receipt occupancy, release endpoint, and table metrics.
- `server.js`: RaiRock discount suppression during order creation and discount restrictions during edits; kitchen timestamp updates.
- `client/src/discount-editor.tsx` and `dining-domain.js`: reusable manual-discount fields and arithmetic.
- Passed `node --test test/rairock-tables.test.mjs` against a temporary database, covering table receipts, party grouping, metrics, and release.
- A separate temporary-database API probe submitted a PWD-labelled percentage discount. The saved sale retained the full subtotal as its total, stored zero discount, and saved `discount_json` as `null`, confirming RaiRock ignores the submitted discount.

The initial review was an analysis deliverable; the implementation update above records the subsequent discount changes.
