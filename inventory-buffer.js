"use strict";
const bufferState = { requests: [], selected: null };

async function loadBufferRequests() {
  $("bufferMessage").textContent = "Loading buffer requests...";
  try {
    bufferState.requests = await fetchClinicRows("inventory_buffer_requests", "*", "id");
    renderBufferRequests();
    $("bufferMessage").textContent = "";
  } catch (error) { $("bufferMessage").textContent = databaseFailureMessage(error); }
}
function renderBufferRequests() {
  const month = $("bufferFilterMonth").value;
  $("bufferCards").innerHTML = bufferState.requests.filter((row) => !month || row.request_month.slice(0,7) === month).slice().reverse().map((row) => `<article class="report-item-card receipt-record-card"><strong>Buffer #${row.id} · ${escapeHTML(row.request_month.slice(0,7))}</strong><span>${row.status === "completed" ? "Completed" : "Pending"}</span><ul>${row.items.map((item) => `<li>${escapeHTML(item.name)} — ${formatQuantity(item.quantity)} ${escapeHTML(item.unit)}</li>`).join("")}</ul>${row.status === "pending" ? `<button class="primary-btn" type="button" data-approve-buffer="${row.id}">Approve / Attach photo</button>` : `<button class="secondary-btn" type="button" data-buffer-proof="${row.id}">View approval photo</button>`}</article>`).join("") || "No buffer requests for this month.";
}
function addBufferLine() {
  const row = document.createElement("div");
  row.className = "buffer-line";
  row.innerHTML = `<label>Category<input name="category" list="bufferCategories" maxlength="200" required></label><label>Item<select name="stock"><option value="">+ New item</option></select></label><label>Item name<input name="name" maxlength="200" required></label><label>Unit<input name="unit" maxlength="40" placeholder="e.g. PIECE" required></label><label>Quantity<input name="quantity" type="number" min="1" step="1" required></label><button type="button" class="secondary-btn">Remove</button>`;
  const category = row.querySelector('[name="category"]');
  const select = row.querySelector('[name="stock"]');
  const name = row.querySelector('[name="name"]');
  const unit = row.querySelector('[name="unit"]');
  category.addEventListener("input", () => {
    select.innerHTML = '<option value="">+ New item</option>' + clinicRecords.inventory.filter((item) => item.category === category.value).map((item) => `<option value="${item.id}">${escapeHTML(item.name)} (${escapeHTML(item.unit)})</option>`).join("");
    name.readOnly = false; unit.readOnly = false; name.value = ""; unit.value = "";
  });
  select.addEventListener("change", () => {
    const item = clinicRecords.inventory.find((entry) => String(entry.id) === select.value);
    name.value = item?.name || ""; unit.value = item?.unit || "";
    name.readOnly = !!item; unit.readOnly = !!item;
  });
  row.querySelector("button").addEventListener("click", () => { if ($("bufferLines").children.length > 1) row.remove(); });
  $("bufferLines").appendChild(row);
}
$("addBufferRequest").addEventListener("click", () => {
  $("bufferForm").reset();
  $("bufferMonth").value = $("bufferFilterMonth").value || analyticsMonthKey(new Date());
  $("bufferCategories").innerHTML = [...new Set(clinicRecords.inventory.map((item) => item.category))].sort().map((name) => `<option value="${escapeHTML(name)}"></option>`).join("");
  $("bufferLines").replaceChildren(); addBufferLine();
  $("bufferFormMessage").textContent = "";
  $("bufferDialog").showModal();
});
$("addBufferLine").addEventListener("click", addBufferLine);
$("closeBuffer").addEventListener("click", () => $("bufferDialog").close());
$("closeBufferApproval").addEventListener("click", () => $("bufferApprovalDialog").close());
$("bufferFilterMonth").addEventListener("change", renderBufferRequests);
$("bufferForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("saveBuffer").disabled = true;
  try {
    const items = [...$("bufferLines").children].map((row) => {
      const value = (field) => row.querySelector(`[name="${field}"]`).value.trim();
      return { stock_id: value("stock") ? Number(value("stock")) : null, category: value("category"), name: value("name"), unit: value("unit"), quantity: Number(value("quantity")) };
    });
    if (!items.length || items.some((item) => !item.name || !item.category || !item.unit || !Number.isSafeInteger(item.quantity) || item.quantity <= 0)) throw new Error("Enter category, item, unit and a positive whole quantity for every line.");
    const { error } = await db.from("inventory_buffer_requests").insert({ clinic_id: clinicConfig().requestClinicId, request_month: `${$("bufferMonth").value}-01`, items });
    if (error) throw error;
    $("bufferFilterMonth").value = $("bufferMonth").value;
    $("bufferDialog").close();
    await loadBufferRequests();
  } catch (error) { $("bufferFormMessage").textContent = databaseFailureMessage(error); }
  finally { $("saveBuffer").disabled = false; }
});
$("bufferCards").addEventListener("click", async (event) => {
  const approve = event.target.closest("[data-approve-buffer]");
  const proof = event.target.closest("[data-buffer-proof]");
  if (approve) {
    bufferState.selected = bufferState.requests.find((row) => row.id === Number(approve.dataset.approveBuffer));
    if (!bufferState.selected) return;
    $("bufferApprovalForm").reset(); $("bufferApprovalMessage").textContent = "";
    $("bufferApprovalItems").innerHTML = `<p>Buffer #${bufferState.selected.id} · ${escapeHTML(bufferState.selected.request_month.slice(0,7))}</p><ul>${bufferState.selected.items.map((item) => `<li>${escapeHTML(item.name)} — ${formatQuantity(item.quantity)} ${escapeHTML(item.unit)}</li>`).join("")}</ul>`;
    $("bufferApprovalDialog").showModal();
  } else if (proof) {
    const record = bufferState.requests.find((row) => row.id === Number(proof.dataset.bufferProof));
    try {
      const { data, error } = await db.storage.from("buffer-proof").createSignedUrl(record.proof_path, 300);
      if (error) throw error;
      const link = document.createElement("a"); link.href = data.signedUrl; link.target = "_blank"; link.rel = "noopener"; link.click();
    } catch (error) { $("bufferMessage").textContent = databaseFailureMessage(error); }
  }
});
$("bufferApprovalForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const record = bufferState.selected;
  if (!record) return;
  const file = $("bufferPhoto").files[0];
  if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) { $("bufferApprovalMessage").textContent = "Attach a JPG, PNG or WebP photo up to 10 MB."; return; }
  if (!confirm("Approve this request and add its quantities to inventory?")) return;
  $("completeBuffer").disabled = true; $("closeBufferApproval").disabled = true;
  // Do not delete evidence after an uncertain network result: the transaction may have committed.
  try {
    const extension = { "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp" }[file.type];
    const path = `${record.clinic_id}/${crypto.randomUUID()}.${extension}`;
    const upload = await db.storage.from("buffer-proof").upload(path, file, { contentType: file.type });
    if (upload.error) throw upload.error;
    const { error } = await db.rpc("complete_inventory_buffer", { p_request_id: record.id, p_proof_path: path });
    if (error) throw error;
    $("bufferApprovalDialog").close();
    await loadClinicRecordsPage("inventory");
  } catch (error) { $("bufferApprovalMessage").textContent = `${databaseFailureMessage(error)} Refresh the request list before retrying if the connection was interrupted.`; }
  finally { $("completeBuffer").disabled = false; $("closeBufferApproval").disabled = false; }
});
$("bufferFilterMonth").value = analyticsMonthKey(new Date());
