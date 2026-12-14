"use strict";

const clinicRecords = { dr: [], inventory: [], inventoryPage: 0, editingId: null, oldDr: false, vaccineNames: [], drExportRows: [] };

$("captureDrPhoto").addEventListener("click", () => {
  window.location.href = `./dr-capture.html?clinic=${encodeURIComponent(state.clinic)}`;
});

async function fetchClinicRows(table, columns, order) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    let query = db.from(table).select(columns).order(order).range(offset, offset + 999);
    query = query.eq("clinic_id", clinicConfig().requestClinicId);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function loadClinicRecordsPage(page) {
  const target = page === "dr" ? $("drMessage") : page === "inventory" ? $("inventoryMessage") : $("savedReceiptCards");
  target.textContent = "Loading...";
  try {
    if (page === "dr") {
      clinicRecords.dr = await fetchClinicRows("vaccine_dr_requests", "*", "record_date");
      renderDrCards();
      target.textContent = "";
    } else if (page === "receipts") {
      const [rows, items] = await Promise.all([
        fetchClinicRows("department_requests", "id,clinic_id,reference_number,created_at,request_date,status,stock_clerk_name,requester_name,receiver_name,departments(name)", "created_at"),
        fetchClinicRows("request_items_analytics", "request_id,request_item_id,item_name,unit,requested_quantity", "request_item_id")
      ]);
      const byRequest = new Map();
      items.forEach((item) => {
        if (!byRequest.has(item.request_id)) byRequest.set(item.request_id, []);
        byRequest.get(item.request_id).push(item);
      });
      target.innerHTML = rows.reverse().map((row) => `<article class="thermal-receipt-preview"><div class="thermal-receipt">${thermalRequestReceiptHTML(row, byRequest.get(row.id) || [])}</div><button type="button" class="secondary-btn" data-saved-receipt="${Number(row.id)}">Open / Print receipt</button></article>`).join("") || "No request receipts yet.";
    } else {
      const clinic = state.clinic;
      const version = ++inventoryVersion;
      inventorySelection.clear();
      clinicRecords.inventory = [];
      setInventoryPrintCategories([]);
      $("inventorySummary").textContent = "";
      renderInventoryPage();
      const inventory = await fetchClinicRows(clinicConfig().table, "id,item_id,description,category,unit,ending_quantity", "id");
      if (clinic !== state.clinic || version !== inventoryVersion) return;
      inventoryClinic = clinic;
      clinicRecords.inventory = inventory.map(normalizeStock);
      const rows = groupInventory(clinicRecords.inventory);
      setInventoryPrintCategories(rows);
      $("inventorySummary").textContent = `${rows.length} item types · Total quantity: ${formatQuantity(rows.reduce((sum, item) => sum + item.balance, 0))} (mixed units)`;
      clinicRecords.inventoryPage = 0;
      renderInventoryPage();
      await loadBufferRequests();
      target.textContent = "";
    }
  } catch (error) {
    target.textContent = databaseFailureMessage(error);
  }
}

function matchesDrStatus(record, status) {
  if (!status) return true;
  if (!record.dr_path) return false;
  return status === 'acknowledged' ? Boolean(record.acknowledged_at)
    : status === 'to_acknowledge' ? !record.acknowledged_at : false;
}
function matchesDrFilters(record, status, month) {
  return matchesDrStatus(record,status) && (!month || String(record.record_date || '').slice(0,7) === month);
}
function renderDrCards() {
  const status = $("drStatusFilter").value;
  $("drCards").innerHTML = clinicRecords.dr.filter((row) => matchesDrFilters(row,status,$("drMonthFilter").value)).reverse().map((row) => `<button type="button" class="report-item-card receipt-record-card" data-dr-id="${Number(row.id)}"><strong>${escapeHTML(row.dr_number || "Awaiting DR number")}</strong><time>${escapeHTML(row.record_date)}</time><span>${row.dr_path ? (row.acknowledged_at ? "Acknowledged" : "To acknowledge") : "Awaiting head-office DR"}</span><small>${row.items.map((item) => `${escapeHTML(item.vaccine)} × ${formatQuantity(item.quantity)}`).join("<br>")}</small></button>`).join("") || "No vaccine records found.";
}

function addVaccineLine(item = {}) {
  const row = document.createElement("tr");
  row.drMetadata = { unit: item.unit, input_name: item.input_name, delivered_to: item.delivered_to };
  row.className = "vaccine-line";
  row.innerHTML = `<td><select name="vaccine" aria-label="Vaccine" required>${vaccineOptionsHTML(item.vaccine || "")}</select></td><td><input name="quantity" aria-label="Quantity" type="number" min="1" step="1" required value="${escapeHTML(item.quantity || "")}"></td><td><button type="button" class="secondary-btn" aria-label="Remove vaccine">Remove</button></td>`;
  row.querySelector("button").addEventListener("click", () => {
    if ($("vaccineLines").children.length > 1) row.remove();
  });
  $("vaccineLines").appendChild(row);
}

async function openDrForm(record = null, oldDr = false, scan = false) {
  clinicRecords.editingId = record?.id || null;
  $("deleteDr").hidden = !record;
  clinicRecords.oldDr = oldDr;
  clinicRecords.scanOldDr = scan;
  $("drForm").reset();
  const isOldDr = oldDr || record?.source === "old_dr";
  let acknowledgmentOption = $("oldDrAcknowledgedOption");
  if (!acknowledgmentOption) {
    acknowledgmentOption = document.createElement("label");
    acknowledgmentOption.id = "oldDrAcknowledgedOption";
    acknowledgmentOption.className = "dr-acknowledgment-control";
    acknowledgmentOption.innerHTML = '<input id="oldDrAlreadyAcknowledged" type="checkbox" checked><span>Already acknowledged</span>';
    $("drFile").closest("label").after(acknowledgmentOption);
  }
  acknowledgmentOption.hidden = !isOldDr || Boolean(record);
  $("oldDrAlreadyAcknowledged").checked = true;
  $("drNumber").value = record?.dr_number || "";
  $("drNumber").placeholder = isOldDr ? "Enter DR number" : "Enter when DR is available";
  $("drNumber").required = isOldDr;
  $("drFormMessage").textContent = "";
  $("vaccineLines").replaceChildren();
  $("addVaccineLine").hidden = false;
  $("vaccineLines").closest("table").classList.remove("dr-items-readonly");
  $("drDate").readOnly = false;
  $("existingDr").replaceChildren();
  addDrAcknowledgment(record);
  if (record?.items?.[0]?.delivered_to || record?.items?.[0]?.input_name) {
    const info = document.createElement("p");
    const first = record.items[0];
    info.textContent = `Delivered to: ${first.delivered_to || clinicConfig().name} · Input name: ${first.input_name || ""} · Units: ${record.items.map(item => item.unit || "—").join(", ")}`;
    $("existingDr").appendChild(info);
  }
  clinicRecords.drPreviewObserver?.disconnect();
  $("drDate").value = record?.record_date || new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Singapore" }).format(new Date());
  $("drDialogTitle").textContent = record ? "Vaccine request / Attach DR" : oldDr ? "Add old DR" : "Request vaccine from head office";
  $("drFile").required = oldDr && !record?.dr_path;
  $("drFile").accept = scan ? "image/jpeg,image/png,image/webp" : "application/pdf,image/jpeg,image/png,image/webp";
  if (oldDr) {
    $("drDialogTitle").textContent = scan ? "Upload / Scan old DR" : "Add old DR manually";
    $("drFormMessage").textContent = scan
      ? "Upload a receipt photo to scan, then check the details and save."
      : "Enter the receipt details and attach the DR before saving.";
  }
  (record?.items || [{}]).forEach(addVaccineLine);
  $("drDialog").showModal();
  try {
    const inventory = await fetchClinicRows(clinicConfig().table, "id,description,category", "id");
    const names = [
      ...inventory.filter((entry) => /vaccin/i.test(`${entry.category || ""} ${entry.description || ""}`)).map((entry) => entry.description),
      ...clinicRecords.dr.flatMap((entry) => entry.items.map((line) => line.vaccine))
    ];
    clinicRecords.vaccineNames = [...new Set(names.filter(Boolean).map((name) => name.trim()))].sort((a, b) => a.localeCompare(b));
    $("vaccineLines").querySelectorAll('select[name="vaccine"]').forEach((select) => {
      const value = select.value;
      select.innerHTML = vaccineOptionsHTML(value);
    });
    if (!clinicRecords.vaccineNames.length) $("drFormMessage").textContent = 'No vaccines found. Add your vaccine items under a "Vaccines" inventory category first.';
  } catch (error) {
    $("drFormMessage").textContent = `Could not load vaccine options: ${databaseFailureMessage(error)}`;
  }
  if (record?.dr_path) {
    const { data, error } = await db.storage.from("clinic-dr").createSignedUrl(record.dr_path, 300);
    if (error) $("drFormMessage").textContent = error.message;
    else {
      const preview = document.createElement(/\.pdf$/i.test(record.dr_path) ? "iframe" : "img");
      preview.src = data.signedUrl;
      if (preview.tagName === "IMG") {
        preview.alt = "Attached delivery receipt";
        const controls = document.createElement("div");
        controls.className = "dr-image-controls";
        const frame = document.createElement("div");
        frame.className = "dr-image-frame";
        frame.appendChild(preview);
        let rotation = 0;
        function fitImage() {
          if (!preview.naturalWidth) return;
          const sideways = rotation % 180 !== 0;
          const scale = frame.clientWidth / (sideways ? preview.naturalHeight : preview.naturalWidth);
          preview.style.width = `${preview.naturalWidth * scale}px`;
          preview.style.height = `${preview.naturalHeight * scale}px`;
          preview.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
          preview.dataset.rotation = rotation;
          frame.style.height = `${(sideways ? preview.naturalWidth : preview.naturalHeight) * scale}px`;
        }
        for (const [label, turn] of [["↶ Rotate left", -90], ["↷ Rotate right", 90]]) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "secondary-btn";
          button.textContent = label;
          button.addEventListener("click", () => {
            rotation = (rotation + turn + 360) % 360;
            fitImage();
          });
          controls.appendChild(button);
        }
        $("existingDr").append(controls, frame);
        preview.addEventListener("load", fitImage);
        clinicRecords.drPreviewObserver = new ResizeObserver(fitImage);
        clinicRecords.drPreviewObserver.observe(frame);
        fitImage();
      } else {
        preview.title = "Attached delivery receipt PDF";
        $("existingDr").appendChild(preview);
      }
    }
  }
}

const oldDrChoice = document.createElement("dialog");
oldDrChoice.className = "request-details-dialog old-dr-choice";
oldDrChoice.setAttribute("aria-labelledby", "oldDrChoiceTitle");
oldDrChoice.innerHTML = '<button type="button" class="secondary-btn request-details-close" data-choice="close">Close</button><h2 id="oldDrChoiceTitle">Add old DR</h2><p>How would you like to add the receipt?</p><div class="old-dr-options"><button type="button" class="primary-btn" data-choice="scan">Upload / Scan DRs<span>Select multiple receipt photos. Scan in order, then swipe through the results.</span></button><button type="button" class="secondary-btn" data-choice="manual">Manual entry<span>Type the details and attach your receipt.</span></button></div>';
document.body.append(oldDrChoice);
$("addOldDr").addEventListener("click", () => oldDrChoice.showModal());
oldDrChoice.querySelector('[data-choice="close"]').onclick = () => oldDrChoice.close();
oldDrChoice.querySelector('[data-choice="manual"]').onclick = () => {
  oldDrChoice.close();
  openDrForm(null, true, false);
};
oldDrChoice.querySelector('[data-choice="scan"]').onclick = () => {
  oldDrChoice.close();
  window.openDrBatch();
};
let oldDrScan = null;
$("drDialog").addEventListener("close", () => oldDrScan?.abort());
$("drFile").addEventListener("change", async () => {
  if (!clinicRecords.oldDr || !clinicRecords.scanOldDr || clinicRecords.editingId) return;
  const file = $("drFile").files[0];
  if (!file) return;
  if (file.type === "application/pdf") {
    $("drFormMessage").textContent = "PDF attached. Enter the receipt details manually, or upload a JPG, PNG or WebP for automatic OCR.";
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10485760) {
    $("drFormMessage").textContent = "For OCR, choose a JPG, PNG or WebP up to 10 MB.";
    return;
  }
  const controller = new AbortController();
  oldDrScan = controller;
  const clinic = state.clinic;
  const controls = [...$("drForm").querySelectorAll("input,select,button")];
  const disabled = controls.map(control => control.disabled);
  controls.forEach(control => { control.disabled = true; });
  const timeout = setTimeout(() => controller.abort(), 110000);
  $("drFormMessage").textContent = "Reading receipt with OCR. Please wait...";
  try {
    const form = new FormData();
    form.append("image", file);
    form.append("clinic", clinicConfig().requestClinicId);
    const config = window.STOCK_DICTIONARY_CONFIG;
    if (!config?.supabaseUrl || !config?.supabaseAnonKey) {
      throw new Error("Receipt OCR configuration is unavailable. Refresh the page and try again.");
    }
    const response = await fetch(config.supabaseUrl + "/functions/v1/read-receipt", {
      method: "POST", headers: { apikey: config.supabaseAnonKey }, body: form, signal: controller.signal
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Receipt OCR is unavailable.");
    if (controller.signal.aborted || !$("drDialog").open || state.clinic !== clinic) return;
    const parsed = DrParser.workflowReceipt(payload.result);
    const destination = DrParser.clinicFor(parsed.deliveredTo);
    if (destination && destination !== clinic) {
      $("drFile").value = "";
      throw new Error("This receipt is for another clinic. Choose the matching clinic or upload the correct receipt.");
    }
    $("drNumber").value = parsed.drNumber || "";
    $("drDate").value = parsed.date || "";
    $("vaccineLines").replaceChildren();
    (parsed.items.length ? parsed.items : [{}]).forEach(item => addVaccineLine({
      vaccine: item.description || "", quantity: item.quantity, delivered_to: parsed.deliveredTo || undefined
    }));
    const incomplete = parsed.parseError || !parsed.drNumber || !parsed.date || !destination ||
      !parsed.items.length || parsed.items.some(item => !item.description || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1);
    $("drFormMessage").textContent = incomplete
      ? "OCR could not read all details. Check the receipt's clinic and complete the missing fields before saving. Nothing has been saved."
      : "OCR complete. Check the DR number, date, items and quantities against your photo before saving.";
  } catch (error) {
    if ($("drDialog").open) $("drFormMessage").textContent = controller.signal.aborted
      ? "Receipt OCR stopped or timed out. You can enter the details manually."
      : `${error.message} You can enter the details manually.`;
  } finally {
    clearTimeout(timeout);
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    if (oldDrScan === controller) oldDrScan = null;
  }
});
$("requestVaccine").addEventListener("click", () => openDrForm());
$("addVaccineLine").addEventListener("click", () => addVaccineLine());
$("closeDrDialog").addEventListener("click", () => $("drDialog").close());
const deleteDrButton = document.createElement("button");
deleteDrButton.id = "deleteDr";
deleteDrButton.type = "button";
deleteDrButton.className = "secondary-btn dr-delete-button";
deleteDrButton.textContent = "Delete receipt";
deleteDrButton.hidden = true;
$("saveDr").after(deleteDrButton);
deleteDrButton.addEventListener("click", async () => {
  if ($("saveDr").disabled || deleteDrButton.disabled || !clinicRecords.editingId) return;
  const record = clinicRecords.dr.find(row => row.id === clinicRecords.editingId);
  if (!record || record.clinic_id !== clinicConfig().requestClinicId) return;
  if (!window.confirm(`Delete ${record.dr_number || "this vaccine request"}? This permanently removes the saved record and its queue notification.`)) return;
  deleteDrButton.disabled = $("saveDr").disabled = $("closeDrDialog").disabled = true;
  const ackButton = $("drAcknowledgment")?.querySelector('input[type="checkbox"]');
  const ackWasDisabled = ackButton?.disabled;
  if (ackButton) ackButton.disabled = true;
  $("drFormMessage").textContent = "Deleting receipt...";
  try {
    const {data,error} = await db.from("vaccine_dr_requests").delete()
      .eq("id",record.id).eq("clinic_id",record.clinic_id).select("id").single();
    if (error || !data) throw error || new Error("Deletion was not confirmed.");
    clinicRecords.dr = clinicRecords.dr.filter(row => row.id !== record.id);
    clinicRecords.editingId = null;
    $("drDialog").close();
    renderDrCards();
    await refreshDrNotifications();
  } catch (error) {
    $("drFormMessage").textContent = `Could not delete: ${databaseFailureMessage(error)}`;
  } finally {
    deleteDrButton.disabled = $("saveDr").disabled = $("closeDrDialog").disabled = false;
    if (ackButton) ackButton.disabled = ackWasDisabled;
  }
});
$("drStatusFilter").addEventListener("change", renderDrCards);
$("drMonthFilter").addEventListener("change", renderDrCards);
$("clearDrMonth").addEventListener("click", () => {
  $("drMonthFilter").value = "";
  renderDrCards();
});
$("drCards").addEventListener("click", (event) => {
  const card = event.target.closest("[data-dr-id]");
  if (card) openDrForm(clinicRecords.dr.find((row) => row.id === Number(card.dataset.drId)));
});
$("savedReceiptCards").addEventListener("click", (event) => {
  const card = event.target.closest("[data-saved-receipt]");
  if (card) openRequestReceipt(Number(card.dataset.savedReceipt));
});
document.querySelectorAll("[data-receipt-slide]").forEach((button) => button.addEventListener("click", () => {
  $("savedReceiptCards").scrollBy({ left: Number(button.dataset.receiptSlide) * $("savedReceiptCards").clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}));

function previewDrBeforeSave(drNumber, date, items, file) {
  const dialog = document.createElement("dialog");
  dialog.className = "request-details-dialog dr-save-preview";
  dialog.setAttribute("aria-labelledby", "drSavePreviewTitle");
  dialog.innerHTML = `<h2 id="drSavePreviewTitle">Preview DR before saving</h2>
    <p><strong>Clinic:</strong> ${escapeHTML(clinicConfig().name)}</p>
    <p><strong>DR number:</strong> ${escapeHTML(drNumber || "Awaiting DR number")}</p>
    <p><strong>Date:</strong> ${escapeHTML(date)}</p>
    <table><thead><tr><th>Vaccine</th><th>Quantity</th></tr></thead><tbody>${items.map((item) => `<tr><td>${escapeHTML(item.vaccine)}</td><td>${formatQuantity(item.quantity)}</td></tr>`).join("")}</tbody></table>
    <div class="dr-save-attachment"></div>
    <form method="dialog" class="form-actions"><button class="secondary-btn" value="cancel" autofocus>Back to Edit</button><button class="primary-btn" value="save">Confirm Save</button></form>`;
  let objectUrl;
  let previewObserver;
  const attachment = file || $("existingDr").querySelector("img, iframe");
  let rotation = file ? 0 : Number(attachment?.dataset?.rotation || 0);
  if (attachment) {
    const isPdf = file ? file.type === "application/pdf" : attachment.tagName === "IFRAME";
    const preview = document.createElement(isPdf ? "iframe" : "img");
    if (file) objectUrl = URL.createObjectURL(file);
    preview.src = objectUrl || attachment.src;
    if (isPdf) {
      preview.title = "DR attachment preview";
      dialog.querySelector(".dr-save-attachment").appendChild(preview);
    } else {
      preview.alt = "DR attachment preview";
      const controls = document.createElement("div");
      controls.className = "dr-image-controls";
      const frame = document.createElement("div");
      frame.className = "dr-image-frame";
      frame.appendChild(preview);
      const fit = () => {
        if (!preview.naturalWidth || !frame.clientWidth) return;
        const sideways = rotation % 180 !== 0;
        const scale = frame.clientWidth / (sideways ? preview.naturalHeight : preview.naturalWidth);
        preview.style.width = `${preview.naturalWidth * scale}px`;
        preview.style.height = `${preview.naturalHeight * scale}px`;
        preview.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
        frame.style.height = `${(sideways ? preview.naturalWidth : preview.naturalHeight) * scale}px`;
      };
      for (const [label, turn] of [["↶ Rotate left", -90], ["↷ Rotate right", 90]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary-btn";
        button.textContent = label;
        button.addEventListener("click", () => {
          rotation = (rotation + turn + 360) % 360;
          fit();
        });
        controls.appendChild(button);
      }
      dialog.querySelector(".dr-save-attachment").append(controls, frame);
      preview.addEventListener("load", fit);
      previewObserver = new ResizeObserver(fit);
      previewObserver.observe(frame);
    }
  }
  document.body.appendChild(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "save";
      previewObserver?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      dialog.remove();
      resolve({ confirmed, rotation });
    }, { once: true });
    dialog.showModal();
  });
}

async function rotatedDrImage(file, rotation) {
  const source = file || await (async () => {
    const image = $("existingDr").querySelector("img");
    if (!image) throw new Error("No image is available to rotate.");
    const response = await fetch(image.src);
    if (!response.ok) throw new Error("Could not load the DR image for rotation.");
    return response.blob();
  })();
  const bitmap = await createImageBitmap(source);
  try {
    const canvas = document.createElement("canvas");
    const sideways = rotation % 180 !== 0;
    canvas.width = sideways ? bitmap.height : bitmap.width;
    canvas.height = sideways ? bitmap.width : bitmap.height;
    const context = canvas.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(rotation * Math.PI / 180);
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", .95));
    if (!blob) throw new Error("Could not save the rotated image.");
    if (blob.size > 10 * 1024 * 1024) throw new Error("Rotated image exceeds the 10 MB upload limit.");
    return new File([blob], "rotated-dr.jpg", { type: "image/jpeg" });
  } finally {
    bitmap.close();
  }
}

$("drForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (oldDrScan) return;
  const button = $("saveDr");
  button.disabled = true;
  $("closeDrDialog").disabled = true;
  let uploadedPath = null;
  let saved = false;
  try {
    const record = clinicRecords.dr.find((row) => row.id === clinicRecords.editingId);
    const items = [...$("vaccineLines").children].map((row) => ({ ...row.drMetadata, vaccine: row.querySelector('[name="vaccine"]').value.trim(), quantity: Number(row.querySelector('[name="quantity"]').value) }));
    if (!items.length || items.some((item) => !item.vaccine || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) throw new Error("Enter a vaccine and positive whole quantity for each line.");
    const drNumber = $("drNumber").value.trim();
    let file = $("drFile").files[0];
    if (file && (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)) {
      throw new Error("Attach a PDF, JPG, PNG or WebP up to 10 MB.");
    }
    const previewResult = await previewDrBeforeSave(drNumber, $("drDate").value, items, file);
    if (!previewResult.confirmed) return;
    if (drNumber) {
      const existingDrs = await fetchClinicRows("vaccine_dr_requests", "id,dr_number", "id");
      const duplicate = existingDrs.some((entry) =>
        String(entry.id) !== String(record?.id) &&
        entry.dr_number?.trim().toUpperCase() === drNumber.trim().toUpperCase()
      );
      if (duplicate) {
        $("drFormMessage").textContent = `Skipped: DR number ${drNumber} already exists in ${clinicConfig().name}.`;
        return;
      }
    }
    if (previewResult.rotation) file = await rotatedDrImage(file, previewResult.rotation);
    if (file) {
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error("Attach a PDF, JPG, PNG or WebP up to 10 MB.");
      const extension = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
      uploadedPath = `${clinicConfig().requestClinicId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await db.storage.from("clinic-dr").upload(uploadedPath, file, { contentType: file.type, upsert: false });
      if (error) throw error;
    }
    const values = { dr_number: drNumber || null, clinic_id: clinicConfig().requestClinicId, record_date: $("drDate").value, items, dr_path: uploadedPath || record?.dr_path || null, source: record?.source || (clinicRecords.oldDr ? "old_dr" : "head_office_request") };
    if (values.source === "old_dr" && !record) values.acknowledged_at = $("oldDrAlreadyAcknowledged").checked ? new Date().toISOString() : null;
    let query = db.from("vaccine_dr_requests");
    query = record ? query.update(values).eq("id", record.id).eq("clinic_id", values.clinic_id) : query.insert(values);
    const { data, error } = await query.select("id").single();
    if (error || !data) throw error || new Error("The record could not be saved.");
    saved = true;
    $("drDialog").close();
    await loadClinicRecordsPage("dr");
    await refreshDrNotifications();
  } catch (error) {
    if (uploadedPath && !saved) await db.storage.from("clinic-dr").remove([uploadedPath]);
    $("drFormMessage").textContent = databaseFailureMessage(error);
  } finally {
    button.disabled = false;
    $("closeDrDialog").disabled = false;
  }
});

$("downloadInventory").addEventListener("click", async () => {
  const button = $("downloadInventory");
  button.disabled = true;
  try {
    if (!window.XLSX) throw new Error("Excel export library did not load. Check your connection and reload.");
    const rows = groupInventory((await fetchClinicRows(clinicConfig().table, "id,item_id,description,category,unit,ending_quantity", "id")).map(normalizeStock));
    const sheet = XLSX.utils.json_to_sheet(rows.map((item) => ({ "Item code": item.code, Item: item.name, Category: item.category, Unit: item.unit, Quantity: item.balance })));
    sheet["!cols"] = [22, 48, 26, 14, 14].map((wch) => ({ wch }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Inventory");
    const totals = XLSX.utils.json_to_sheet([{ Clinic: clinicConfig().name, "Item types": rows.length, "Total quantity (mixed units)": rows.reduce((sum, item) => sum + item.balance, 0) }]);
    XLSX.utils.book_append_sheet(book, totals, "Summary");
    XLSX.writeFile(book, `${state.clinic}-inventory.xlsx`);
  } catch (error) { $("inventoryMessage").textContent = databaseFailureMessage(error); }
  finally { button.disabled = false; }
});

function inventoryKey(item) {
  return JSON.stringify([item.code, item.name, item.category, item.unit].map(value =>
    String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase()));
}

function groupInventory(items) {
  const groups = new Map();
  for (const item of items) {
    const key = inventoryKey(item);
    if (!groups.has(key)) groups.set(key, {...item, balance: 0, members: []});
    const group = groups.get(key);
    group.balance += item.balance;
    group.members.push(item);
  }
  return [...groups.values()];
}

function inventoryCategories(items) {
  const categories = new Map();
  for (const item of items) {
    const name = item.category.trim().replace(/\s+/g, " ") || "Uncategorized";
    const key = name.toLowerCase();
    if (!categories.has(key)) categories.set(key, {key, name, items: []});
    categories.get(key).items.push(item);
  }
  return [...categories.values()].sort((a,b) => a.name.localeCompare(b.name));
}

function setInventoryPrintCategories(items) {
  const select = $("inventoryPrintCategory");
  select.replaceChildren(new Option("All categories", ""));
  for (const category of inventoryCategories(items)) {
    select.add(new Option(category.name, category.key));
  }
  select.disabled = $("printInventory").disabled = !items.length;
}

function inventoryPrintHTML(items, selected, clinic, date) {
  const categories = inventoryCategories(items).filter(group => !selected || group.key === selected);
  return `<style>
    section + section { break-before: page; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    table { table-layout: fixed; }
    th, td { overflow-wrap: anywhere; }
    th:last-child, td:last-child { text-align: right; }
    th.report-heading { text-align: left; border: 0; padding: 0 0 12px; }
    .report-heading strong { display: block; font-size: 19px; margin: 6px 0; }
  </style>` + categories.map(group => `<section><table>
    <colgroup><col style="width:22%"><col style="width:46%"><col style="width:16%"><col style="width:16%"></colgroup>
    <thead><tr><th class="report-heading" colspan="4">
      ${escapeHTML(clinic)} · Inventory · ${escapeHTML(date)}
      <strong>${escapeHTML(group.name)}</strong>
      ${group.items.length} ${group.items.length === 1 ? "item" : "items"}
    </th></tr>
    <tr><th>Item code</th><th>Item</th><th>Unit</th><th>Quantity</th></tr></thead>
    <tbody>${group.items.sort((a,b) => a.name.localeCompare(b.name)).map(item =>
      `<tr><td>${escapeHTML(item.code)}</td><td>${escapeHTML(item.name)}</td><td>${escapeHTML(item.unit)}</td><td>${formatQuantity(item.balance)}</td></tr>`
    ).join("")}</tbody></table></section>`).join("");
}

$("printInventory").addEventListener("click", () => {
  if (inventoryClinic !== state.clinic || !inventoryGroups.length) return;
  const date = new Date().toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"});
  openPrintableHTML(inventoryPrintHTML(inventoryGroups, $("inventoryPrintCategory").value, clinicConfig().name, date));
});

function inventoryBundleButtons(group) {
  return group.members.map(item => {
    const suffix = group.members.length > 1 ? ` #${escapeHTML(item.id)} (${formatQuantity(item.balance)})` : "";
    return `<button type="button" class="secondary-btn" data-bundle-item="${escapeHTML(item.id)}">Bundle QR${suffix}</button>`;
  }).join(" ");
}

let inventoryGroups = [];
const inventorySelection = new Set();
let inventoryClinic, inventoryVersion = 0, deletingInventory = false;

function updateInventorySelection() {
  const count = inventorySelection.size;
  const total = inventoryGroups.length;
  const all = $("inventoryAll");
  all.disabled = deletingInventory || !total;
  all.checked = total > 0 && count === total;
  all.indeterminate = count > 0 && count < total;
  $("inventorySelected").textContent = count + " selected";
  $("deleteInventory").disabled = deletingInventory || !count;
  for (const box of $("inventoryList").querySelectorAll("[data-stock-select]")) {
    box.checked = inventorySelection.has(box.value);
    box.disabled = deletingInventory;
  }
}

$("inventoryAll").addEventListener("change", event => {
  inventorySelection.clear();
  if (event.target.checked) {
    for (const item of inventoryGroups) inventorySelection.add(String(item.id));
  }
  updateInventorySelection();
});

$("inventoryList").addEventListener("change", ({target}) => {
  if (!target.matches("[data-stock-select]")) return;
  if (target.checked) inventorySelection.add(target.value);
  else inventorySelection.delete(target.value);
  updateInventorySelection();
});

$("deleteInventory").addEventListener("click", async () => {
  const clinic = inventoryClinic;
  const ids = inventoryGroups.filter(group => inventorySelection.has(String(group.id)))
    .flatMap(group => group.members.map(item => String(item.id)));
  if (!ids.length || deletingInventory || clinic !== state.clinic) return;
  if (!confirm(`Permanently delete all ${ids.length} stock records for ${inventorySelection.size} selected item(s) from ${clinicConfig().name} across all pages? This cannot be undone.`)) return;
  deletingInventory = true;
  updateInventorySelection();
  const message = $("inventoryMessage");
  message.textContent = "Deleting…";
  let deleted = false;
  try {
    const {error} = await db.rpc("delete_inventory_items", {p_clinic: clinic, p_ids: ids});
    if (error) throw error;
    if (clinic !== state.clinic) return;
    deleted = true;
    await Promise.all([loadClinicRecordsPage("inventory"), loadStock()]);
    if (clinic === state.clinic && !message.textContent) message.textContent = `Deleted ${ids.length} stock item(s).`;
  } catch (error) {
    if (clinic !== state.clinic) return;
    message.textContent = deleted ? "Items deleted. Reload to refresh stock." :
      error.code === "23503" ? "Nothing deleted. Deselect items linked to existing requests and retry." :
      databaseFailureMessage(error);
  } finally {
    deletingInventory = false;
    updateInventorySelection();
  }
});

function renderInventoryPage() {
  const rows = inventoryGroups = groupInventory(clinicRecords.inventory);
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  clinicRecords.inventoryPage = Math.max(0, Math.min(clinicRecords.inventoryPage, pages - 1));
  const start = clinicRecords.inventoryPage * 10;
  $("inventoryList").innerHTML = rows.slice(start, start + 10).map((item) => `<tr><td data-label="Item code">${escapeHTML(item.code)}</td><td data-label="Item">${escapeHTML(item.name)}</td><td data-label="Category">${escapeHTML(item.category)}</td><td data-label="Unit">${escapeHTML(item.unit)}</td><td data-label="Quantity">${formatQuantity(item.balance)}</td><td data-label="Bundle QR">${inventoryBundleButtons(item)}</td><td data-label="Select"><input type="checkbox" data-stock-select value="${escapeHTML(item.id)}" aria-label="Select ${escapeHTML(item.name)} ${escapeHTML(item.code)}"></td></tr>`).join("") || '<tr><td colspan="7">No inventory items.</td></tr>';
  updateInventorySelection();
  $("inventoryPageInfo").textContent = rows.length ? `${start + 1}–${Math.min(start + 10, rows.length)} of ${rows.length} · Page ${clinicRecords.inventoryPage + 1} of ${pages}` : "No inventory items";
  $("inventoryPrevious").disabled = clinicRecords.inventoryPage === 0;
  $("inventoryNext").disabled = clinicRecords.inventoryPage >= pages - 1;
}
$("inventoryPrevious").addEventListener("click", () => { clinicRecords.inventoryPage--; renderInventoryPage(); });
$("inventoryNext").addEventListener("click", () => { clinicRecords.inventoryPage++; renderInventoryPage(); });
function vaccineOptionsHTML(selected) {
  const names = [...new Set([...clinicRecords.vaccineNames, ...clinicRecords.dr.flatMap((entry) => entry.items.map((line) => line.vaccine)), selected].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return '<option value="">Select vaccine</option>' + names.map((name) => `<option value="${escapeHTML(name)}"${name === selected ? " selected" : ""}>${escapeHTML(name)}</option>`).join("");
}
$("previewDrExcel").addEventListener("click", async () => {
  const button = $("previewDrExcel");
  button.disabled = true;
  try {
    const records = await fetchClinicRows("vaccine_dr_requests", "*", "record_date");
    const status = $("drStatusFilter").value;
    const groups = new Map();
    const attachments = new Map();
    records.filter((record) => matchesDrFilters(record,status,$("drMonthFilter").value)).reverse().forEach((record) => {
      const key = record.dr_number?.trim().toUpperCase() || `pending:${record.id}`;
      if (!groups.has(key)) groups.set(key, []);
      if (!attachments.has(key)) attachments.set(key, new Set());
      if (record.dr_path) attachments.get(key).add(record.dr_path);
      groups.get(key).push(...record.items.map((item) => ({
        "DR number": record.dr_number?.trim().toUpperCase() || "Awaiting DR number",
        Vaccine: item.vaccine, Quantity: item.quantity, Date: record.record_date
      })));
    });
    clinicRecords.drExportRows = [...groups.values()].flat();
    clinicRecords.drExportGroups = [...groups].map(([key, rows]) => ({ rows, paths: [...attachments.get(key)] }));
    clinicRecords.drExportMerges = [];
    const imageCells = new Map();
    await Promise.all([...attachments].map(async ([key, paths]) => {
      const previews = await Promise.all([...paths].map(async (path) => {
        const { data, error } = await db.storage.from("clinic-dr").createSignedUrl(path, 3600);
        if (error) return '<span>Image unavailable</span>';
        const url = escapeHTML(data.signedUrl);
        return /\.pdf$/i.test(path)
          ? `<a href="${url}" target="_blank" rel="noopener">Open PDF</a>`
          : `<a href="${url}" target="_blank" rel="noopener" aria-label="Open attached DR image"><img class="dr-row-image" src="${url}" alt="Attached DR" loading="lazy"></a>`;
      }));
      imageCells.set(key, previews.join("") || "No attachment");
    }));
    let offset = 1;
    $("drExcelRows").innerHTML = [...groups].map(([key, rows]) => {
      if (rows.length > 1) clinicRecords.drExportMerges.push({ s: { r: offset, c: 0 }, e: { r: offset + rows.length - 1, c: 0 } });
      offset += rows.length;
      return rows.map((row, index) => `<tr>${index === 0 ? `<td rowspan="${rows.length}">${escapeHTML(row["DR number"])}</td>` : ""}<td>${escapeHTML(row.Vaccine)}</td><td>${formatQuantity(row.Quantity)}</td><td>${escapeHTML(row.Date)}</td>${index === 0 ? `<td rowspan="${rows.length}" class="dr-row-attachments">${imageCells.get(key)}</td>` : ""}</tr>`).join("");
    }).join("") || '<tr><td colspan="5">No DR records for this filter.</td></tr>';
    $("drExcelInfo").textContent = `${clinicConfig().name} · ${status === "acknowledged" ? "Acknowledged" : status === "to_acknowledge" ? "To acknowledge" : "All records"} · ${$("drMonthFilter").value || "All months"} · ${clinicRecords.drExportRows.length} vaccine lines`;
    $("drExcelMessage").textContent = "";
    $("downloadDrExcel").disabled = !clinicRecords.drExportRows.length;
    $("drExcelDialog").showModal();
  } catch (error) { $("drMessage").textContent = databaseFailureMessage(error); }
  finally { button.disabled = false; }
});
$("closeDrExcel").addEventListener("click", () => $("drExcelDialog").close());
$("downloadDrExcel").addEventListener("click", async () => {
  const button = $("downloadDrExcel");
  button.disabled = true;
  $("drExcelMessage").textContent = "Preparing Excel with DR receipts...";
  try {
    if (!window.ExcelJS) throw new Error("Excel export library did not load. Check your connection and reload.");
    if (!clinicRecords.drExportRows.length) return;
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("DR Receipts");
    sheet.columns = [
      { header: "DR number", width: 25 }, { header: "Vaccine", width: 48 },
      { header: "Quantity", width: 18 }, { header: "Date", width: 16 },
      { header: "DR receipt", width: 48 }
    ];
    sheet.getRow(1).font = { bold: true };
    for (const group of clinicRecords.drExportGroups || []) {
      const firstRow = sheet.rowCount + 1;
      group.rows.forEach((row) => sheet.addRow([row["DR number"], row.Vaccine, row.Quantity, row.Date]));
      const lastRow = sheet.rowCount;
      if (lastRow > firstRow) sheet.mergeCells(firstRow, 1, lastRow, 1);
      sheet.getCell(firstRow, 1).alignment = { vertical: "top" };
      const receipts = group.paths.length ? group.paths : [null];
      for (let index = 0; index < receipts.length; index++) {
        const path = receipts[index];
        // Each attachment gets its own column so multiple receipts stay visible.
        const column = 5 + index;
        sheet.getColumn(column).width = 48;
        sheet.getCell(1, column).value = index ? `DR receipt ${index + 1}` : "DR receipt";
        if (lastRow > firstRow) sheet.mergeCells(firstRow, column, lastRow, column);
        const cell = sheet.getCell(firstRow, column);
        if (!path) { cell.value = "No attachment"; continue; }
        if (/\.pdf$/i.test(path)) {
          const { data, error } = await db.storage.from("clinic-dr").createSignedUrl(path, 604800);
          if (error) throw error;
          cell.value = { text: "Open DR receipt (PDF; link expires in 7 days)", hyperlink: data.signedUrl };
          cell.font = { color: { argb: "FF0563C1" }, underline: true };
          cell.alignment = { vertical: "top", wrapText: true };
          sheet.getRow(firstRow).height = Math.max(sheet.getRow(firstRow).height || 15, 36);
          continue;
        }
        const { data, error } = await db.storage.from("clinic-dr").download(path);
        if (error) throw error;
        const bitmap = await createImageBitmap(data);
        let imageId, width, height;
        try {
          const scale = Math.min(1, 320 / bitmap.width, 360 / bitmap.height);
          width = Math.max(1, Math.round(bitmap.width * scale));
          height = Math.max(1, Math.round(bitmap.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
          imageId = book.addImage({ base64: canvas.toDataURL("image/png"), extension: "png" });
        } finally { bitmap.close(); }
        sheet.getRow(firstRow).height = Math.max(sheet.getRow(firstRow).height || 15, (height + 8) * 0.75);
        sheet.addImage(imageId, { tl: { col: column - 1 + 0.03, row: firstRow - 1 + 0.03 }, ext: { width, height }, editAs: "oneCell" });
      }
    }
    const buffer = await book.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${state.clinic}-dr-receipts.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $("drExcelMessage").textContent = "Excel downloaded with DR receipts. PDF links expire in 7 days.";
  } catch (error) { $("drExcelMessage").textContent = databaseFailureMessage(error); }
  finally { button.disabled = !clinicRecords.drExportRows.length; }
});
