const bundleLabelDialog = $("bundleLabelDialog");
const categoryLabelsDialog = $("categoryLabelsDialog");
const bundleReleaseDialog = $("bundleReleaseDialog");
const bundleLabelPattern = /^stockdic:([a-f0-9-]{36}):([1-9][0-9]{0,18}):([1-9][0-9]{0,14}(?:\.[0-9]{0,14}[1-9])?|0\.[0-9]{0,14}[1-9])$/;
const bundleQuantityScale = 10n ** 15n;
let bundleLabel;
let categoryLabelItems = [];
const bundleSizes = new Map();
let bundleRelease;
let cameraSession;
let releasingBundles = false;

function scaledBundleQuantity(value) {
  const [decimal, exponent = "0"] = String(value).toLowerCase().split("e");
  const [whole, fraction = ""] = decimal.split(".");
  const shift = 15 + Number(exponent) - fraction.length;
  if (shift < 0) throw new Error("Bundle quantities support up to 15 decimal places.");
  return BigInt(whole + fraction) * 10n ** BigInt(shift);
}

function bundleQuantityText(quantity) {
  const whole = quantity / bundleQuantityScale;
  const fraction = String(quantity % bundleQuantityScale).padStart(15, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function bundleSizeKey(clinic, item) {
  return `${clinic.requestClinicId}:${item.id}`;
}

$("inventoryList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-bundle-item]");
  if (!button) return;
  const item = clinicRecords.inventory.find((row) => String(row.id) === button.dataset.bundleItem);
  if (!item) return;
  bundleLabel = { item, clinic: clinicConfig() };
  $("bundleLabelItem").textContent = item.name;
  $("bundleSize").value = bundleSizes.get(bundleSizeKey(bundleLabel.clinic, item)) || "1";
  $("bundleLabelMessage").textContent = "";
  bundleLabelDialog.showModal();
});

$("closeBundleLabel").addEventListener("click", () => bundleLabelDialog.close());
$("bundleLabelForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const { item, clinic } = bundleLabel;
  try {
    const label = prepareBundleLabel(clinic, item, $("bundleSize").value);
    showBundleLabels(clinic, [label], `bundle-${clinic.requestClinicId}-${item.id}-${label.size}`);
    bundleLabelDialog.close();
  } catch (error) {
    $("bundleLabelMessage").textContent = error.message;
  }
});

function prepareBundleLabel(clinic, item, value) {
  const size = bundleQuantityText(scaledBundleQuantity(value));
  const code = `stockdic:${clinic.requestClinicId}:${item.id}:${size}`;
  if (!bundleLabelPattern.test(code)) {
    throw new Error(`Enter a valid bundle size for ${item.name}.`);
  }
  return { item, size, code };
}

function showBundleLabels(clinic, labels, filename) {
  if (!window.QRCode) throw new Error("The QR generator did not load. Check your connection and reload.");
  const preview = $("receiptPrintArea");
  preview.classList.add("audit-print");
  preview.innerHTML = labels.map(({ item, size }) => `
    <section class="bundle-label">
      <div class="receipt-title">${escapeHTML(clinic.name)}<br>${escapeHTML(item.name)}</div>
      <div>${escapeHTML(item.code)}</div>
      <strong>${size} ${escapeHTML(item.unit)} per scan</strong>
      <div class="bundle-label-code" role="img" aria-label="Bundle QR code"></div>
    </section>`).join("");
  preview.querySelectorAll(".bundle-label-code").forEach((element, index) => {
    new QRCode(element, { text: labels[index].code, width: 160, height: 160 });
  });
  for (const { item, size } of labels) bundleSizes.set(bundleSizeKey(clinic, item), size);
  preview.dataset.imageFilename = filename;
  $("receiptModal").hidden = false;
}

$("openCategoryLabels").addEventListener("click", () => {
  const categories = [...new Set(clinicRecords.inventory.map((item) => item.category))]
    .sort((first, second) => first.localeCompare(second));
  $("bundleCategory").replaceChildren(
    new Option("Select category", ""),
    ...categories.map((category) => new Option(category, category))
  );
  renderCategoryBundleItems();
  categoryLabelsDialog.showModal();
});

$("closeCategoryLabels").addEventListener("click", () => categoryLabelsDialog.close());
$("bundleCategory").addEventListener("change", renderCategoryBundleItems);

function renderCategoryBundleItems() {
  const category = $("bundleCategory").value;
  const clinic = clinicConfig();
  categoryLabelItems = clinicRecords.inventory.filter((item) => item.category === category);
  $("categoryBundleItems").innerHTML = categoryLabelItems.map((item) => `
    <label class="category-bundle-item">
      <span>${escapeHTML(item.name)}${item.code ? ` · ${escapeHTML(item.code)}` : ""}</span>
      <span>${escapeHTML(item.unit)} per scan</span>
      <input type="number" min="0.000000000000001" max="999999999999999" step="any" required
        value="${bundleSizes.get(bundleSizeKey(clinic, item)) || "1"}">
    </label>`).join("");
  $("previewCategoryLabels").disabled = !categoryLabelItems.length;
  $("categoryLabelsMessage").textContent = clinicRecords.inventory.length ? "" : "No inventory items are available.";
}

$("categoryLabelsForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!categoryLabelItems.length) return;
  const clinic = clinicConfig();
  const inputs = $("categoryBundleItems").querySelectorAll("input");
  const category = $("bundleCategory").value.replace(/[<>:"/\\|?*]/g, "-");
  try {
    const labels = categoryLabelItems.map((item, index) => prepareBundleLabel(clinic, item, inputs[index].value));
    showBundleLabels(clinic, labels, `bundle-labels-${clinic.requestClinicId}-${category}`);
    categoryLabelsDialog.close();
  } catch (error) {
    $("categoryLabelsMessage").textContent = error.message;
  }
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-release-request]");
  if (!button || button.disabled || releasingBundles) return;
  button.disabled = true;
  const id = button.dataset.releaseRequest;
  const clinic = clinicConfig().requestClinicId;
  try {
    const [request, items] = await Promise.all([
      db.from("department_requests").select("id").eq("id", id)
        .eq("clinic_id", clinic).eq("status", "pending").maybeSingle(),
      db.from("request_items").select("branch_stock_id,requested_quantity,unit").eq("request_id", id)
    ]);
    if (request.error || items.error) throw request.error || items.error;
    if (!request.data) throw new Error("This request is no longer pending.");
    if (clinicConfig().requestClinicId !== clinic || bundleReleaseDialog.open) return;
    if (!items.data.length || items.data.some((item) => !item.branch_stock_id || !(Number(item.requested_quantity) > 0))) {
      throw new Error("Every request line needs a clinic inventory item and a positive quantity.");
    }
    const lines = new Map();
    for (const item of items.data) {
      const stockId = String(item.branch_stock_id);
      if (!lines.has(stockId)) {
        const stock = state.stock.find((row) => String(row.id) === stockId);
        const requestLine = state.analytics.find((row) =>
          String(row.request_id) === id && String(row.stock_item_id) === stockId
        );
        lines.set(stockId, {
          name: stock?.name || requestLine?.item_name || `Stock item #${stockId}`,
          unit: item.unit || stock?.unit || "",
          requested: 0n,
          scanned: 0n
        });
      }
      lines.get(stockId).requested += scaledBundleQuantity(item.requested_quantity);
    }
    bundleRelease = { id, clinic, lines, scans: {} };
    $("bundleScanForm").reset();
    $("bundleReleaseMessage").textContent = "";
    renderBundleRelease();
    bundleReleaseDialog.showModal();
  } catch (error) {
    alert(databaseFailureMessage(error));
  } finally {
    button.disabled = false;
  }
});

function renderBundleRelease() {
  const lines = [...bundleRelease.lines.values()];
  $("bundleReleaseItems").replaceChildren(...lines.map((line) => {
    const item = document.createElement("li");
    const remaining = document.createElement("strong");
    remaining.textContent = `${bundleQuantityText(line.requested - line.scanned)} ${line.unit} remaining`;
    item.append(line.name, remaining);
    return item;
  }));
  $("confirmBundleRelease").disabled = releasingBundles || lines.some((line) => line.scanned !== line.requested);
}

function addBundleScan(code) {
  if (!bundleReleaseDialog.open || releasingBundles) return;
  const message = $("bundleReleaseMessage");
  const match = bundleLabelPattern.exec(code);
  if (!match || match[1] !== bundleRelease.clinic) {
    message.textContent = "Scan a Stockdic bundle QR label from this clinic.";
    return;
  }
  const line = bundleRelease.lines.get(match[2]);
  const size = scaledBundleQuantity(match[3]);
  if (!line) {
    message.textContent = "This item is not on the request.";
    return;
  }
  if (size > line.requested - line.scanned) {
    message.textContent = `This bundle exceeds the remaining quantity for ${line.name}.`;
    return;
  }
  line.scanned += size;
  bundleRelease.scans[code] = (bundleRelease.scans[code] || 0) + 1;
  const deduction = document.createElement("strong");
  deduction.className = "bundle-scan-deduction";
  deduction.textContent = `−${match[3]} ${line.unit}`;
  const remaining = bundleQuantityText(line.requested - line.scanned);
  message.replaceChildren(deduction, ` ${line.name} · ${remaining} ${line.unit} remaining`);
  renderBundleRelease();
}

$("bundleScanForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("bundleScanInput");
  addBundleScan(input.value.trim());
  input.value = "";
  input.focus();
});

$("resetBundleScans").addEventListener("click", () => {
  if (releasingBundles) return;
  bundleRelease.scans = {};
  for (const line of bundleRelease.lines.values()) line.scanned = 0n;
  $("bundleReleaseMessage").textContent = "Scans cleared.";
  renderBundleRelease();
});

async function stopBundleCamera(session) {
  if (cameraSession !== session || session.stopping) return;
  session.stopping = true;
  try {
    await session.started;
    await session.scanner.stop();
    session.scanner.clear();
  } catch (error) {
    if (bundleReleaseDialog.open) $("bundleReleaseMessage").textContent = "Camera unavailable. You can use a handheld QR scanner.";
  } finally {
    cameraSession = null;
    $("bundleCamera").disabled = releasingBundles;
  }
}

$("bundleCamera").addEventListener("click", async () => {
  const message = $("bundleReleaseMessage");
  if (!window.Html5Qrcode || !window.isSecureContext) {
    message.textContent = "Camera scanning requires HTTPS or localhost. You can use a handheld QR scanner.";
    return;
  }
  if (cameraSession || releasingBundles) return;
  $("bundleCamera").disabled = true;
  const scanner = new Html5Qrcode("bundleCameraView", { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
  const session = { scanner, stopping: false, started: null };
  cameraSession = session;
  session.started = Promise.resolve().then(() => scanner.start({ facingMode: "environment" }, { fps: 10 }, (code) => {
    if (session.stopping) return;
    stopBundleCamera(session);
    addBundleScan(code);
  }));
  try {
    await session.started;
  } catch {
    await stopBundleCamera(session);
  }
});

$("closeBundleRelease").addEventListener("click", () => bundleReleaseDialog.close());
bundleReleaseDialog.addEventListener("cancel", (event) => {
  if (releasingBundles) event.preventDefault();
});
bundleReleaseDialog.addEventListener("close", () => {
  if (cameraSession) stopBundleCamera(cameraSession);
});

$("confirmBundleRelease").addEventListener("click", async () => {
  const confirm = $("confirmBundleRelease");
  if (confirm.disabled) return;
  releasingBundles = true;
  $("closeBundleRelease").disabled = true;
  $("bundleCamera").disabled = true;
  confirm.disabled = true;
  if (cameraSession) stopBundleCamera(cameraSession);
  const { id, clinic, scans } = bundleRelease;
  $("bundleReleaseMessage").textContent = "Releasing stock…";
  try {
    const { data, error } = await db.from("department_requests")
      .update({ status: "approved", approved_at: new Date().toISOString(), release_bundle_scans: scans })
      .eq("id", id).eq("clinic_id", clinic).eq("status", "pending").select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("This request is no longer pending or you cannot release it.");
    bundleReleaseDialog.close();
    await openRequestReceipt(id);
    if (scanReleaseEntry) await loadAnalytics();
    else await Promise.all([loadStock(), loadAnalytics()]);
  } catch (error) {
    if (bundleReleaseDialog.open) $("bundleReleaseMessage").textContent = databaseFailureMessage(error);
    else alert(`Stock was released. Open the receipt from request history. ${databaseFailureMessage(error)}`);
  } finally {
    releasingBundles = false;
    $("closeBundleRelease").disabled = false;
    $("bundleCamera").disabled = Boolean(cameraSession);
    renderBundleRelease();
  }
});
