// Archived mail integration. Excluded from the test project.
function getOrderNotificationEmails_() {
  let rows = [];
  let readError = "";
  try {
    rows = getSheetRows_(CONFIG.sheets.contacts);
  } catch (err) {
    Logger.log("Contacts sheet unavailable: %s", err);
    readError = err && err.message ? err.message : String(err);
    rows = [];
  }

  const emails = [];
  rows
    .filter(row => isRowActive_(row))
    .forEach((row) => {
      const email = String(getFirstValue_(row, [
        "email",
        "notification_email",
        "order_email",
        "contact_email",
      ]) || "").trim();
      if (email) emails.push(email);
    });

  const deduped = [];
  const seen = new Set();
  emails.forEach((email) => {
    const normalized = String(email || "").trim().toLowerCase();
    if (!normalized || !normalized.includes("@")) return;
    if (seen.has(normalized)) return;
    seen.add(normalized);
    deduped.push(email);
  });

  if (readError) {
    return { emails: [], error: "Contacts sheet unavailable. Check the Contacts tab and permissions." };
  }
  if (!deduped.length) {
    return { emails: [], error: "No notification emails found in Contacts sheet." };
  }
  return { emails: deduped, error: "" };
}

function collectOrderItemsFromRow_(row) {
  const fromJson = parseItemsJson_(row.items_json || row.items || "");
  if (fromJson.length) {
    return fromJson.map(item => ({
      item_no: String(item.item_no || item.item || "").trim(),
      sku: String(item.sku || "").trim(),
      name: String(item.name || item.description || item.sku || "Item").trim(),
      category: String(item.category || "").trim(),
      unit: String(item.unit || "").trim(),
      pack_size: String(item.pack_size || item.pack || "").trim(),
      qty: item.qty || "",
    }));
  }
  return extractOrderItems_(row).map(item => ({
    name: String(item.name || "Item").trim(),
    qty: item.qty || "",
    status: String(item.status || "").trim(),
    product_index: item.product_index || "",
  }));
}

function ensureOrdersEmailSentColumn_(sheet, expectedHeaders) {
  if (!sheet) return;
  const expectedIndex = expectedHeaders.map(normalizeHeader_).indexOf("email_sent_at") + 1;
  if (!expectedIndex) return;
  const existingIndex = getHeaderIndex_(sheet, "email_sent_at");
  if (existingIndex) return;
  sheet.insertColumnBefore(expectedIndex);
  sheet.getRange(1, expectedIndex).setValue(expectedHeaders[expectedIndex - 1]);
}

function formatOrderItemsForEmail_(items) {
  if (!items || !items.length) return ["(No items provided)"];
  return items.map(item => {
    const name = item.name || item.sku || "Item";
    const qty = item.qty || "";
    const unit = item.unit || item.unit_size || "";
    const pack = item.pack_size || item.pack || "";
    const status = item.status || "";
    const parts = [];
    if (qty !== "") parts.push(`Qty: ${qty}`);
    if (unit) parts.push(`Unit: ${unit}`);
    if (pack) parts.push(`Size: ${pack}`);
    if (status) parts.push(`Status: ${status}`);
    const details = parts.length ? ` (${parts.join(" | ")})` : "";
    return `- ${name}${details}`;
  });
}

function sendOfficeEmail_(payload, orderId, itemsSummary, options) {
  const contactInfo = getOrderNotificationEmails_();
  if (contactInfo.error) {
    Logger.log("orderEmail contacts error order_id=%s message=%s", orderId, contactInfo.error);
    return contactInfo.error;
  }
  const recipients = contactInfo.emails || [];
  if (!recipients.length) {
    Logger.log("orderEmail recipients empty order_id=%s", orderId);
    return "No notification emails found in Contacts sheet.";
  }

  const sheet = options && options.sheet ? options.sheet : null;
  const rowIndex = options && options.rowIndex ? options.rowIndex : 0;
  const emailSentColumn = sheet ? getHeaderIndex_(sheet, "email_sent_at") : 0;
  if (sheet && rowIndex && emailSentColumn) {
    const existing = sheet.getRange(rowIndex, emailSentColumn).getValue();
    if (existing) {
      Logger.log("orderEmail already sent order_id=%s", orderId);
      return "";
    }
  }

  try {
    const subject = `New Retail Order ${orderId}`;
    const bodyLines = [
      `Order ID: ${orderId}`,
      `Store: ${payload.store || ""}`,
      `Requested date: ${payload.requested_date || ""}`,
      `Created timestamp: ${payload.timestamp || ""}`,
      `Placed by: ${payload.placed_by || ""}`,
      `Email: ${payload.email || ""}`,
      `Notes: ${payload.notes || ""}`,
      "Items:",
      ...formatOrderItemsForEmail_(payload.items || []),
      "",
      `Items summary: ${itemsSummary || ""}`,
    ];
    Logger.log("orderEmail sending order_id=%s recipients=%s", orderId, recipients.length);
    GmailApp.sendEmail(recipients.join(","), subject, bodyLines.join("\n"));
    if (sheet && rowIndex && emailSentColumn) {
      sheet.getRange(rowIndex, emailSentColumn).setValue(new Date().toISOString());
    }
    Logger.log("orderEmail sent order_id=%s", orderId);
    return "";
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    Logger.log("orderEmail failed order_id=%s error=%s", orderId, message);
    if (message.toLowerCase().includes("authorization") || message.toLowerCase().includes("not authorized")) {
      Logger.log("orderEmail authorization required. Run a manual testSendOrderEmail() to authorize GmailApp.");
    }
    return message;
  }
}

function testSendOrderEmail() {
  try {
    const sheet = getSpreadsheet_().getSheetByName(CONFIG.sheets.orders);
    if (!sheet) {
      Logger.log("testSendOrderEmail: Orders sheet not found.");
      return;
    }
    const rows = getSheetRows_(CONFIG.sheets.orders);
    if (!rows.length) {
      Logger.log("testSendOrderEmail: Orders sheet is empty.");
      return;
    }
    const lastRow = rows[rows.length - 1];
    const orderId = String(lastRow.order_id || "").trim();
    if (!orderId) {
      Logger.log("testSendOrderEmail: Missing order_id in last row.");
      return;
    }
    const payload = {
      store: lastRow.store || "",
      placed_by: lastRow.placed_by || "",
      email: lastRow.email || "",
      notes: lastRow.notes || "",
      timestamp: lastRow.timestamp || "",
      requested_date: lastRow.requested_date || "",
      items: collectOrderItemsFromRow_(lastRow),
    };
    const itemsSummary = String(lastRow.items_summary || "");
    const emailSentColumn = getHeaderIndex_(sheet, "email_sent_at");
    const orderIdColumn = getHeaderIndex_(sheet, "order_id");
    let rowIndex = 0;
    if (orderIdColumn) {
      const values = sheet.getRange(2, orderIdColumn, sheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < values.length; i += 1) {
        if (String(values[i][0] || "").trim() === orderId) {
          rowIndex = i + 2;
          break;
        }
      }
    }
    if (rowIndex && emailSentColumn) {
      const existing = sheet.getRange(rowIndex, emailSentColumn).getValue();
      if (existing) {
        Logger.log("testSendOrderEmail: Email already sent for order_id=%s at %s", orderId, existing);
        return;
      }
    }
    const emailError = sendOfficeEmail_(payload, orderId, itemsSummary, { sheet, rowIndex });
    if (emailError) {
      Logger.log("testSendOrderEmail: Failed order_id=%s error=%s", orderId, emailError);
    } else {
      Logger.log("testSendOrderEmail: Success order_id=%s", orderId);
    }
  } catch (err) {
    Logger.log("testSendOrderEmail: Unexpected error %s", err);
  }
}
