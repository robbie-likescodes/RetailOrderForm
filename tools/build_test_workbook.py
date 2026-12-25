"""Build the private Lake Otis import template. Requires Python 3 and openpyxl."""
import json
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
TITLE = "Retail Order Form - TEST"
OUTPUT = ROOT.parent / f"{TITLE}.xlsx"
MARKER = "RETAIL_ORDER_TEST_V1"

# Keep the Orders header identical to buildOrderHeaders_(100) in apps-script/Sheets.gs.
ORDER_HEADER = "order_id timestamp store placed_by phone email notes items_json items_summary status email_sent_at".split()
for n in range(1, 101):
    ORDER_HEADER.extend([f"Product {n}", f"Qty {n}", f"Product {n} Status"])

HEADERS = {
    "Categories": "category display_name sort active".split(),
    "Products": "item_no sku item_name category unit pack_size qb_list sort active".split(),
    "Orders": ORDER_HEADER,
    "OrderItems": "order_id item_no sku item_name category unit pack_size qty qb_list".split(),
    "OrderErrors": "timestamp request_id stage message stack payload_json".split(),
    "Contacts": ["email", "active"],
    "OrderChanges": (
        "timestamp order_id revision actor item_no sku item_name original_qty previous_qty "
        "current_qty picked_qty reason after_departure acknowledged_at"
    ).split(),
    "Deliveries": (
        "timestamp order_id revision item_no sku item_name original_qty current_qty picked_at "
        "picked_qty pick_reason stock_short_qty departed_at late_qty delivered_at delivered_qty "
        "delivery_reason delivery_gap_qty final_short_qty"
    ).split(),
}
WIDTHS = {
    "Categories": [36, 36, 12, 12],
    "Products": [15, 16, 47, 35, 15, 16, 19, 11, 12],
    "Orders": [25, 30, 20, 21, 17, 27, 32, 37, 44, 19, 27] + [36, 14, 27] * 100,
    "OrderItems": [25, 15, 16, 47, 35, 15, 16, 12, 24],
    "OrderErrors": [30, 28, 24, 48, 40, 37],
    "Contacts": [38, 14],
}
PINE, DARK, WHITE, INK = "17614F", "103D34", "FFFFFF", "233D36"
PALE, MINT, AMBER, CREAM = "F4F7F5", "E1F1EA", "885019", "FFF1D9"


def style(cell, background, text=INK, size=11, bold=False, center=False, wrap=False):
    cell.fill = PatternFill("solid", fgColor=background)
    cell.font = Font(name="Arial", size=size, bold=bold, color=text)
    cell.alignment = Alignment(horizontal="center" if center else "left", vertical="center",
                               wrap_text=wrap, indent=0 if center else 1)


def setup_sheet(sheet, counts):
    sheet.title = "Test Setup"
    sheet.sheet_view.showGridLines = False
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = sheet.page_setup.fitToHeight = 1
    sheet.sheet_properties.tabColor = DARK
    for col in "ABCDEFGH":
        sheet.column_dimensions[col].width = 17

    def panel(row, start, end, value, bg, fg, height, size=11, bold=False, center=False):
        sheet.merge_cells(start_row=row, start_column=start, end_row=row, end_column=end)
        cell = sheet.cell(row, start, value)
        sheet.row_dimensions[row].height = height
        style(cell, bg, fg, size, bold, center, wrap=True)

    panel(1, 1, 4, MARKER, DARK, MINT, 24, 10, True)
    panel(1, 5, 8, "LAKE OTIS    /    PRIVATE TEST", DARK, WHITE, 24, 10, True, True)
    panel(2, 1, 8, TITLE, DARK, WHITE, 46, 23, True)
    panel(3, 1, 8, "Use fictional orders only. Keep sharing restricted. Email and accounting are disabled.",
          CREAM, AMBER, 34, 12, True)
    metrics = [("PRODUCTS", counts[0]), ("CATEGORIES", counts[1]),
               ("ORDER COLUMNS", len(ORDER_HEADER)), ("TIME ZONE", "America/Anchorage")]
    for i, (caption, value) in enumerate(metrics):
        first = i * 2 + 1
        bg = MINT if i % 2 == 0 else PALE
        panel(5, first, first + 1, caption, bg, PINE, 24, 10, True, True)
        panel(6, first, first + 1, value, bg, DARK, 34, 14, True, True)

    panel(8, 1, 8, "Set up the test spreadsheet", PINE, WHITE, 30, 13, True)
    steps = [
        ("01   Convert", "Upload the .xlsx file to a private folder in Google Drive. Open it with Google Sheets and select File > Save as Google Sheets."),
        ("02   Check the name", f"Use the new Google spreadsheet. Keep the exact name {TITLE} and leave the marker in A1 unchanged."),
        ("03   Open the editor", "In the new spreadsheet, choose Extensions > Apps Script. Use the supplied test script files in this new project only."),
        ("04   Run setup", "Save the project and run setupLakeOtisTest. Check that the execution log shows the three counts above. Setup sets the time zone to America/Anchorage."),
        ("05   Keep it private", "Keep General access set to Restricted. Leave Contacts empty and keep all production sheets and accounts separate."),
    ]
    for row, (caption, detail) in enumerate(steps, start=9):
        bg = PALE if row % 2 else WHITE
        panel(row, 1, 2, caption, bg, DARK, 43, 11, True)
        panel(row, 3, 8, detail, bg, INK, 43)

    panel(15, 1, 8, "What the tabs contain", PINE, WHITE, 30, 13, True)
    guidance = [
        ("Catalog", "Categories and Products contain the test catalog. Each test SKU starts with TEST- and uses the item number. QuickBooks mappings are blank."),
        ("Order records", "Orders, OrderItems and OrderErrors start empty. Keep row 1 and the column order intact. The script checks the Orders headers."),
        ("Phase 2", "OrderChanges and Deliveries are reserved for future revisions, pick counts, actual deliveries and shortage reasons."),
    ]
    for row, (caption, detail) in enumerate(guidance, start=16):
        panel(row, 1, 2, caption, MINT, PINE, 41, 11, True)
        panel(row, 3, 8, detail, PALE if row % 2 == 0 else WHITE, INK, 41)
    for row in (4, 7, 14):
        sheet.row_dimensions[row].height = 9


def build():
    catalog = json.loads((ROOT / "pilot" / "catalog.json").read_text(encoding="utf-8"))
    categories = catalog["categories"]
    products = catalog["products"]
    if (len(products), len(categories)) != (427, 30):
        raise ValueError("The catalog changed. Confirm the new counts before creating a workbook.")
    if len({p["id"] for p in products}) != len(products) or {p["category"] for p in products} != set(categories):
        raise ValueError("Duplicate item numbers or unmatched product categories.")
    data = {
        "Categories": [(name, name, i, True) for i, name in enumerate(categories, 1)],
        "Products": [(p["id"], f"TEST-{p['id']}", p["name"], p["category"], p["unit"],
                      p["pack"] or None, None, i, p["active"]) for i, p in enumerate(products, 1)],
    }
    book = Workbook()
    book.properties.title = TITLE
    setup_sheet(book.active, (len(products), len(categories)))
    for name, headers in HEADERS.items():
        sheet = book.create_sheet(name)
        sheet.freeze_panes = "C2" if name == "Products" else "B2" if name == "Orders" else "A2"
        color = PINE if name in data else AMBER if name in ("OrderChanges", "Deliveries") else DARK
        sheet.sheet_properties.tabColor = color
        sheet.row_dimensions[1].height = 28
        for col, header in enumerate(headers, 1):
            width = WIDTHS[name][col - 1] if name in WIDTHS else max(23, len(header) + 6)
            sheet.column_dimensions[get_column_letter(col)].width = width
            style(sheet.cell(1, col, header), color, WHITE, 10, True)
        if name in data:
            for row, values in enumerate(data[name], 2):
                sheet.row_dimensions[row].height = 22
                for col, value in enumerate(values, 1):
                    cell = sheet.cell(row, col, value)
                    if isinstance(value, str):
                        cell.data_type = "s"
                    style(cell, PALE if row % 2 == 0 else WHITE, center=headers[col - 1] in ("sort", "active"))
            sheet.auto_filter.ref = sheet.dimensions
    book.save(OUTPUT)

    check = load_workbook(OUTPUT, read_only=True)
    try:
        assert check.sheetnames == ["Test Setup", *HEADERS]
        assert check["Test Setup"]["A1"].value == MARKER
        for name, headers in HEADERS.items():
            rows = check[name].values
            assert next(rows) == tuple(headers), name
            assert list(rows) == data.get(name, []), name
        assert all(c.data_type != "f" for s in check for row in s for c in row)
    finally:
        check.close()
    print(f"Validated {OUTPUT} with 9 tabs, 427 products, 30 categories and 311 order columns.")


if __name__ == "__main__":
    build()
