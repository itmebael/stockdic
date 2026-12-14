"use strict";

(() => {
  const dialog = $("stockImport");
  const file = $("stockFile");
  const mode = $("stockImportMode");
  const confirm = $("confirmStockImport");
  const cancel = $("cancelStockImport");
  const headers = ["Item code", "Item", "Category", "Unit", "Quantity", "Unit price"];
  const clean = value => String(value ?? "").trim();
  const key = value => clean(value).toLowerCase();
  let version = 0;
  let plan = [];
  let additiveRows = null;
  let clinic;
  let saving = false;

  function message(text, error = false) {
    $("stockImportStatus").textContent = text;
    $("stockImportStatus").dataset.error = String(error);
  }

  function reset() {
    version++;
    plan = [];
    additiveRows = null;
    confirm.disabled = true;
    $("stockImportPreview").hidden = true;
    $("stockImportRows").replaceChildren();
    message("");
  }

  $("openStockImport").addEventListener("click", () => {
    reset();
    clinic = state.clinic;
    mode.value = "add";
    file.value = "";
    $("stockImportTitle").textContent = "Import Stock · " + clinicConfig().name;
    dialog.showModal();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", reset);

  $("stockTemplate").addEventListener("click", () => {
    if (!window.XLSX) return message("Excel support is unavailable. Reload the dashboard.", true);
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([headers]);
    sheet["!cols"] = [20, 40, 25, 15, 15, 15].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, "Inventory");
    XLSX.writeFile(book, "stock-import-template.xlsx");
  });

  function findHeaders(sheet, range) {
    const aliases = new Map([["item id", "item code"], ["description", "item"],
      ["qty", "quantity"], ["ending balance qty", "quantity"], ["ending balance quantity", "quantity"]]);
    const labelAt = (r, c) => key(sheet[XLSX.utils.encode_cell({ r, c })]?.v)
      .replace(/\s+/g, " ").replace(/\.$/, "");
    const fields = headers.map(key);
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 49); r++) {
      const columns = new Map();
      let ending = -1;
      const duplicates = new Set();
      for (let c = range.s.c; c <= range.e.c; c++) {
        const label = labelAt(r, c);
        if (label === "ending balance" || label === "end bal") ending = c;
        const field = aliases.get(label) || label;
        if (!fields.includes(field)) continue;
        if (columns.has(field)) duplicates.add(field);
        columns.set(field, c);
      }
      if (!columns.has("item code")) continue;
      let groupRow = r;
      if (ending === -1 && !columns.has("quantity")) {
        for (let c = range.s.c; c <= range.e.c; c++) {
          if (labelAt(r + 1, c) === "ending balance") {
            groupRow = r + 1;
            ending = c;
            break;
          }
        }
      }
      if (ending !== -1) {
        const group = sheet["!merges"]?.find(m => m.s.r === groupRow && m.s.c === ending);
        const end = group?.e.c ?? range.e.c;
        let qty;
        for (let c = ending; c <= end; c++) {
          if (c > ending && labelAt(groupRow, c)) break;
          const sub = labelAt(groupRow + 1, c);
          if (sub === "qty" || sub === "quantity") {
            if (qty !== undefined) throw new Error("Multiple Ending Balance quantities found.");
            qty = c;
          }
          if (sub === "unit price" && !columns.has("unit price")) columns.set("unit price", c);
        }
        if (qty === undefined) throw new Error("Include Qty under Ending Balance.");
        columns.set("quantity", qty);
      }
      if (duplicates.size) throw new Error("Duplicate column: " + [...duplicates][0]);
      if (columns.has("quantity")) return { columns, start: groupRow + (ending === -1 ? 1 : 2), monthly: groupRow !== r };
    }
    throw new Error("Include Item code and Quantity, or Item ID and Ending Balance with Qty below it.");
  }

  function readRows(book, append = false) {
    const named = name => book.Sheets[Object.keys(book.Sheets).find(s => key(s) === name)];
    const summary = named("summary");
    if (key(summary?.A1?.v) === "clinic" && key(summary.A2?.v) !== key(clinicConfig().name)) {
      throw new Error("This export belongs to another clinic. Choose the correct clinic or file.");
    }
    const sheet = named("inventory") || named("report") || book.Sheets[book.SheetNames[0]];
    if (!sheet?.["!ref"]) throw new Error("The inventory sheet is empty.");
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    if (range.e.c > 99) throw new Error("Use up to 100 columns per sheet.");
    const { columns, start, monthly } = findHeaders(sheet, range);
    if (range.e.r - start >= 10000) throw new Error("Use up to 10,000 items per sheet.");
    const rows = [];
    for (let r = start; r <= range.e.r; r++) {
      const values = headers.map(label => {
        const c = columns.get(key(label));
        if (c === undefined) return "";
        const cell = sheet[XLSX.utils.encode_cell({ r, c })];
        const savedNumber = (label === "Quantity" || label === "Unit price") && Number.isFinite(cell?.v);
        if ((cell?.f && !savedNumber) || cell?.t === "e" || cell?.t === "d") {
          throw new Error(`Row ${r + 1}: paste plain values in ${label}.`);
        }
        return clean(label === "Item code" ? cell?.w ?? cell?.v : cell?.v);
      });
      if (values.some(Boolean)) rows.push({ row: r + 1, values });
    }
    if (!rows.length) throw new Error("No stock rows found.");
    return monthly && !append ? combineReportLots(rows) : rows;
  }

  function combineReportLots(rows) {
    const groups = new Map();
    for (const line of rows) {
      const id = key(line.values[0]);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(line);
    }
    return [...groups.values()].map(group => {
      const first = group[0];
      if (group.length === 1) return first;
      let quantity = 0, amount = 0;
      for (const {row, values} of group) {
        if ([1,2,3].some(i => key(values[i]) !== key(first.values[i]))) {
          throw new Error(`Rows ${first.row} and ${row}: conflicting details for Item ID ${values[0]}.`);
        }
        if (![values[4], values[5]].every(v => /^\d+(?:\.\d+)?$/.test(v) && Number(v) <= Number.MAX_SAFE_INTEGER)) {
          throw new Error(`Row ${row}: check quantity and price before combining repeated Item IDs.`);
        }
        quantity += Number(values[4]);
        amount += Number(values[4]) * Number(values[5]);
      }
      const price = quantity ? Number((amount / quantity).toFixed(10)) : Number(first.values[5]);
      return { row: group.map(line => line.row).join(", "),
        values: [...first.values.slice(0,4), String(quantity), String(price)] };
    });
  }

  function buildPlan(rows, stock, append = false) {
    const byCode = new Map();
    for (const record of stock) {
      const code = key(record.item_id);
      byCode.set(code, byCode.has(code) ? null : record);
    }
    const seen = new Set();
    return rows.map(({ row, values }) => {
      const [code, name, category, unit, qty, price] = values;
      const id = key(code);
      const reject = reason => { throw new Error(`Row ${row}: ${reason}`); };
      if (!id) reject("Item code is required.");
      if (!append && seen.has(id)) reject("Repeated code " + code + ". Choose Create separate items to keep every row.");
      seen.add(id);
      const record = append ? undefined : byCode.get(id);
      if (record === null) reject("Multiple items match " + code + ". Edit the intended item individually or choose Create separate items.");
      const old = record && normalizeStock(record);
      if (!old && !(name && category && unit)) reject("New items need Item, Category and Unit.");
      if (old && ((name && key(name) !== key(old.name)) || (unit && key(unit) !== key(old.unit)))) {
        reject("Item or unit differs from the inventory entry for " + code);
      }
      const number = value => /^\d+(?:\.\d+)?$/.test(value) && Number(value) <= Number.MAX_SAFE_INTEGER;
      if (!number(qty)) reject("Quantity must be a non-negative number.");
      if (!old && price && !number(price)) reject("Unit price must be a non-negative number.");
      const quantity = Number(qty);
      const unitPrice = old ? old.price : Number(price);
      return { row, code, name: old?.name ?? name, category: old?.category ?? category,
        unit: old?.unit ?? unit, quantity, unitPrice, record, current: old?.balance,
        action: !old ? "Create" : old.balance === quantity ? "Unchanged" : "Replace" };
    });
  }

  function additivePlan(rows, stock) {
    const byCode = new Map();
    const existing = new Map();
    const records = new Map(stock.map(row => [row.id, row]));
    for (const group of groupInventory(stock.map(normalizeStock))) {
      const code = key(group.code);
      byCode.set(code, byCode.has(code) ? null : group);
      existing.set(inventoryKey(group), group);
    }
    const grouped = new Map();
    for (const {row, values} of rows) {
      const [code, name, category, unit, qty, price] = values;
      const match = byCode.get(key(code));
      const item = {code, name: name || match?.name, category: category || match?.category, unit: unit || match?.unit};
      if (!(name && category && unit) && (!match || inventoryKey(item) !== inventoryKey(match))) {
        throw new Error(`Row ${row}: include Item, Category and Unit to identify this stock.`);
      }
      const id = inventoryKey(item);
      const [line] = buildPlan([{row, values: [code,item.name,item.category,item.unit,qty,price]}], [], true);
      if (!grouped.has(id)) grouped.set(id, {...line, rows: [], quantity: 0, amount: 0});
      const group = grouped.get(id);
      group.rows.push(row);
      group.quantity += line.quantity;
      group.amount += line.quantity * line.unitPrice;
    }
    return [...grouped].map(([id, line]) => {
      line.row = line.rows.join(", ");
      const group = existing.get(id);
      const added = line.quantity;
      line.total = (group?.balance ?? 0) + added;
      if (line.total > Number.MAX_SAFE_INTEGER) throw new Error(`Quantity too large for ${line.code}.`);
      if (group) {
        // Only increase the first record. Other lots keep their balances and QR codes.
        line.record = records.get(group.id);
        line.current = group.balance;
        line.quantity = group.members[0].balance + added;
        line.unitPrice = group.price;
        line.action = added ? `Add ${added}` : "Unchanged";
      } else if (added) {
        line.unitPrice = Number((line.amount / added).toFixed(10));
      }
      return line;
    });
  }

  const getStock = () => fetchClinicRows(clinicConfig().table,
    "id,item_id,description,category,unit,ending_quantity,unit_price", "id");

  mode.addEventListener("change", previewImport);
  file.addEventListener("change", previewImport);
  async function previewImport() {
    reset();
    const token = version;
    const input = file.files[0];
    if (!input) return;
    try {
      if (!window.XLSX) throw new Error("Excel support is unavailable. Reload the dashboard.");
      if (!/\.xlsx?$/i.test(input.name)) throw new Error("Choose an .xlsx or .xls file.");
      message("Checking stock against the current inventory…");
      const append = mode.value === "append";
      const add = mode.value === "add";
      const rows = readRows(XLSX.read(await input.arrayBuffer(), { type: "array", cellDates: true }), append || add);
      const stock = append ? [] : await getStock();
      if (token !== version || clinic !== state.clinic) return;
      const preview = add ? additivePlan(rows, stock) : buildPlan(rows, stock, append);
      additiveRows = add ? rows : null;
      plan = preview.filter(line => line.action !== "Unchanged");
      const created = plan.filter(line => !line.record).length;
      message(`${created} new · ${plan.length - created} balances to ${add ? "increase" : "replace"} · ${preview.length - plan.length} unchanged`);
      $("stockImportRows").innerHTML = preview.map(line => "<tr>" +
        [line.row, line.code, line.name, line.category, line.unit, line.current ?? "—",
          line.total ?? line.quantity, line.unitPrice, line.action].map(value => "<td>" + escapeHTML(value) + "</td>").join("") +
        "</tr>").join("");
      $("stockImportPreview").hidden = false;
      confirm.disabled = !plan.length;
    } catch (error) {
      if (token === version) message(error.message, true);
    }
  }

  function newRecord(line) {
    const amount = line.quantity * line.unitPrice;
    return {
      item_id: line.code, description: line.name, category: line.category, unit: line.unit,
      clinic_id: clinic, clinic_branch: clinicConfig().name, unit_price: line.unitPrice,
      beginning_quantity: line.quantity, beginning_amount: amount,
      incoming_quantity: 0, incoming_amount: 0, consumed_quantity: 0, consumed_amount: 0,
      expired_quantity: 0, expired_amount: 0, transfer_quantity: 0, transfer_amount: 0,
      ending_quantity: line.quantity, ending_amount: amount
    };
  }

  confirm.addEventListener("click", async () => {
    if (saving || !plan.length || clinic !== state.clinic) return;
    saving = confirm.disabled = file.disabled = mode.disabled = cancel.disabled = true;
    const table = clinicConfig().table;
    let saved = 0;
    try {
      message("Checking for stock changes…");
      const fresh = mode.value === "append" ? [] : await getStock();
      if (additiveRows) {
        const checked = additivePlan(additiveRows, fresh).filter(line => line.action !== "Unchanged");
        if (JSON.stringify(checked) !== JSON.stringify(plan)) throw new Error("Stock changed. Review the file again.");
      } else if (mode.value === "update") {
        const latest = new Map();
        for (const row of fresh) {
          const code = key(row.item_id);
          latest.set(code, latest.has(code) ? null : row);
        }
        for (const line of plan) {
          const current = latest.get(key(line.code));
          if (current === null || (line.record
            ? Object.keys(line.record).some(field => current?.[field] !== line.record[field])
            : current !== undefined)) {
            throw new Error("Stock changed for " + line.code + ".");
          }
        }
      }
      const additions = plan.filter(line => !line.record);
      if (additions.length) {
        const { error } = await db.from(table).insert(additions.map(newRecord));
        if (error) throw error;
        saved += additions.length;
      }
      for (const line of plan) {
        if (!line.record) continue;
        message(`Saving item ${saved + 1} of ${plan.length}…`);
        let query = db.from(table).update({
          ending_quantity: line.quantity, ending_amount: line.quantity * line.unitPrice
        }).eq("clinic_id", clinic).eq("id", line.record.id);
        for (const field of ["item_id", "ending_quantity", "unit_price"]) {
          const value = line.record[field];
          query = value == null ? query.is(field, null) : query.eq(field, value);
        }
        const { data, error } = await query.select("id");
        if (error) throw error;
        if (data.length !== 1) throw new Error("Could not update " + line.code + ". Stock may have changed.");
        saved++;
      }
      await Promise.all([loadStock(), loadClinicRecordsPage("inventory")]);
      dialog.close();
      $("inventoryMessage").textContent = `Imported ${saved} stock records.`;
    } catch (error) {
      const total = plan.length;
      reset();
      file.value = "";
      message(`${saved} of ${total} changes confirmed. ${error.message} Check inventory and select the file again.`, true);
      await Promise.allSettled([loadStock(), loadClinicRecordsPage("inventory")]);
    } finally {
      saving = file.disabled = mode.disabled = cancel.disabled = false;
    }
  });
})();
