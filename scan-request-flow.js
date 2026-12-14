const guidedScans = new Map();
const guidedLines = new Map();
let guidedRequest;
let guidedBusy = false;
const guidedDialog = $("guidedItems");

async function initializeGuidedScan() {
  $("guidedScan").hidden = false;
  const { data, error } = await db.from("departments").select("id,name")
    .eq("clinic_id", clinicConfig().requestClinicId).order("name");
  if (error) {
    $("guidedPageMessage").textContent = databaseFailureMessage(error);
    return;
  }
  $("guidedDepartment").replaceChildren(new Option("Choose a department", ""),
    ...data.map((department) => new Option(department.name, department.id)));
  $("guidedDepartment").disabled = !data.length;
  $("guidedStart").disabled = !data.length;
  if (!data.length) $("guidedPageMessage").textContent = "No departments are set up for this clinic.";
}

function renderGuidedScans() {
  $("guidedEmpty").hidden = guidedLines.size > 0;
  const list = $("guidedItemList");
  list.replaceChildren(...[...guidedLines.values()].map((line) => {
    const row = document.createElement("li");
    const amount = document.createElement("strong");
    amount.textContent = `${bundleQuantityText(line.quantity)} ${line.unit}`;
    row.append(line.name, amount);
    return row;
  }));
  $("guidedNext").disabled = guidedBusy;
  $("guidedNext").textContent = guidedLines.size ? "Scan another item" : "Open camera";
  $("guidedAddCode").disabled = guidedBusy;
  $("guidedFinish").disabled = guidedBusy || !guidedLines.size;
  $("guidedClose").disabled = guidedBusy;
}

async function recordGuidedScan(code) {
  const match = bundleLabelPattern.exec(code.trim());
  const clinic = clinicConfig();
  if (!match || match[1] !== clinic.requestClinicId) {
    throw new Error("Scan a bundle QR label from this clinic.");
  }
  const [, , id, size] = match;
  const { data, error } = await db.from("scanner_catalog").select("description,unit,ending_quantity").eq("clinic_id", clinic.id)
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("This item is no longer in the clinic inventory.");
  const quantity = (guidedLines.get(id)?.quantity ?? 0n) + scaledBundleQuantity(size);
  const balance = scaledBundleQuantity(data.ending_quantity ?? 0);
  if (quantity > balance) throw new Error(`Only ${data.ending_quantity ?? 0} ${data.unit || ""} available for ${data.description || "this item"}.`);

  const name = data.description || "Unnamed item";
  const unit = data.unit || "";
  guidedLines.set(id, { name, unit, quantity });
  guidedScans.set(code.trim(), (guidedScans.get(code.trim()) || 0) + 1);
  const badge = document.createElement("strong");
  badge.className = "bundle-scan-deduction";
  badge.textContent = `−${size} ${unit}`;
  $("guidedMessage").replaceChildren(badge, ` ${name} · ${bundleQuantityText(balance - quantity)} ${unit} left after release`);
}

async function withGuidedScan(operation) {
  if (guidedBusy || !guidedRequest) return;
  guidedBusy = true;
  renderGuidedScans();
  try {
    await operation();
  } catch (error) {
    $("guidedMessage").textContent = databaseFailureMessage(error);
  } finally {
    guidedBusy = false;
    renderGuidedScans();
  }
}

async function scanWithGuidedCamera() {
  if (!window.Html5Qrcode || !window.isSecureContext) {
    throw new Error("Camera scanning requires HTTPS or localhost. You can also use a handheld QR scanner.");
  }
  const scanner = new Html5Qrcode("guidedCameraView", { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
  $("guidedMessage").textContent = "Point the camera at an item’s bundle QR label.";
  let read;
  const scanned = new Promise((resolve) => { read = resolve; });
  const stopButton = $("guidedStopCamera");
  guidedDialog.dataset.cameraActive = "";
  stopButton.hidden = false;
  stopButton.onclick = () => read(null);
  stopButton.focus();
  try {
    await scanner.start({ facingMode: "environment" }, { fps: 10 }, read);
    const code = await scanned;
    await scanner.stop();
    scanner.clear();
    if (code) await recordGuidedScan(code);
    else $("guidedMessage").textContent = "Camera closed.";
  } catch (error) {
    throw typeof error === "string" ? new Error(error) : error;
  } finally {
    stopButton.hidden = true;
    stopButton.onclick = null;
    delete guidedDialog.dataset.cameraActive;
    if (guidedDialog.open) $("guidedDialogTitle").focus();
  }
}

$("guidedRequester").addEventListener("submit", (event) => {
  event.preventDefault();
  const requester = $("guidedName").value.trim();
  if (!requester) {
    $("guidedPageMessage").textContent = "Enter the requester’s name.";
    $("guidedName").focus();
    return;
  }
  if (!guidedRequest) guidedRequest = { reference: createReference() };
  guidedRequest.requester = requester;
  guidedRequest.department = $("guidedDepartment").value;
  $("guidedPageMessage").textContent = "";
  guidedDialog.showModal();
  withGuidedScan(scanWithGuidedCamera);
});

$("guidedClose").addEventListener("click", () => guidedDialog.close());
guidedDialog.addEventListener("cancel", (event) => {
  if (!guidedBusy) return;
  event.preventDefault();
  if (!$("guidedStopCamera").hidden) $("guidedStopCamera").click();
});

$("guidedNext").addEventListener("click", () => withGuidedScan(scanWithGuidedCamera));
$("guidedManualScan").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("guidedCode");
  withGuidedScan(async () => {
    await recordGuidedScan(input.value);
    input.value = "";
    input.focus();
  });
});

$("guidedFinish").addEventListener("click", () => withGuidedScan(async () => {
  const department = $("guidedDepartment");
  const name = $("guidedName");
  const start = $("guidedStart");
  if (!guidedLines.size) return;
  const { department: departmentId, requester, reference } = guidedRequest;
  department.disabled = name.disabled = start.disabled = true;
  $("guidedMessage").textContent = "Saving the request and releasing stock…";
  try {
    const { error } = await db.rpc("create_scanned_request", {
      p_clinic: clinicConfig().requestClinicId,
      p_department: departmentId,
      p_requester: requester,
      p_reference: reference,
      p_scans: Object.fromEntries(guidedScans)
    });
    if (error) throw error;
    $("guidedPageMessage").textContent = `Request ${reference} saved and released.`;
    guidedDialog.close();
    start.hidden = true;
    $("guidedReset").hidden = false;
    // Render the submitted lines without granting the public scanner access to request history.
    const receipt = $("receiptPrintArea");
    receipt.classList.remove("audit-print");
    receipt.innerHTML = thermalRequestReceiptHTML({
      clinic_id: clinicConfig().requestClinicId, reference_number: reference,
      requester_name: requester, departments: { name: department.selectedOptions[0].textContent },
      created_at: new Date().toISOString()
    }, Array.from(guidedLines.values(), line => ({
      item_name: line.name, unit: line.unit, requested_quantity: bundleQuantityText(line.quantity)
    })));
    receipt.dataset.imageFilename = "request-" + reference;
    $("receiptModal").hidden = false;
  } catch (error) {
    department.disabled = name.disabled = start.disabled = false;
    throw error;
  }
}));

$("guidedReset").addEventListener("click", () => {
  guidedRequest = null;
  guidedScans.clear();
  guidedLines.clear();
  $("guidedRequester").reset();
  $("guidedDepartment").disabled = $("guidedName").disabled = $("guidedStart").disabled = false;
  $("guidedStart").hidden = false;
  $("guidedReset").hidden = true;
  $("guidedMessage").textContent = "";
  $("guidedPageMessage").textContent = "";
  $("guidedDepartment").focus();
});
