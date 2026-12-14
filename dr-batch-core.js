"use strict";

window.DrBatch = (() => {
  const types = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  const fileError = file => !types[file.type] ? "Choose a JPG, PNG or WebP image."
    : file.size > 10 * 1024 * 1024 ? "Image exceeds 10 MB." : "";

  async function scanQueue(entries, clinic, read, signal, update) {
    for (const entry of entries) {
      if (signal.aborted) break;
      const invalid = fileError(entry.file);
      if (invalid) {
        entry.status = "skipped";
        entry.message = invalid;
        update(entry);
        continue;
      }
      entry.status = "scanning";
      update(entry);
      try {
        const parsed = await read(entry.file, signal);
        if (signal.aborted) break;
        const destination = DrParser.clinicFor(parsed.deliveredTo);
        entry.destination = destination;
        entry.parsed = parsed;
        if (destination && destination !== clinic) {
          entry.status = "skipped";
          entry.message = `Receipt belongs to ${parsed.deliveredTo}; skipped for this clinic.`;
        } else {
          entry.status = "ready";
          entry.message = parsed.parseError || !destination
            ? "Check the image and complete missing details. Confirm the clinic before saving."
            : "Check every extracted detail against the image before saving.";
        }
      } catch (error) {
        if (signal.aborted) break;
        entry.status = "ready";
        entry.message = `Could not scan: ${error.message}. Enter details from the image.`;
      }
      update(entry);
    }
    for (const entry of entries) {
      if (entry.status === "waiting" || entry.status === "scanning") {
        entry.status = "skipped";
        entry.message = "Scan cancelled.";
        update(entry);
      }
    }
  }

  function validate(entry, clinic) {
    if (entry.status !== "ready") throw new Error("This receipt is not available to save.");
    if (entry.destination && entry.destination !== clinic) throw new Error("Receipt is for another clinic.");
    if (fileError(entry.file)) throw new Error(fileError(entry.file));
    if (!entry.reviewed) throw new Error("Check the image and confirm this receipt belongs to this clinic.");
    const draft = entry.draft;
    if (!draft?.drNumber?.trim() || draft.drNumber.trim().length > 100) throw new Error("Enter a DR number (up to 100 characters).");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || Number.isNaN(Date.parse(draft.date)) || new Date(draft.date).toISOString().slice(0, 10) !== draft.date) throw new Error("Enter a valid delivery date.");
    if (!draft.items.length || draft.items.some(item => !item.vaccine.trim() || item.vaccine.trim().length > 200 || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1)) throw new Error("Enter an item description and a positive whole quantity for every row.");
    return {
      dr_number: draft.drNumber.trim(), record_date: draft.date,
      items: draft.items.map(item => ({ vaccine: item.vaccine.trim(), quantity: Number(item.quantity), unit: item.unit || "", delivered_to: entry.parsed?.deliveredTo || entry.clinicName || "" }))
    };
  }

  async function saveReceipt(entry, clinic, client, uuid, knownRows = []) {
    const clinicId = clinic;
    const number = entry.draft?.drNumber?.trim().toUpperCase();
    const isDuplicate = rows => rows.some(row => row.clinic_id === clinicId && row.dr_number?.trim().toUpperCase() === number);
    const skip = () => {
      entry.status = "skipped";
      entry.message = "This DR number already exists in this clinic; skipped. Nothing uploaded or saved.";
    };
    if (entry.status === "ready" && number && isDuplicate(knownRows)) { skip(); return; }
    const values = validate(entry, clinic);
    const { data: existing, error: lookupError } = await client.from("vaccine_dr_requests")
      .select("id,dr_number").eq("clinic_id", clinicId).ilike("dr_number", values.dr_number.replace(/[\\%_]/g, "\\$&"));
    if (lookupError) throw lookupError;
    if (existing?.some(row => row.dr_number?.trim().toUpperCase() === values.dr_number.toUpperCase())) {
      skip();
      return;
    }
    const path = `${clinicId}/${uuid()}.${types[entry.file.type]}`;
    const bucket = client.storage.from("clinic-dr");
    const { error: uploadError } = await bucket.upload(path, entry.file, { contentType: entry.file.type, upsert: false });
    if (uploadError) throw uploadError;
    try {
      const { data, error } = await client.from("vaccine_dr_requests").insert({
        ...values, clinic_id: clinicId, source: "old_dr", dr_path: path,
        acknowledged_at: entry.alreadyAcknowledged !== false ? new Date().toISOString() : null
      }).select("id").single();
      if (error || !data) throw error || new Error("Save was not confirmed. Check the receipt list before retrying.");
      entry.status = "saved";
      entry.message = "Saved with its original image.";
      knownRows.push({ clinic_id: clinicId, dr_number: values.dr_number });
    } catch (error) {
      // The existing storage policy permits deleting only unattached images.
      try { await bucket.remove([path]); } catch { /* Preserve the original save error. */ }
      throw error;
    }
  }

  return Object.freeze({ scanQueue, validate, saveReceipt });
})();
