# Prototype integration notes

Latest follow-up (October 31, 2026): integrated the missing compatible changes
through Ambiente commit `381c433e612a17ec9af03a37ff65694a15073156`,
including the three-step send/pay flow, default station printing with backlog
protection, split paper tickets and header menu visibility. See
[AMBIENTE-AUDIT.md](AMBIENTE-AUDIT.md) for scope and validation.

Reference: TooManyWordss/Ambiente-Proto, commit
`b423f91b1c5982b6092733a5eccc36b00dc5ecf6`.

Follow-up: the three newer commits through
`4715b8554fd62e32c99028b00052cbb482fdb862` were audited on October 30, 2026.
See [AMBIENTE-AUDIT.md](AMBIENTE-AUDIT.md) for the feature comparison,
reproduced upstream issues, kitchen fixes and test results. RaiRock now requires
an explicit **Done** tap to close a kitchen ticket, even when every item is ready.

The subsequent Barista update replaces its POS screen with a drinks preparation
queue. Food/drink routing is captured per sold line, station Done actions are
independent, and all print methods split preparation tickets by station. See the
Kitchen and Barista preparation section in README.md. Historical Barista receipts
remain available to the owner.

The source comparison used a separate checkout, leaving this repository's
original remotes, RaiRock application, environment files and live database intact.
No live printer jobs, production sales, deployment or pushes were performed.

| Prototype feature | RaiRock integration |
| --- | --- |
| Grouped menu variants, order counts, item information | `client/src/pos/MenuGroupCard.tsx`, `menuGroups.ts`; retains portion pricing and draft workflow |
| Floor map appearance and drag alignment | `client/src/tables/FloorMap.tsx`; retains existing table records, positions, kitchen labels and drafts |
| Item cooking states and pickup alerts | `client/src/kitchen/`, `client/src/pos/ReadyAlerts.tsx`, `prototype-features.js` |
| Menu-to-inventory recipes | `client/src/inventory/RecipeEditor.tsx`, `prototype-features.js`; deductions captured per sale with transactional stock logs |
| Live owner panel and connected screens | `client/src/admin/LivePanel.tsx`, screen-aware Socket.IO connections in `server.js` |
| Table heatmap | `client/src/admin/TableHeatmap.tsx`; groups RaiRock paid receipts by seating in Manila time |
| Owner receipt edits and voids | `ReceiptEditor.tsx`, `VoidDialog.tsx`; edits retain separate weighted portions and original prices |
| Owner menu and password editing | `MenuEditor.tsx`, `OwnerPassword.tsx`; additive settings and version checks |
| Panel picker and owner terminal | `client/src/terminal/`; mirrors excluded from device counts and automatic kitchen printing |
| ESC/POS Bluetooth, USB, RawBT, logo and diagnostics | `client/src/printing/`; Windows/cloud helper retained in `receipt-printing.js` and `cloud-printing.js` |
| Separate kitchen slips and kitchen tablet printer | `KitchenPrinting.tsx`, `ReceiptPrinting.tsx`, `kitchenSlipBytes()` |
| Incomplete server update notice | `/api/version`, `RestartNeeded`; uses RaiRock restart instructions |

Database additions are `menu_recipes`, `order_recipe_usage`, `order_recipe_menus`,
and per-line kitchen timestamps. All existing menu IDs, prices, receipts, settings,
staff, passkeys, inventory and table records remain in `rairock.db`. No Ambiente
database is opened. Existing completed tickets gain their recorded kitchen times;
past sales do not trigger retrospective stock deductions.

Recipe amounts use the stock item's recorded unit per item sold. Configure the
restaurant's recipes explicitly; menu descriptions are not used to infer recipes.
Sales can take stock below zero so the recorded sale is retained and staff can
correct the stock count. Recipe changes affect future new sales; existing tracked
sales retain their original ingredient amounts for subsequent edits and voids.

Pickup dismissal and printer choices are saved per browser/device. Print success
means data was accepted/transferred, not proof of paper output. Failed or uncertain
kitchen jobs are retained for manual attention across a reload. Browser printing
places the kitchen slip on a separate page; Windows printing feeds paper between
the receipt and the kitchen copy.

Validation commands:

```powershell
npm test
npm run typecheck
npm run test:browser
npm run test:tablet
```

Tests use temporary databases. The prototype browser tests cover grouped cards,
recipe setup, stock deductions, item cooking, collection alerts, live panels,
heatmaps, weighted receipt edits, the owner terminal, simulated USB receipts,
automatic kitchen printing, cancellation slips and reload deduplication. ESC/POS
tests also simulate BLE channel discovery, packet-size fallback, reconnects and
partial-transfer failures. Set `RAIROCK_SCREENSHOT_DIR` to retain browser review
images. Physical printer compatibility and paper output require a hardware test.
