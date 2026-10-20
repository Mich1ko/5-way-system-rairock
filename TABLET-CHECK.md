# Redmi Pad 2 compatibility check

Checked on October 20, 2026 using Chromium touch emulation with an Android tablet
user agent and device pixel ratio 2. The Redmi Pad 2 has an 11-inch, 2560 × 1600,
16:10 display ([Xiaomi specifications](https://www.mi.com/sg/product/redmi-pad-2/specs/)).
Browser layout uses CSS pixels; Android display size settings and browser bars
change the available space. The automated checks cover:

| Viewport in CSS pixels | Scenario |
| --- | --- |
| 1280 × 800 | Landscape |
| 800 × 1280 | Portrait |
| 1280 × 720 | Landscape with browser bars |
| 800 × 1160 | Portrait with browser bars |
| 1067 × 600 | Smaller effective landscape viewport |
| 667 × 1067 | Smaller effective portrait viewport |
| 1280 × 420 / 800 × 560 | Reduced viewport to check dialog access with a keyboard |

## Fixes

- Portrait POS uses a full-width menu above side-by-side order and payment areas.
- Headers wrap all actions, including the Barista label and receipt reprint.
- Receipt reprint no longer creates an extra grid row after checkout.
- Payment buttons, long item names, stock cards and report grids can shrink
  without widening the page. Wide tables scroll inside their own panel.
- Touch buttons and editable controls have larger targets.
- Calendar columns adapt to fit touch-sized days.
- Portion dialogs retain visible unit options and scroll in reduced viewports.
- Android Chrome is asked to resize content when the keyboard opens.
- Installed app manifests allow rotation instead of locking to landscape.
- The decorative background no longer causes horizontal page overflow at
  narrower display settings.

## Automated coverage

- Populated POS, Barista, kitchen, inventory and admin at all six main sizes:
  no horizontal page overflow or clipped POS header/payment controls.
- Nine-line receipt editing and portion, printer and new-menu dialogs.
- Rotation during portion entry; submit controls accessible in reduced height.
- PIN/password login for all five roles.
- Touch portion entry, exact cash, checkout, live kitchen Start/Done,
  receipt edits, voids, and 58/80mm receipt print layouts in both orientations.
- Inventory additions, received/used/count operations and low-stock display.
- Week/month/year/calendar reports, event creation, staff creation and setup
  code retrieval, and shared PIN dialog access.
- Service worker installation, actual offline page reload, sale queuing,
  another offline reload, and one sale recorded after reconnection.
- Existing data/API tests and browser checks, including independent weighed
  portions and offline sale retry behavior.

Run `npm run test:tablet` for the tablet suite. Set `RAIROCK_SCREENSHOT_DIR` to
save screen captures. Tests use temporary databases and do not create test
transactions in the store database.

## Physical device verification

These are browser-emulated checks, not tests on a physical Redmi Pad 2. Native
keyboard behavior, installed-app rotation, the actual receipt printer,
fingerprint/passkey hardware, audio volume and wake-lock behavior still need
an on-device check. The tests verify reduced-height dialog layouts and print
rendering; they do not operate Android's keyboard or native print dialog.
