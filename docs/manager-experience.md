# Shop comparisons

The manager role is read-only. Open the offline rehearsal with `#manager` at the end of its address for the five-shop example. All orders in that example are fictional. The example covers the current calendar year and two previous years. Its order IDs and CSV filenames identify them as samples.

**My test orders** shows the Lake Otis practice orders created in this tab. The sample history stays separate from those orders, the driver queue and the shared Google test project. The Google test still limits managers to the participating shop. A live comparison will require an authorized multi-shop feed with reliable coverage.

## Try a comparison

1. Start with **Syrups**. Use the shops button to select any combination of the five shops. Pick a week, month, year, custom range or all dates. The arrows move one period and the date opens a chooser.
2. Choose **Biggest gap** to sort by the largest difference between reporting shop totals. Tap a product name in the table or search for **vanilla syrup** and choose **SHOTT Vanilla**. Check the brand, package and product number. The sugar-free and French vanilla entries are separate products.
3. Compare totals, quantity per order and a seven-day rate. For an individual product, **Share** compares its percentage of that category and order unit. A change from 20% to 25% is five percentage points. Tap a shop for its earlier quantity, totals over time and orders. Tap a product count to open its history.
4. The quantity menu switches between ordered, picked and delivered counts. In categories with multiple order units it also selects the unit. A syrup bottle counts once regardless of size. The shop detail shows size counts. Pumps have their own group even when their catalog unit describes the compatible bottle. Different coffee bag sizes stay separate.
5. **Discrepancies** and **Par review** follow the same dates, shops, product and unit. Only recorded out-of-stock shortages count toward par review. The line totals CSV contains one current record per matching line. The change log CSV contains events and is for tracing edits.

## Reading the figures

Dates come from the requested Anchorage calendar day, with Monday as the first day of the week. Current periods end today and compare with the same elapsed part of the previous calendar period, capped at its last day. Years match by calendar date. Complete periods compare with complete periods. Custom ranges use the immediately preceding range of equal length. All dates has no previous comparison.

Each line counts once at its most recent corrected quantity. A shop with orders but no matching product has a zero. A shop without any orders has no comparable value. An unfinished pick or delivery stays pending. The summary shows a subtotal when some shops have no complete count. Per-order averages use all submitted orders at reporting shops, including those without the item. A weekly rate divides total quantity by the number of calendar days and multiplies by seven.

With two shops the report gives the direct difference. With at least three reporting shops a high or low flag requires a gap of at least 40% from the median and at least three units in the period. For rates this uses the shop's denominator. If the median is zero the three-unit minimum applies. Flags invite review. Sales, traffic and stock on hand are outside this calculation.
