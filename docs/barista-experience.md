# Barista experience refinement

December 28, 2026 • Lake Otis isolated pilot

The design goal is fast, dependable, single-thumb ordering on small phones.
The visual direction retains the Caffé D’Arte warm paper and evergreen palette;
the UI uses restrained borders, compact cards, native input controls and
quiet status feedback. The driver, manager and order-processing backend are
unchanged.

| Barista panel | Interaction and visual improvement |
| --- | --- |
| Sign-in and role entry | Compact brand header; wrapping account label; comfortable role targets; no extra role selection for a single authorized role. |
| Home | Two clear action cards, current date, last order status, direct status link. Same-day warning is shown only for an open order. |
| New order metadata | Native date control, optional notes collapsed until needed; one approved identity shown automatically without a redundant staff picker. Multiple authorized staff still require selection. |
| Product catalog | Persistent search and two-state All products / In order selector; selection count on basket; native category picker and optional progressive facets. Products retain names and order units; item IDs remain searchable. |
| Quantity control | Large unified minus / editable total / plus control, numeric keyboard, selected-row tint, no redundant quick-total dropdown. Normal taps keep the existing DOM control mounted so focus and the tap position are not destroyed. |
| Basket | Dedicated selected-products view, empty-state action, item count (distinct product lines, not an ambiguous sum of cases, bottles and bags). |
| Categories, facets, no results, pagination | Clear category and search controls; native selects for long facet lists, wrap-safe chip filters for short options; clear-filter action; page controls with scroll position reset to the results. |
| Resume or discard | Unsubmitted item count and requested day; resume retains exact quantities; destructive discard uses a focused confirmation dialog. |
| Review new order | One review screen with order details, selected products and editable quantities; return to editing restores previous scroll and search state. |
| Corrections | Start in current order; distinguish ordered, picked and delivered amounts; show revision, delivery stage and acknowledgment; explicit Remove and Undo; preview only changed quantities, not every untouched item. |
| After departure | Visible amber warning and full-width acknowledgment control; final action follows the warning in document order, not on top of it. |
| Order saved or status | Clear confirmed-success state, delivery-stage pill, actual order ID, refresh and change-history disclosure. Closed delivery has no correction button. |
| Uncertain submission | Reassuring check-confirmation screen; retry uses the identical request ID and payload, not a second order. |
| Loading, validation, errors | Visible busy labels, field focus for invalid metadata, inline quantity errors, empty states and non-overlapping toast placement. |

## Small-screen and motion design

- Primary controls are 48 CSS px or larger; chips, disclosure controls, and
  role switching are at least 44 CSS px. Quantity minus and plus have a
  48-px-wide tap target. Numeric inputs use a numeric keyboard.
- One-column form on narrow phones; product names and long details wrap.
  Native select controls reserve space for their chevron instead of
  placing text beneath it. Product groups use compact two-column layout
  only at wider widths. All critical row information is allowed to wrap.
- Sticky search/basket and order-action controls help long lists. The late
  acknowledgment remains in ordinary flow. Short landscape viewports use
  ordinary scrolling to avoid crowding the keyboard. Scroll margins
  account for the toolbar and action area.
- Small press compression, a short panel fade/translation, a restrained
  success check and selected-item count response. Reduced-motion mode
  suppresses transitions and animations. No continuous decorative motion.

## Verification

69 Node tests and 17 Python tests passed, including seven new UI state and
interaction simulations. These cover new order/empty correction, single
identity, staff choice, repeated taps, validation, basket, draft recovery,
changed-lines review, removal/undo, late consent, retry and closed status.

Run the real browser acceptance check once Chromium is available:
```sh
python3 tests/pilot/barista_ux.py
```
It exercises the complete barista experience with fictional orders at 320,
360, 390, 430 and 768 CSS-pixel widths. Then run the existing browser,
mixed-order and dialog rehearsals. On actual iPhone Safari and Android
Chrome, additionally verify the date picker, keyboard, scroll position,
sticky controls and native dropdown behavior. Check slow-network behavior
and reduced motion. The current workspace could not launch Chromium; do
not claim the visual or real-device tests have passed.

The offline preview is built with `bundle(initial_role='barista')` from
`tools/build_offline_preview.py`. It opens directly on the Barista home
and keeps all practice orders in memory, resetting on reload.
The standalone hosted bundle is built with `tools/build_shared_pilot.py`.
Only `Pilot.html` changed in the prepared standalone Apps Script project;
the server, account allowlist, manifest/access settings, and original
workbook remain unchanged. The public branch contains no live URL, private
allowlist or orders.
