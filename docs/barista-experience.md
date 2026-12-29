# Lake Otis barista experience

The pilot uses fictional orders. The standalone Google test has seven products.
The offline rehearsal uses the 431 active products available to Lake Otis
in the pilot catalog. It keeps orders in memory and resets when reloaded.

## What to check on each screen

| Panel | Behavior |
| --- | --- |
| Entry | A single approved role opens directly. Multi-role testers can switch roles in the header. The test label stays visible in the shared app. |
| Home | The primary action is a new order, an unsent draft or an edit to today’s open order. The last order includes its status and a direct link to details. Completed deliveries have no edit action. |
| Draft | Resume opens the draft in one tap. A draft with products opens to the selected items. Starting fresh requires confirmation. |
| Request again | A yellow panel offers items missing from this shop’s last completed delivery. If the newest order is still open or arrived in full, the panel stays hidden. Add fills the gap after counting any units already in the draft. Undo restores the previous count. |
| Details | A single approved identity is automatic. Multiple identities require selection. New orders show same day delivery and a 7 AM deadline. Expand notes only when needed. |
| Catalog | Search by name, number, size or common terms such as Sharpies, copy paper and dog bones. Exact matches appear first. Plain paper is ordered by the ream. Receipt paper and terminal rolls each have their own line. |
| Ask the office | In a new rehearsal order, search for a request such as gift cards, enter the quantity and tap Add note. Review or remove it before submitting. These notes require a regular order and have no effect on the pick list or reports. |
| Filter sheet | Category reveals relevant choices. Short lists use selectable buttons. Long lists use native menus. Preview the result count, then apply or cancel. Cancel restores the earlier filters and position. |
| In order | Search stays within the basket. An empty result offers to search all products. Each view remembers its search and scroll position. The badge counts distinct products. |
| Quantities | Tap minus or plus, or enter a total. The stepper stays mounted for repeated taps. Units and brands appear below product names. Selected rows use a soft tint. |
| Review | Adjust quantities in place. Edit items returns to the previous catalog or basket position. Large quantities trigger a second check. |
| Corrections | The current order opens first. Each line shows ordered, picked and delivered totals. Remove and Undo are explicit. Review starts with changed items. Crossing the original quantity leaves the controls in place and unchanged lines are excluded from submission. |
| Late corrections | Departure time is shown. Acknowledgment must be checked before saving. The submit action follows this control in normal document flow. |
| Receipt and status | The receipt includes the order ID, delivery progress, shortages, revision and driver acknowledgment where applicable. Refresh preserves expanded history. |
| Recovery | A missing confirmation offers to check the original request. A changed order must be reviewed again. A newer order cannot silently become the target of an edit opened from a receipt. |

## Interaction details

The product list uses a flexible name column and a consistent stepper.
Buttons, including the circular quantity targets, have at least 44 CSS pixels
of tap area in the tested catalog layouts. The toolbar and order action move
into normal document flow in short viewports. The segmented selector slides,
buttons compress on press, and the count and receipt check respond briefly.
Reduced-motion preferences suppress those effects.

## Verification

Open the private rehearsal with `#request-again` to start a new draft after
a fictional delivery. One lemon syrup and two silver markers were missing.
Ice arrived in full and should have no reminder. Only the last order for the
current shop is considered. Corrections retain the original delivery date
and never show the panel. A discontinued product or changed pack requires
an office check before ordering.

The full rehearsal supplies note suggestions separately from its products.
Review the suggestions when the approved list changes. The seven-product shared
test has no suggestions. Search works only within the supplied products,
selected filters and current view.

The Node and Python suites cover order processing, permissions, recovery,
search, quantities, draft handling, corrections, fulfillment and the compiled
shared client. Chrome layout checks used 320, 360, 390, 430 and 768 CSS-pixel
widths and a short 390 × 380 viewport. The offline flow included a new order,
a change from six to five through the original value, and receipt refresh.
A separate local simulation of the shared interface covered automatic staff
selection, draft recovery, order submission, role switching and the late
correction gate. It used a simulated Google bridge and fictional data.

For repeatable local browser checks with Chromium installed, run

```sh
python3 tests/pilot/barista_ux.py
python3 tests/pilot/dialog.py
```

Before rollout, test the delivery reminder, keyboard, scrolling and
reduced motion on iPhone Safari and Android Chrome. Verify the real Google
sign-in and a complete practice order in the isolated test deployment.

## Builds

Use `bundle(initial_role='barista')` in `tools/build_offline_preview.py` for a
standalone rehearsal. To create the separate shared test build, use
`tools/build_shared_pilot.py`. Both accept an optional private horizontal JPEG
wordmark. Keep generated files and private artwork outside the public tree.
Keep the 7 AM reminder on the form. The server accepts new orders before
3 PM Anchorage time. Starting at 3 PM, the shop's baristas can save quantities
and notes for the next morning. The editor autosaves changes and confirms a
save before leaving. A submission that reaches the server after closing also
becomes a draft. Drivers and managers see only submitted orders.

On the next local day, open Resume morning draft, check the items, identify
the opener and submit explicitly. The server clears the matching draft when
it accepts the order. A stale phone must reload the latest draft before
replacing or submitting it. Corrections keep the original date and remain
available after closing. Previously accepted receipts remain retrievable.
The offline demo keeps data only until reload. Use a shared test backend
for a handoff between phones. The driver sample uses a fixed morning time.
