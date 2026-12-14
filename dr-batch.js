"use strict";

(() => {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = true;
  picker.accept = "image/jpeg,image/png,image/webp";
  picker.hidden = true;
  picker.setAttribute("aria-label", "Choose receipt images for batch scanning");
  const dialog = document.createElement("dialog");
  dialog.className = "request-details-dialog dr-batch-dialog";
  dialog.setAttribute("aria-labelledby", "drBatchTitle");
  dialog.innerHTML = `<header class="dr-batch-header"><div><p class="dr-batch-eyebrow">DR RECEIPTS</p><h2 id="drBatchTitle">Batch upload old DRs</h2><p id="drBatchClinic"></p></div><button type="button" class="secondary-btn" id="drBatchClose">Close</button></header>
    <div class="dr-batch-stats" id="drBatchStats" aria-live="polite"></div>
    <section id="drBatchScanning"><div class="panel-heading"><h3>Scanning queue</h3><button type="button" class="secondary-btn" id="drBatchStop">Stop scanning</button></div><progress id="drBatchProgress" max="1" value="0"></progress><p id="drBatchProgressText" role="status"></p><ol id="drBatchQueue"></ol></section>
    <section id="drBatchReview" hidden><div class="panel-heading"><div><h3>Review scanned receipts</h3><p>Swipe left or right. Check the image, edit details, then mark each receipt reviewed.</p></div><div class="dr-batch-arrows"><button type="button" class="secondary-btn" id="drBatchPrevious" aria-label="Previous receipt">&larr;</button><span id="drBatchPosition" aria-live="polite"></span><button type="button" class="secondary-btn" id="drBatchNext" aria-label="Next receipt">&rarr;</button></div></div><div id="drBatchSlides" class="dr-batch-slides" tabindex="0" aria-label="Scanned receipt review"></div></section>
    <footer class="dr-batch-footer"><p id="drBatchMessage" role="status" aria-live="polite">Each image will be scanned in order. Nothing is saved until you review it.</p><button type="button" class="primary-btn" id="drBatchSave" disabled>Save reviewed receipts</button></footer>`;
  document.body.append(picker, dialog);
  const el = id => dialog.querySelector(`#${id}`);
  let entries = [], clinic = null, controller = null, saving = false;
  let refreshNeeded = false;
  let position = 0;

  window.openDrBatch = () => {
    if (dialog.open || controller || saving) return;
    picker.value = "";
    picker.click();
  };

  function stats() {
    const count = status => entries.filter(entry => entry.status === status).length;
    el("drBatchStats").innerHTML = [["Receipts", entries.length], ["Ready to review", count("ready")], ["Skipped", count("skipped")], ["Saved", count("saved")]]
      .map(([label, value]) => `<article class="stat-card"><span>${label}</span><strong>${value}</strong></article>`).join("");
    el("drBatchSave").disabled = saving || !!controller || !entries.some(entry => entry.status === "ready" && entry.reviewed);
  }

  function updateQueue(entry) {
    const item = el("drBatchQueue").children[entries.indexOf(entry)];
    item.dataset.status = entry.status;
    item.querySelector("span").textContent = entry.status === "scanning" ? "Reading receipt..." : entry.message || entry.status;
    const done = entries.filter(item => !["waiting", "scanning"].includes(item.status)).length;
    el("drBatchProgress").value = done;
    el("drBatchProgressText").textContent = `${done} of ${entries.length} scanned`;
    stats();
  }

  async function read(file, signal) {
    const config = window.STOCK_DICTIONARY_CONFIG;
    if (!config?.supabaseUrl || !config?.supabaseAnonKey) throw new Error("Receipt OCR configuration is unavailable");
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, 110000);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("clinic", clinic);
      const response = await fetch(`${config.supabaseUrl}/functions/v1/read-receipt`, {
        method: "POST", headers: { apikey: config.supabaseAnonKey }, body: form, signal: request.signal
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Receipt OCR is unavailable");
      return DrParser.workflowReceipt(payload.result);
    } catch (error) {
      if (request.signal.aborted && !signal.aborted) throw new Error("Receipt scan timed out");
      throw error;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  }

  picker.addEventListener("change", async () => {
    if (!picker.files.length) return;
    clinic = state.clinic;
    entries = Array.from(picker.files, file => ({ file, status: "waiting", message: "Waiting", reviewed: false }));
    position = 0;
    el("drBatchClinic").textContent = clinicConfig().name;
    el("drBatchScanning").hidden = false;
    el("drBatchReview").hidden = true;
    el("drBatchSlides").replaceChildren();
    el("drBatchMessage").textContent = "Scanning one receipt at a time. Images from another clinic will be skipped. Nothing is saved yet.";
    el("drBatchQueue").innerHTML = entries.map(entry => `<li><strong>${escapeHTML(entry.file.name)}</strong><span>Waiting</span></li>`).join("");
    el("drBatchProgress").max = entries.length;
    el("drBatchProgress").value = 0;
    el("drBatchProgressText").textContent = `0 of ${entries.length} scanned`;
    el("drBatchStop").disabled = false;
    controller = new AbortController();
    stats();
    dialog.showModal();
    try {
      await DrBatch.scanQueue(entries, clinic, read, controller.signal, updateQueue);
    } finally {
      controller = null;
      if (dialog.open) {
        renderReview();
        stats();
      }
    }
  });

  function editable(entry, card) {
    entry.reviewed = false;
    card.querySelector('[name="reviewed"]').checked = false;
    card.querySelector(".dr-batch-badge").textContent = "Review required";
    stats();
  }

  function itemRow(entry, card, item) {
    const row = document.createElement("tr");
    row.innerHTML = `<td><input aria-label="Item description" maxlength="200" required></td><td><input aria-label="Quantity" type="number" min="1" step="1" required></td><td><button type="button" class="secondary-btn" aria-label="Remove item">&times;</button></td>`;
    const inputs = row.querySelectorAll("input");
    inputs[0].value = item.vaccine;
    inputs[1].value = item.quantity;
    inputs[0].oninput = () => { item.vaccine = inputs[0].value; editable(entry, card); };
    inputs[1].oninput = () => { item.quantity = inputs[1].value; editable(entry, card); };
    row.querySelector("button").onclick = () => {
      entry.draft.items.splice(entry.draft.items.indexOf(item), 1);
      row.remove();
      editable(entry, card);
    };
    card.querySelector("tbody").append(row);
  }

  function renderReview() {
    el("drBatchScanning").hidden = true;
    el("drBatchReview").hidden = false;
    el("drBatchMessage").textContent = "Scanning finished. Review each receipt and its image. Skipped receipts will not be saved.";
    el("drBatchSlides").replaceChildren();
    for (const [index, entry] of entries.entries()) {
      const card = document.createElement("article");
      card.className = "dr-batch-slide";
      card.innerHTML = `<div class="dr-batch-card-heading"><h4>${index + 1}. ${escapeHTML(entry.file.name)}</h4><span class="dr-batch-badge">${entry.status === "skipped" ? "Skipped" : "Review required"}</span></div><div class="dr-batch-card-body"><div class="dr-batch-image"></div><div class="dr-batch-fields"><p class="dr-batch-card-message" role="status"></p></div></div>`;
      el("drBatchSlides").append(card);
      entry.card = card;
      card.querySelector(".dr-batch-card-message").textContent = entry.message;
      if (["image/jpeg", "image/png", "image/webp"].includes(entry.file.type) && entry.file.size <= 10 * 1024 * 1024) {
        entry.url = URL.createObjectURL(entry.file);
        const image = document.createElement("img");
        image.src = entry.url;
        image.alt = `Original receipt: ${entry.file.name}`;
        card.querySelector(".dr-batch-image").append(image);
      }
      if (entry.status !== "ready") continue;
      entry.draft = {
        drNumber: entry.parsed?.drNumber || "", date: entry.parsed?.date || "",
        items: entry.parsed?.items?.length ? entry.parsed.items.map(item => ({ vaccine: item.description || "", quantity: item.quantity || "", unit: item.unit || "" })) : [{ vaccine: "", quantity: "" }]
      };
      const clinicId = clinic;
      if (entry.draft.drNumber.trim() && clinicRecords.dr.some(row =>
        row.clinic_id === clinicId && row.dr_number?.trim().toUpperCase() === entry.draft.drNumber.trim().toUpperCase())) {
        entry.status = "skipped";
        entry.message = "This DR number already exists in this clinic; skipped. Nothing uploaded or saved.";
        markCard(entry);
        continue;
      }
      const form = document.createElement("div");
      form.innerHTML = `<label>DR number<input name="drNumber" maxlength="100" required></label><label>Delivery date<input name="date" type="date" required></label><div class="table-scroll"><table><thead><tr><th>Item description</th><th>Quantity</th><th></th></tr></thead><tbody></tbody></table></div><button type="button" class="secondary-btn" data-add-item>+ Add item</button><label class="dr-batch-confirm"><input name="alreadyAcknowledged" type="checkbox" checked><span>Already acknowledged</span></label><label class="dr-batch-confirm"><input name="reviewed" type="checkbox"><span>I checked the image and details. This receipt belongs to ${escapeHTML(CLINICS[clinic].name)}.</span></label><button type="button" class="secondary-btn" data-skip>Skip this receipt</button>`;
      card.querySelector(".dr-batch-fields").append(form);
      for (const key of ["drNumber", "date"]) {
        const input = form.querySelector(`[name="${key}"]`);
        input.value = entry.draft[key];
        input.oninput = () => { entry.draft[key] = input.value; editable(entry, card); };
      }
      form.querySelector('[name="alreadyAcknowledged"]').onchange = event => { entry.alreadyAcknowledged = event.target.checked; editable(entry, card); };
      entry.draft.items.forEach(item => itemRow(entry, card, item));
      form.querySelector("[data-add-item]").onclick = () => {
        const item = { vaccine: "", quantity: "" };
        entry.draft.items.push(item);
        itemRow(entry, card, item);
        editable(entry, card);
      };
      form.querySelector('[name="reviewed"]').onchange = event => {
        entry.reviewed = event.target.checked;
        try { if (entry.reviewed) DrBatch.validate(entry, clinic); }
        catch (error) { entry.reviewed = false; event.target.checked = false; card.querySelector(".dr-batch-card-message").textContent = error.message; }
        card.querySelector(".dr-batch-badge").textContent = entry.reviewed ? "Reviewed" : "Review required";
        stats();
      };
      form.querySelector("[data-skip]").onclick = () => {
        entry.status = "skipped";
        entry.message = "Skipped by you. This receipt will not be saved.";
        markCard(entry);
        stats();
      };
    }
    updatePosition();
    el("drBatchSlides").scrollLeft = 0;
  }

  function markCard(entry) {
    entry.card.querySelector(".dr-batch-card-message").textContent = entry.message;
    entry.card.querySelector(".dr-batch-badge").textContent = entry.status === "ready" ? "Needs attention" : entry.status;
    if (entry.status !== "ready") entry.card.querySelectorAll("input,button").forEach(control => { control.disabled = true; });
  }

  function updatePosition() {
    el("drBatchPosition").textContent = `${position + 1} / ${entries.length}`;
    el("drBatchPrevious").disabled = position === 0;
    el("drBatchNext").disabled = position >= entries.length - 1;
  }
  function move(delta) {
    position = Math.max(0, Math.min(entries.length - 1, position + delta));
    el("drBatchSlides").scrollTo({ left: el("drBatchSlides").children[position].offsetLeft - el("drBatchSlides").children[0].offsetLeft, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    updatePosition();
  }
  el("drBatchPrevious").onclick = () => move(-1);
  el("drBatchNext").onclick = () => move(1);
  el("drBatchSlides").onscroll = () => {
    const slides = [...el("drBatchSlides").children];
    if (!slides.length) return;
    position = slides.reduce((best, slide, index) => Math.abs(slide.getBoundingClientRect().left - el("drBatchSlides").getBoundingClientRect().left) < Math.abs(slides[best].getBoundingClientRect().left - el("drBatchSlides").getBoundingClientRect().left) ? index : best, 0);
    updatePosition();
  };
  el("drBatchSlides").onkeydown = event => {
    if (event.target !== el("drBatchSlides")) return;
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1); }
  };
  el("drBatchStop").onclick = () => { controller?.abort(); el("drBatchStop").disabled = true; };

  el("drBatchSave").onclick = async () => {
    if (saving || controller || state.clinic !== clinic) return;
    const selected = entries.filter(entry => entry.status === "ready" && entry.reviewed);
    if (!selected.length) return;
    saving = true;
    el("drBatchClose").disabled = true;
    dialog.querySelectorAll("#drBatchSlides input, #drBatchSlides button").forEach(control => { control.disabled = true; });
    stats();
    let saved = 0;
    for (const entry of entries) entry.clinicName = CLINICS[clinic].name;
    const knownDrs = clinicRecords.dr.map(row => ({ clinic_id: row.clinic_id, dr_number: row.dr_number }));
    try {
      for (const [index, entry] of selected.entries()) {
        el("drBatchMessage").textContent = `Saving ${index + 1} of ${selected.length}: ${entry.file.name}`;
        try {
          await DrBatch.saveReceipt(entry, clinic, db, () => crypto.randomUUID(), knownDrs);
          if (entry.status === "saved") { saved++; refreshNeeded = true; }
        } catch (error) {
          entry.message = `Could not save: ${error.message}. Review before retrying.`;
          entry.reviewed = false;
          entry.card.querySelector('[name="reviewed"]').checked = false;
        }
        markCard(entry);
        stats();
      }
      el("drBatchMessage").textContent = `${saved} receipt(s) saved with their images. ${entries.filter(entry => entry.status === "ready").length} still need review. Saved and skipped receipts will not be submitted again.`;
    } finally {
      saving = false;
      el("drBatchClose").disabled = false;
      for (const entry of entries.filter(entry => entry.status === "ready")) entry.card.querySelectorAll("input,button").forEach(control => { control.disabled = false; });
      stats();
    }
  };

  async function close() {
    if (saving) return;
    if ((controller || entries.some(entry => entry.status === "ready")) && !window.confirm("Close this batch? Unsaved receipts will be discarded.")) return;
    controller?.abort();
    dialog.close();
  }
  el("drBatchClose").onclick = close;
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("close", () => {
    entries.forEach(entry => { if (entry.url) URL.revokeObjectURL(entry.url); });
    if (refreshNeeded) {
      refreshNeeded = false;
      Promise.allSettled([loadClinicRecordsPage("dr"), refreshDrNotifications()]).then(results => {
        if (results.some(result => result.status === "rejected")) showError(new Error("Receipts were saved. Refresh the DR list to see the latest records."));
      });
    }
  });
})();
