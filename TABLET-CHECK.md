# Layout and speed check - December 25, 2026

Every till, waiter, kitchen, inventory and owner screen was opened at 12 tablet sizes from 600x960 to 1340x800 (and the
till at 800x500 and 600x800) and checked for buttons off screen, covered, cut or too small to tap.

- The order screen gives up two rows less to banners: the draft note sits under the order's title, and who the order is
  for is one row. The table map's key and zoom share a row, so tables are drawn larger.
- The till can no longer end up scrolled with its header cut off. Dish names no longer run under the "i".
- Kitchen tickets show more dishes on short screens and say how many items they hold.
- Tapping "Waiting" or "Ready" beside a table opens it. Number headings line up with their columns.
- An item added to stock appears in the book it belongs to, which opens after adding it.

The older tablet tests that described the previous offline queue, stock dialog and staff buttons were brought up to date:
a takeout sale made without a connection waits as "Checkout awaiting confirmation" and is finished once online.

---

# Current workflow update - October 31, 2026

The latest Ambiente integration supersedes earlier four-step descriptions below.
Dine-in uses Table -> Order -> Send and returns to Tables unpaid; payment is
through table bill out. Takeout uses Table -> Order -> Pay & print with order
confirmation before the cash controls. App keypads remain the default.

All 11 Chromium tablet cases and 21 browser regression cases passed with these
steps, including repeat-send locking, offline takeout recovery, table discounts,
portion metadata, reconnects, map readability and explicit manual station Done.
Station printing defaults on for new setups, skips an existing backlog and
retains saved Off choices. Printer tests use simulated USB/BLE devices.

The earlier audit records follow for the individual features and device limits.

# Tablet layout and workflow audit

Expanded October 30, 2026 using Chromium touch emulation, with six additional
WebKit workflow checks. Tests use temporary SQLite databases; they do not create transactions in the store database.
Sizes below are CSS pixels, including space lost to browser bars and display
scaling, rather than the panel's physical resolution.

## Screen coverage

All five screens (POS, Barista, Kitchen, Inventory and Admin), plus every admin
section, are checked at these 16 sizes:

| Portrait | Landscape |
| --- | --- |
| 600 ? 800 | 960 ? 540 |
| 600 ? 960 | 1024 ? 552 |
| 768 ? 1024 | 1024 ? 600 |
| 800 ? 1160 | 1067 ? 540 |
| 820 ? 1180 | 1180 ? 820 |
| 834 ? 1194 | 1194 ? 834 |
| 1024 ? 1366 | 1280 ? 620 |
| | 1366 ? 1024 |
| | 1440 ? 900 |

Additional menu/checkout profiles include 800 ? 500, 800 ? 1280 and 1280 ? 800.
The existing Redmi checks also cover 667 ? 1067, 1067 ? 600, 1280 ? 720,
800 ? 560, and a keyboard-sized 1280 ? 420 viewport.

## Layout fixes

- Narrow menu panes use a compact two-row header. Search can shrink alongside
  Clear and Availability; ordinary help text yields space on shorter screens.
  Availability-mode instructions remain visible.
- Short portrait checkout uses side-by-side panels so the receipt, total,
  Back, Discount and cash controls remain visible. Taller portrait checkout
  stacks the receipt and payment panels with more room for the receipt.
- Short landscape checkout uses four keypad rows and three quick-cash columns.
  Reset clears cash; the duplicate Clear key is hidden at this size.
- Long unpaid-order queues scroll in a bounded panel instead of displacing
  the floor map. Table chips provide touch-sized alternatives to the map.
- Dialog height follows the visual viewport, including keyboards that overlay
  the page. Their contents scroll to reach confirmation/cancel actions.
- Cash controls retain at least 44px height; editable fields use 16px text on
  touch screens. Notes keep readable text without forced keyboard zoom.

## Entry speed and safeguards

- Enter/Done blurs number, amount and search inputs without submitting their
  forms. Sign-in keeps its usual Enter behavior; notes still allow new lines.
- Done typing dismisses the device keyboard without submitting its form. It
  supplies an exit for number keyboards without a return key.
- Cash defaults to the built-in keypad. Tablet keypad explicitly opens the
  native decimal keypad; App keypad switches back. Using a built-in number key
  dismisses a focused native keyboard. Invalid cash text is not accepted.
- Menu-item taps dismiss search typing while adding the item. Clear resets
  the search without reopening the keyboard.
- Tap an item quantity for direct entry or 1/2/5/10 shortcuts. Saving requires
  a whole number from 1?99 and an explicit Save quantity tap. Notes and portion
  prices stay attached; Undo and refresh recovery are tested. Reducing quantity
  also clamps the discount's selected quantity to the remaining food.
- Order completion locks immediately, including during the seating check. A
  rapid repeat-tap test holds that check open and verifies one order submission.
- Table confirmation, seating checks, order review, insufficient-cash blocking,
  explicit payment, receipt choice and stable retry identifiers remain in place.

## Functional and regression checks

The tablet suite checks page overflow, clipped or overlapping cash controls,
receipt item/total/actions access, menu taps at 15 sizes, a 24-order unpaid queue,
quantity validation/Undo/draft recovery, Enter behavior, and synthetic visual
viewport overlays for shared-discount and portion dialogs.

Existing checks cover rotation, all five logins, note splitting, shared discounts
and exclusions, paid/unpaid boundaries, kitchen updates and pickup alerts,
receipt edits/voids and 58/80mm rendering, inventory, reports, staff management,
service worker installation, offline reload, queuing and one-time synchronization.

Run:

```powershell
npm test
npm run typecheck
npm run test:browser
npm run test:tablet
```

Optional WebKit engine run for the new tablet audit:

```powershell
npx playwright install webkit
$env:TABLET_BROWSER = 'webkit'
node --test --test-concurrency=1 test/tablet-input-browser.mjs
Remove-Item Env:TABLET_BROWSER
```

Set `RAIROCK_SCREENSHOT_DIR` to save screenshots. The audit images are kept
under `.codex-artifacts/tablet-audit` when enabled.

## Recorded results

All checks passed after the fixes:

| Check | Passing cases |
| --- | ---: |
| API, pricing, receipts, inventory and data integrity | 25 |
| General browser regression suite | 14 |
| Chromium tablet suite | 11 |
| Additional WebKit tablet workflow checks | 6 |

TypeScript checking, production build and whitespace checks also passed.

## Barista preparation follow-up

The Barista screen now shares the Kitchen ticket layout instead of the POS
layout. Its drinks-only queue was checked at 600x960, 768x1024, 800x500,
1024x600 and 1280x800, including visible Start all/Done controls and no page
overflow. Screenshots were reviewed in portrait and short landscape layouts.
The existing 11-case tablet suite also passed with the new Barista screen.

The expanded regression suite passed 31 API/domain cases and 18 browser cases.
Two additional WebKit cases passed for mixed-order routing, separate simulated
USB printers, notes, manual station completion, reconnect, reload and edits.
Kitchen and Barista can act concurrently without false version conflicts;
an edit invalidates only the station whose items changed. Build and TypeScript
checks passed. These checks use temporary databases and simulated printers.

## Table bill-out follow-up (October 31, 2026)

Occupied cashier tables open the new payment dialog. The new flow was checked
at 600x960, 768x1024, 800x500, 1024x600 and 1280x800 in Chromium and WebKit.
Portrait and short landscape screenshots were reviewed. Short screens scroll
inside the dialog, with every payment control reachable and no horizontal
overflow. The existing tablet suite also checks paid-table bill out across its
16 viewport profiles.

Passing checks: 34 API/domain cases, 10 focused cashier/browser cases, 11 tablet
cases and 2 WebKit cases. These include shared discounts and excluded items,
multi-order settlement, already-paid orders, exact cent allocation, stale bills,
lost-response recovery after reload, keyboard Enter, printing without payment,
and preservation of preparation progress and stock. Printer calls are simulated.

## Table-page readability follow-up

The cashier page now has larger table labels and details, a pan/zoom map with
Fit map, and an Unpaid orders dialog that leaves the main map area available.
The saved arrangement is unchanged. The busy-table check verifies readable
label size, Fit map access to every table, zoom controls, the final item in a
24-order list and resuming payment across 15 tablet sizes. It passed in Chromium
and WebKit. The 16-profile all-screen check and the 10-case focused cashier,
bill-out and tablet-input group also passed. Screenshots were reviewed in
portrait and landscape. Build, TypeScript and whitespace checks passed.

## Physical device limits

Browser emulation does not operate a real Android/iPad keyboard, native print
dialog, installed-app UI, fingerprint hardware or physical receipt printer.
The keyboard tests verify focus dismissal and preserve values; overlay tests
simulate the visual viewport. A physical tablet check is still required to
confirm its particular keyboard and printer behavior. Automated checks cover
the listed sizes, rather than every possible tablet, browser or display setting.
