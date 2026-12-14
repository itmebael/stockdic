
"use strict";

/* ==========================================================
   REQUEST ITEM DASHBOARD
   File: request-dashboard.js
   ========================================================== */

/* SUPABASE CONFIGURATION */

const { supabaseUrl: SUPABASE_URL, supabaseAnonKey: SUPABASE_KEY } = window.STOCK_DICTIONARY_CONFIG;

const db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);

/* CLINIC CONFIGURATION */

const CLINICS = Object.create(null);

const dashboardUrlParams = new URLSearchParams(window.location.search);
const linkedClinic = dashboardUrlParams.get("clinic");
const dashboardEntryPage = dashboardUrlParams.get("page");
const scanReleaseEntry = dashboardEntryPage === "scan-release";

/* APPLICATION STATE */

const state = {
  clinic: null,
  page: "dashboard",
  stock: [],
  departments: [],
  requestBox: [],
  requests: [],
  analytics: [],
  vaccineBalances: [],
  vaccineBalanceStatus: "idle",
  vaccineBalanceError: ""
};

let quantityItemId = null;
let pendingRequestReference = null;

const $ = (id) => document.getElementById(id);

function resetRequestDate() {
  $("requestDate").value = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}
resetRequestDate();

function validRequestDate() {
  if ($("requestDate").value && $("requestDate").checkValidity()) return true;
  $("requestDate").reportValidity();
  return false;
}

function clinicConfig() {
  return CLINICS[state.clinic];
}

function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]
  );
}

function toNumber(value) {
  return Number(value ?? 0);
}

function formatQuantity(value) {
  return toNumber(value).toLocaleString("en-PH", {
    maximumFractionDigits: 2
  });
}

function formatDate(value) {
  return new Date(value).toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function showMessage(message, isError = false) {
  const element = $("requestMessage");

  element.textContent = message;

  element.className =
    "form-message " + (isError ? "error" : "success");

  const previewMessage = $("requestPreviewMessage");
  if (previewMessage && !$("requestPreviewModal").hidden) {
    previewMessage.textContent = message;
    previewMessage.className = element.className;
    previewMessage.hidden = !message;
  }
}

function showError(error) {
  console.error(error);

  showMessage(
    databaseFailureMessage(error),
    true
  );
}

function databaseFailureMessage(error) {
  if (
    error instanceof TypeError &&
    /fetch/i.test(error.message || "")
  ) {
    return "Could not reach the database. Check your internet connection and try again.";
  }

  return error?.message || String(error);
}

function normalizeStock(row) {
  return {
    id: row.id,
    code: row.item_id || "",
    name: row.description || "Unnamed Item",
    category: row.category || "Uncategorized",
    unit: row.unit || "",
    balance: toNumber(row.ending_quantity),
    target: row.stock_target == null ? null : Number(row.stock_target),
    reorder: row.reorder_level == null ? null : Number(row.reorder_level),
    price: toNumber(row.unit_price)
  };
}

/* ==========================================================
   NAVIGATION
   ========================================================== */

function navigate(page, refreshStock = true) {

  state.page = page;
  updateSelectedAuditButton();

  document.querySelectorAll(".page").forEach(
    (element) => {
      element.classList.toggle(
        "active",
        element.id === page + "Page"
      );
    }
  );

  document.querySelectorAll(".nav-btn").forEach(
    (button) => {
      if (button.dataset.page === page) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
      button.classList.toggle(
        "active",
        button.dataset.page === page
      );
    }
  );

  const pageTitles = {
    dashboard: "Inventory Dashboard",
    requests: "Request Items",
    analytics: "Analytics & Reports",
    scanRelease: "Scan Request Items",
    configuration: "Configuration",
    audit: "Stock Audit", dr: "DR Receipt", receipts: "Request Receipt", inventory: "Inventory"
  };

  $("pageTitle").textContent =
    pageTitles[page] || "Request Dashboard";

  $("stockSource").hidden = page !== "dashboard";
  $("dashboardSubtitle").textContent = page === "dashboard"
    ? clinicConfig().name : "Stock Request Management System";
  $("sidebar").classList.remove("open");

  if (page === "dashboard") {
    if (refreshStock) loadStock();
    loadDashboard();
  }

  if (page === "requests") {
    loadStock();
    loadDepartments();
  }

  if (page === "analytics") {
    loadAnalytics();
  }

  if (["dr", "receipts", "inventory"].includes(page)) loadClinicRecordsPage(page);

  if (page === "audit") {
    loadStock();
  }
}

document.querySelectorAll(".nav-btn").forEach(
  (button) => {
    button.addEventListener("click", () => {
      navigate(button.dataset.page);
    });
  }
);

$("menuToggle").addEventListener("click", () => {
  if (window.matchMedia("(max-width: 768px)").matches) {
    $("sidebar").classList.toggle("open");
  } else {
    $("appShell").classList.remove("sidebar-collapsed");
  }
});

$("openNewRequest").addEventListener("click", () => {
  navigate("requests");
});

$("backToRequests").addEventListener("click", () => {
  navigate("dashboard");
});

/* ==========================================================
   LOAD CLINIC INVENTORY
   ========================================================== */

async function loadStock() {
  const clinicAtStart = state.clinic;

  const table = clinicConfig().table;

  const allRows = [];

  const pageSize = 1000;

  for (
    let from = 0;
    ;
    from += pageSize
  ) {
    let result;
    try {
      result = await db
        .from(table)
        .select(
          "id,item_id,description,category,unit," +
          "ending_quantity,unit_price,stock_target,reorder_level"
        )
        .eq("clinic_id", clinicAtStart)
        .order("id", {
          ascending: true
        })
        .range(
          from,
          from + pageSize - 1
        );
    } catch (error) {
      stockOverview.failed();
      showError(error);
      return;
    }

    const { data, error } = result;

    if (error) {
      stockOverview.failed();
      showError(error);
      return;
    }

    allRows.push(...data);

    if (data.length < pageSize) {
      break;
    }
  }

  if (state.clinic !== clinicAtStart) {
    return;
  }

  state.stock = allRows.map(normalizeStock);
  stockOverview.render();

  renderStock();
  renderAudit();
}

/* ==========================================================
   ITEM GRID
   ========================================================== */

function renderStock() {
  const search = $("itemSearch")
    .value
    .trim()
    .toLowerCase();

  const selectedCategory =
    $("categorySelect").value;

  const categories = [
    ...new Set(
      state.stock.map(
        (item) => item.category
      )
    )
  ].sort();

  $("categorySelect").innerHTML =
    '<option value="">All categories</option>' +
    categories.map((category) => `
      <option value="${escapeHTML(category)}">
        ${escapeHTML(category)}
      </option>
    `).join("");

  $("categorySelect").value =
    categories.includes(selectedCategory)
      ? selectedCategory
      : "";

  const activeCategory =
    $("categorySelect").value;

  const filtered = state.stock.filter(
    (item) => {
      const categoryMatches =
        !activeCategory ||
        item.category === activeCategory;

      const searchMatches =
        `${item.name} ${item.code}`
          .toLowerCase()
          .includes(search);

      return categoryMatches && searchMatches;
    }
  );

  $("itemCount").textContent =
    `${filtered.length} items`;

  if (!filtered.length) {
    $("itemGrid").innerHTML =
      "<p>No matching items found.</p>";

    return;
  }

  $("itemGrid").innerHTML = filtered.map(
    (item) => `
      <button
        type="button"
        class="item-card"
        data-add-item="${item.id}"
        ${item.balance <= 0 ? "disabled" : ""}
      >
        <span class="item-category">
          ${escapeHTML(item.category)}
        </span>

        <h4>
          ${escapeHTML(item.name)}
        </h4>

        <span class="item-unit">
          ${escapeHTML(item.unit)}
        </span>

        <span class="stock-badge ${
          item.balance <= 0 ? "out" : ""
        }">
          ${
            item.balance <= 0
              ? "OUT OF STOCK"
              : formatQuantity(item.balance) +
                " IN STOCK"
          }
        </span>
      </button>
    `
  ).join("");
}

$("itemGrid").addEventListener(
  "click",
  (event) => {
    const button = event.target.closest(
      "[data-add-item]"
    );

    if (!button) {
      return;
    }

    openQuantityDialog(Number(button.dataset.addItem));
  }
);

$("itemSearch").addEventListener(
  "input",
  renderStock
);

$("categorySelect").addEventListener(
  "change",
  renderStock
);

/* ==========================================================
   LOAD DEPARTMENTS
   ========================================================== */

async function loadDepartments() {
  const clinicAtStart = state.clinic;

  const { data, error } = await db
    .from("departments")
    .select("id,name,clinic_id")
    .eq(
      "clinic_id",
      clinicConfig().requestClinicId
    )
    .order("name");

  if (error) {
    showError(error);
    return;
  }

  if (state.clinic !== clinicAtStart) {
    return;
  }

  state.departments = data;

  $("departmentSelect").innerHTML =
    '<option value="">Select department</option>' +
    data.map((department) => `
      <option value="${department.id}">
        ${escapeHTML(department.name)}
      </option>
    `).join("") +
    '<option value="__add_department__">+ Add department</option>';
}

async function addDepartment() {
  const enteredName = window.prompt("Enter the new department name:");
  const name = enteredName?.trim();
  if (!name) return;
  if (name.length > 120) {
    showMessage("Department names must be 120 characters or fewer.", true);
    return;
  }

  const existing = state.departments.find(
    (department) => department.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase()
  );
  if (existing) {
    $("departmentSelect").value = String(existing.id);
    showMessage("That department already exists for this clinic.");
    return;
  }

  const clinicAtStart = state.clinic;
  const departmentSelect = $("departmentSelect");
  departmentSelect.disabled = true;
  try {
    const { data, error } = await db
      .from("departments")
      .insert({ name, clinic_id: clinicConfig().requestClinicId })
      .select("id,name,clinic_id")
      .single();
    if (error) throw error;
    if (state.clinic !== clinicAtStart) return;

    state.departments = [...state.departments, data].sort((a, b) => a.name.localeCompare(b.name));
    departmentSelect.innerHTML =
      '<option value="">Select department</option>' +
      state.departments.map((department) =>
        '<option value="' + Number(department.id) + '">' + escapeHTML(department.name) + '</option>'
      ).join("") +
      '<option value="__add_department__">+ Add department</option>';
    departmentSelect.value = String(data.id);
    showMessage(data.name + " added to " + clinicConfig().name + ".");
  } catch (error) {
    console.error(error);
    if (error?.code === "23503" && /fk_departments_clinic|clinics/i.test(error?.message || "")) {
      showMessage(
        "The selected clinic is missing from Supabase. Reload the clinic list.",
        true
      );
    } else if (error?.code === "42501" || /row-level security|permission denied/i.test(error?.message || "")) {
      showMessage(
        "Supabase denied department creation for this clinic.",
        true
      );
    } else {
      showMessage(error?.message || "Could not add the department. Please try again.", true);
    }
  } finally {
    departmentSelect.disabled = false;
  }
}

$("departmentSelect").addEventListener("change", () => {
  if ($("departmentSelect").value !== "__add_department__") return;
  $("departmentSelect").value = "";
  addDepartment();
});

/* ==========================================================
   REQUEST BOX
   ========================================================== */

function openQuantityDialog(itemId) {
  const item = state.stock.find((entry) => entry.id === itemId);
  if (!item) return;

  quantityItemId = itemId;
  const existing = state.requestBox.find((entry) => entry.id === itemId);
  $("quantityItemName").textContent = item.name;
  $("quantityItemDetails").textContent =
    `${item.category} · ${item.unit} · ${formatQuantity(item.balance)} available`;
  $("requestQuantity").max = item.balance;
  $("requestQuantity").value = existing?.quantity || 1;
  $("quantityModal").hidden = false;
  $("requestQuantity").focus();
  $("requestQuantity").select();
}

function addToRequestBox(itemId, quantity) {
  const item = state.stock.find(
    (entry) => entry.id === itemId
  );

  if (!item) {
    return;
  }

  const existing = state.requestBox.find(
    (entry) => entry.id === itemId
  );

  const nextQuantity = quantity;

  if (nextQuantity > item.balance) {
    showMessage(
      `Insufficient stock for ${item.name}. ` +
      `Available: ${formatQuantity(item.balance)}.`,
      true
    );

    return;
  }

  if (existing) {
    existing.quantity = nextQuantity;
  } else {
    state.requestBox.push({
      id: item.id,
      quantity
    });
  }

  renderRequestBox();

  animateRequestBox();

  showMessage(
    `${item.name} added to the request box.`
  );
}

function changeRequestQuantity(
  itemId,
  delta
) {
  const entry = state.requestBox.find(
    (item) => item.id === itemId
  );

  const stockItem = state.stock.find(
    (item) => item.id === itemId
  );

  if (!entry || !stockItem) {
    return;
  }

  const nextQuantity =
    entry.quantity + delta;

  if (nextQuantity <= 0) {
    state.requestBox =
      state.requestBox.filter(
        (item) => item.id !== itemId
      );

  } else if (
    nextQuantity > stockItem.balance
  ) {
    showMessage(
      `You cannot request more than ` +
      `${formatQuantity(stockItem.balance)} ` +
      `${stockItem.unit}.`,
      true
    );

    return;

  } else {
    entry.quantity = nextQuantity;
  }

  renderRequestBox();
}

function animateRequestBox() {
  const button = $("toggleRequestBox");
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const source = $("addQuantity").getBoundingClientRect();
    const target = button.getBoundingClientRect();
    const token = document.createElement("span");
    token.className = "box-add-token";
    token.textContent = "+";
    token.setAttribute("aria-hidden", "true");
    token.style.left = `${source.left + source.width / 2}px`;
    token.style.top = `${source.top + source.height / 2}px`;
    document.body.appendChild(token);
    const dx = target.left + target.width / 2 - source.left - source.width / 2;
    const dy = target.top + target.height / 2 - source.top - source.height / 2;
    const flight = token.animate([
      { transform: "translate(-50%, -50%) scale(.6)", opacity: 0 },
      { transform: `translate(calc(-50% + ${dx * .35}px), calc(-50% + ${dy * .35 - 40}px)) scale(1.15)`, opacity: 1, offset: .4 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.35)`, opacity: 0 }
    ], { duration: 650, easing: "ease-in-out" });
    flight.onfinish = () => token.remove();
    flight.oncancel = () => token.remove();
  }
  button.classList.remove("item-added");
  void button.offsetWidth;
  button.classList.add("item-added");
}

$("toggleRequestBox").addEventListener("animationend", () => {
  $("toggleRequestBox").classList.remove("item-added");
});

function renderRequestBox() {
  $("boxCount").textContent =
    state.requestBox.length;
  $("toggleRequestBox").setAttribute("aria-label",
    `Request Box, ${state.requestBox.length} ${state.requestBox.length === 1 ? "item" : "items"}`);

  if (!state.requestBox.length) {
    $("requestBoxItems").innerHTML =
      "<p>No items selected.</p>";

    return;
  }

  $("requestBoxItems").innerHTML =
    state.requestBox.map((entry) => {
      const item = state.stock.find(
        (stock) => stock.id === entry.id
      );

      if (!item) {
        return "";
      }

      return `
        <div class="request-box-item">
          <button type="button" class="remove-request-item" data-remove-id="${item.id}" aria-label="Remove ${escapeHTML(item.name)} from request">&times;</button>
          <div class="request-box-item-name">
            ${escapeHTML(item.name)}

            <br>

            <small>
              ${escapeHTML(item.unit)} ·
              Available:
              ${formatQuantity(item.balance)}
            </small>
          </div>

          <div class="quantity-controls">
            <button
              type="button"
              data-change-id="${item.id}"
              data-delta="-1"
            >
              −
            </button>

            <span>
              ${entry.quantity}
            </span>

            <button
              type="button"
              data-change-id="${item.id}"
              data-delta="1"
            >
              +
            </button>
          </div>
        </div>
      `;
    }).join("");
}

$("requestBoxItems").addEventListener(
  "click",
  (event) => {
    const changeButton =
      event.target.closest(
        "[data-change-id]"
      );

    if (changeButton) {
      changeRequestQuantity(
        Number(
          changeButton.dataset.changeId
        ),
        Number(
          changeButton.dataset.delta
        )
      );

      return;
    }

    const removeButton =
      event.target.closest(
        "[data-remove-id]"
      );

    if (removeButton) {
      const id = Number(
        removeButton.dataset.removeId
      );

      state.requestBox =
        state.requestBox.filter(
          (entry) => entry.id !== id
        );

      renderRequestBox();
    }
  }
);

$("toggleRequestBox").addEventListener("click", () => {
  renderRequestBox();
  $("requestBox").hidden = false;
  $("toggleRequestBox").setAttribute("aria-expanded", "true");
});

/* ==========================================================
   SAVE REQUEST
   ========================================================== */

function createReference() {
  const date = new Date();

  const datePart = [
    date.getFullYear(),

    String(
      date.getMonth() + 1
    ).padStart(2, "0"),

    String(
      date.getDate()
    ).padStart(2, "0")
  ].join("");

  const randomPart =
    crypto.randomUUID()
      .replaceAll("-", "")
      .slice(0, 24)
      .toUpperCase();

  return `REQ-${datePart}-${randomPart}`;
}

async function saveRequest() {
  if ($("confirmSaveRequest").disabled) return;
  $("requestPreviewMessage").hidden = true;

  const departmentId = Number(
    $("departmentSelect").value
  );

  const receiverName =
    $("receiverName").value.trim();
  const requesterName = $("requesterName").value.trim() || null;

  if (!validRequestDate()) {
    showMessage("Enter a valid request date in the request box before saving.", true);
    return;
  }

  const remarks =
    $("requestRemarks").value.trim();

  if (!departmentId) {
    showMessage(
      "Please select a department.",
      true
    );

    return;
  }

  if (!state.requestBox.length) {
    showMessage(
      "Please select at least one item.",
      true
    );

    return;
  }

  const selectedClinic = state.clinic;

  const clinic = clinicConfig();

  const selectedItems =
    state.requestBox.map((item) => ({
      ...item
    }));

  const saveButton = $("confirmSaveRequest");

  saveButton.disabled = true;

    saveButton.textContent = "Saving...";

  try {
    pendingRequestReference ||= createReference();
    const { data: currentStock, error: stockError } =
      await db
        .from(clinic.table)
        .select(
          "id,ending_quantity"
        )
        .eq("clinic_id", clinic.id)
        .in(
          "id",
          selectedItems.map(
            (item) => item.id
          )
        );

    if (stockError) {
      throw stockError;
    }

    for (const entry of selectedItems) {
      const current = currentStock.find(
        (item) => item.id === entry.id
      );

      if (!current) {
        throw new Error(
          `Item ${entry.id} no longer exists.`
        );
      }

      if (
        entry.quantity >
        toNumber(current.ending_quantity)
      ) {
        throw new Error(
          `Item ${entry.id} has insufficient stock. ` +
          `Available: ${formatQuantity(
            current.ending_quantity
          )}.`
        );
      }
    }

    if (state.clinic !== selectedClinic) {
      throw new Error(
        "The selected clinic changed while saving."
      );
    }

    let request = null;
    let requestItemsAlreadySaved = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await db
        .from("department_requests")
        .insert({
          clinic_id: clinic.requestClinicId,
          department_id: departmentId,
          reference_number: pendingRequestReference,
          requester_name: requesterName,
          receiver_name: receiverName,
          request_date: $("requestDate").value,
          remarks: remarks || null,
          status: "pending"
        })
        .select()
        .single();

      if (result.error) {
        const duplicateReference = result.error.code === "23505" &&
          /department_requests_reference/i.test(result.error.message || "");
        if (duplicateReference && attempt < 2) {
          const existingResult = await db
            .from("department_requests")
            .select("*")
            .eq("clinic_id", clinic.id).eq("reference_number", pendingRequestReference)
            .maybeSingle();
          if (existingResult.error) throw existingResult.error;

          const existing = existingResult.data;
          const isSameRequest = existing &&
            existing.clinic_id === clinic.requestClinicId &&
            Number(existing.department_id) === departmentId &&
            (existing.requester_name || null) === requesterName &&
            existing.receiver_name === receiverName &&
            existing.request_date === $("requestDate").value &&
            (existing.remarks || "") === (remarks || "");

          if (isSameRequest) {
            const savedItemsResult = await db
              .from("request_items")
              .select("branch_stock_id,requested_quantity")
              .eq("request_id", existing.id);
            if (savedItemsResult.error) throw savedItemsResult.error;
            const savedItems = savedItemsResult.data || [];
            const allItemsAlreadySaved = savedItems.length === selectedItems.length &&
              selectedItems.every((item) => savedItems.some((saved) =>
                Number(saved.branch_stock_id) === Number(item.id) &&
                Number(saved.requested_quantity) === Number(item.quantity)
              ));

            if (!savedItems.length || allItemsAlreadySaved) {
              request = existing;
              requestItemsAlreadySaved = allItemsAlreadySaved;
              break;
            }
          }

          pendingRequestReference = createReference();
          const referenceLabel = $("requestPreviewContent").querySelector(".receipt-reference-value");
          if (referenceLabel) referenceLabel.textContent = pendingRequestReference;
          continue;
        }
        throw result.error;
      }

      request = result.data;
      break;
    }
    if (!request) throw new Error("Could not create a unique request reference. Please try again.");

    const requestItems =
      selectedItems.map((entry) => {
        const stockItem = state.stock.find(
          (item) => item.id === entry.id
        );

        return {
          request_id:
            request.id,

          stock_item_id:
            null,

          branch_stock_id:
            entry.id,

          clinic_id:
            clinic.requestClinicId,

          requested_quantity:
            entry.quantity,

          unit:
            stockItem.unit
        };
      });

    const { error: itemsError } = requestItemsAlreadySaved
      ? { error: null }
      : await db.from("request_items").insert(requestItems);

    if (itemsError) {
      throw new Error(
        `Request header ${request.reference_number} ` +
        "was created, but its items could not be saved: " +
        itemsError.message +
        ". Check the request before retrying."
      );
    }

    state.requestBox = [];
    pendingRequestReference = null;

    renderRequestBox();

    closeRequestPreview();
    $("requestBox").hidden = true;
    $("toggleRequestBox").setAttribute("aria-expanded", "false");

    $("requesterName").value = "";
    $("receiverName").value = "";
    resetRequestDate();

    $("requestRemarks").value = "";

    showMessage(
      `Request ${request.reference_number} ` +
      "saved successfully."
    );



  } catch (error) {
    showError(error);

  } finally {
    saveButton.disabled = false;

    saveButton.textContent =
      "Save to Database";
  }
}

/* ==========================================================
   DASHBOARD
   ========================================================== */

async function loadDashboard() {
  const clinicId =
    clinicConfig().requestClinicId;

  const { data, error } = await db
    .from("department_requests")
    .select(
      "id,reference_number,department_id," +
      "receiver_name,status,created_at,request_date," +
      "departments(name)"
    )
    .eq(
      "clinic_id",
      clinicId
    )
    .order(
      "created_at",
      {
        ascending: false
      }
    )
    .limit(1000);

  if (error) {
    console.error(error);

    $("recentRequestsBody").innerHTML = `
      <tr>
        <td colspan="5">
          ${escapeHTML(error.message)}
        </td>
      </tr>
    `;

    return;
  }

  state.requests = data;

  $("totalRequests").textContent =
    data.length;

  $("pendingRequests").textContent =
    data.filter(
      (request) =>
        request.status === "pending"
    ).length;

  $("completedRequests").textContent =
    data.filter(
      (request) =>
        request.status === "done"
    ).length;

  $("requestedItemTypes").textContent =
    "—";

  renderRecentRequests();
}

function renderRecentRequests() {
  const filtered = state.requests;
  $("recentRequestsBody").innerHTML =
    filtered.length
      ? filtered.slice(0, 4).map(
        (request) => `
          <tr>
            <td>
              ${escapeHTML(
                request.reference_number
              )}
            </td>

            <td>
              ${escapeHTML(
                request.departments?.name || "—"
              )}
            </td>

            <td>
              ${escapeHTML(
                formatDate(
                  request.created_at
                )
              )}
            </td>

            <td>
              <span class="dashboard-status status-${escapeHTML(request.status)}">${escapeHTML(request.status)}</span>
            </td>

            <td>
              <button
                class="secondary-btn"
                data-receipt-id="${request.id}"
              >
                Receipt
              </button>
            </td>
          </tr>
        `
      ).join("")
      : `
        <tr>
          <td colspan="5">
            No requests found.
          </td>
        </tr>
      `;
}

$("recentRequestsBody").addEventListener(
  "click",
  (event) => {
    const button =
      event.target.closest(
        "[data-receipt-id]"
      );

    if (!button) {
      return;
    }

    openRequestReceipt(
      Number(
        button.dataset.receiptId
      )
    );
  }
);

/* ==========================================================
   ANALYTICS
   ========================================================== */

let analyticsLoadVersion = 0;

async function loadVaccineBalances(version, month) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from(clinicConfig().table)
      .select("id,item_id,description,category,unit,beginning_quantity,consumed_quantity,ending_quantity")
      .eq("clinic_id", state.clinic).ilike("category", "%vaccine%")
      .order("description", { ascending: true })
      .range(offset, offset + 999);
    if (version !== analyticsLoadVersion) return;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  if (version !== analyticsLoadVersion) return;
  let completedQuery = db.from("request_items_analytics")
    .select("stock_item_id,item_code,item_name,requested_quantity")
    .eq("clinic_id", clinicConfig().requestClinicId)
    .in("status", ["approved", "done"]);
  if (/^\d{4}-\d{2}$/.test(month)) {
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const monthStart = `${month}-01T00:00:00+08:00`;
    const nextMonthStart = `${nextMonth}-01T00:00:00+08:00`;
    completedQuery = completedQuery.or(
      `and(status.eq.approved,approved_at.gte.${monthStart},approved_at.lt.${nextMonthStart}),and(status.eq.done,completed_at.gte.${monthStart},completed_at.lt.${nextMonthStart})`
    );
  }
  const completedRows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await completedQuery.range(offset, offset + 999);
    if (version !== analyticsLoadVersion) return;
    if (error) throw error;
    completedRows.push(...data);
    if (data.length < 1000) break;
  }
  const consumptionByStockId = new Map();
  const consumptionByCode = new Map();
  const consumptionByName = new Map();
  completedRows.forEach((item) => {
    const quantity = toNumber(item.requested_quantity);
    if (item.stock_item_id != null) consumptionByStockId.set(String(item.stock_item_id), (consumptionByStockId.get(String(item.stock_item_id)) || 0) + quantity);
    if (item.item_code) consumptionByCode.set(item.item_code.trim().toLowerCase(), (consumptionByCode.get(item.item_code.trim().toLowerCase()) || 0) + quantity);
    if (item.item_name) consumptionByName.set(item.item_name.trim().toLowerCase(), (consumptionByName.get(item.item_name.trim().toLowerCase()) || 0) + quantity);
  });
  state.vaccineBalances = rows.map((row) => {
    const beginning = toNumber(row.beginning_quantity);
    const consumed = consumptionByStockId.get(String(row.id))
      ?? consumptionByCode.get(String(row.item_id || "").trim().toLowerCase())
      ?? consumptionByName.get(String(row.description || "").trim().toLowerCase())
      ?? 0;
    return {
    id: row.id,
    code: row.item_id || "",
    name: row.description || "Unnamed vaccine",
    unit: row.unit || "units",
    beginning,
    consumed,
    ending: Math.max(0, beginning - consumed)
    };
  });
}

function analyticsPeriodLabel() {
  const month = $("reportMonth").value;
  if (!month) return "All months";
  return new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric" }).format(new Date(`${month}-01T12:00:00+08:00`));
}

async function loadAnalytics() {
  const version = ++analyticsLoadVersion;
  const clinicId = clinicConfig().requestClinicId;
  const month = $("reportMonth").value;
  const status = $("reportStatus").value;
  const exportButton = $("printReport");
  exportButton.disabled = true;
  // Clear the previous month's numbers immediately while the new period loads.
  state.analytics = [];
  state.vaccineBalances = [];
  state.vaccineBalanceStatus = "loading";
  state.vaccineBalanceError = "";
  renderAnalytics();
  $("reportCards").textContent = "Loading requests...";
  try {
    let query = db.from("request_items_analytics").select("*")
      .eq("clinic_id", clinicId)
      .order("requested_at", { ascending: false })
      .order("request_item_id", { ascending: true });
    if (/^\d{4}-\d{2}$/.test(month)) {
      const [year, monthNumber] = month.split("-").map(Number);
      const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
      query = query.gte("requested_at", `${month}-01T00:00:00+08:00`)
        .lt("requested_at", `${nextMonth}-01T00:00:00+08:00`);
    }
    if (status) query = query.eq("status", status);
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await query.range(offset, offset + 999);
      if (version !== analyticsLoadVersion) return;
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    if (version !== analyticsLoadVersion) return;
    state.analytics = rows;
    try {
      await loadVaccineBalances(version, month);
      state.vaccineBalanceStatus = "ready";
    } catch (error) {
      if (version !== analyticsLoadVersion) return;
      state.vaccineBalanceStatus = "error";
      state.vaccineBalanceError = databaseFailureMessage(error);
    }
    updateReportCategoryOptions();
    renderAnalytics();
  } catch (error) {
    if (version !== analyticsLoadVersion) return;
    if (state.vaccineBalanceStatus === "loading") {
      state.vaccineBalanceStatus = "error";
      state.vaccineBalanceError = databaseFailureMessage(error);
      renderVaccineBalanceChart();
    }
    $("reportCards").textContent = databaseFailureMessage(error);
  } finally {
    if (version === analyticsLoadVersion) exportButton.disabled = false;
  }
}
function formatMoney(value) {
  return Number(value || 0).toLocaleString("en-PH", {
    style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2
  });
}

function getFilteredAnalytics() {
  const search = $("reportSearch").value.trim().toLowerCase();
  const category = $('reportCategory').value;
  const month = $('reportMonth').value;
  const status = $('reportStatus').value;
  return state.analytics.filter((item) => {
    const searchable = `${item.item_name || ""} ${item.item_code || ""} ${item.reference_number || ""} ${item.department_name || ""}`.toLowerCase();
    const requestedMonth = analyticsMonthKey(item.requested_at);
    return (!month || requestedMonth === month) && (!status || item.status === status) && searchable.includes(search) &&
      (!category || (item.category || "Uncategorized") === category);
  });
}

function updateReportCategoryOptions() {
  const select = $("reportCategory");
  const selected = select.value;
  const categories = [...new Set(state.analytics.map((item) => item.category || "Uncategorized"))]
    .sort((a, b) => a.localeCompare(b));
  select.innerHTML = '<option value="">All categories</option>' + categories
    .map((category) => `<option value="${escapeHTML(category)}">${escapeHTML(category)}</option>`)
    .join("");
  select.value = categories.includes(selected) ? selected : "";
}

function groupAnalyticsByCategory(rows) {
  const groups = new Map();
  rows.forEach((item) => {
    const category = item.category || "Uncategorized";
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(item);
  });
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function analyticsItemAmount(item) {
  const price = toNumber(item.unit_price);
  if (!(price > 0)) return null;
  return toNumber(item.requested_amount) || toNumber(item.requested_quantity) * price;
}

function renderAnalytics() {
  $('analyticsPeriod').textContent = 'Showing: ' + analyticsPeriodLabel();
  const rows = getFilteredAnalytics();
  renderVaccineBalanceChart();
  renderRequestRankings(rows);
  $('reportItemCount').textContent = rows.length;
  const completedQuantity = rows
    .filter((item) => item.status === "done")
    .reduce((total, item) => total + toNumber(item.requested_quantity), 0);
  $("reportCompletedQty").textContent = formatQuantity(completedQuantity);

  const requests = new Map();
  rows.forEach((item) => {
    // Keep missing references separate and prevent grouping across clinics.
    const key = JSON.stringify([
      item.clinic_id || state.clinic,
      item.reference_number || `request:${item.request_id}`
    ]);
    if (!requests.has(key)) requests.set(key, []);
    requests.get(key).push(item);
  });

  $("reportCards").innerHTML = requests.size ? `
        <div class="request-slider-controls" aria-label="Request card navigation">
      <button type="button" class="secondary-btn" data-slide-requests="-1" aria-label="Slide requests left">&#8592;</button>
      <button type="button" class="secondary-btn" data-slide-requests="1" aria-label="Slide requests right">&#8594;</button>
    </div>
    <div class="report-item-grid grouped-request-grid" tabindex="0" role="region" aria-label="Requests, scroll horizontally for more">
      ${[...requests.values()].map((items) => {
        const request = items[0];
        const pendingIds = [...new Set(items.filter((item) => item.status === "pending").map((item) => Number(item.request_id)))];
        return `<article class="report-item-card request-summary-card">
          <button type="button" class="request-summary-open" data-request-details="${Number(request.request_id)}">
            <strong>${escapeHTML(request.reference_number || "No request reference")}</strong>
            <time>${escapeHTML(formatDate(request.requested_at))}</time>
          </button>
          ${pendingIds.map((id) => `<div class="request-decision-actions request-card-actions"><button type="button" class="approve-btn" data-release-request="${id}">Scan &amp; Release${pendingIds.length > 1 ? ` #${id}` : ""}</button><button type="button" class="decline-btn" data-decline-request="${id}">Decline${pendingIds.length > 1 ? ` #${id}` : ""}</button></div>`).join("")}
        </article>`;
      }).join("")}
    </div>
  ` : '<div class="report-empty"><strong>No matching requests</strong><span>Adjust the filters or search to see more results.</span></div>';
}

function renderVaccineBalanceChart() {
  const chart = $("vaccineBalanceChart");
  const totals = $("vaccineBalanceTotals");
  const downloadButton = $("downloadVaccineBalance");
  const month = $("reportMonth").value;
  $("vaccineBalancePeriod").textContent = month
    ? `${analyticsPeriodLabel()}: beginning balance minus completed vaccine requests.`
    : "All months: beginning balance minus all completed vaccine requests.";
  if (state.vaccineBalanceStatus === "loading") {
    downloadButton.disabled = true;
    totals.innerHTML = "";
    chart.innerHTML = '<p class="report-empty">Loading vaccine balances...</p>';
    return;
  }
  if (state.vaccineBalanceStatus === "error") {
    downloadButton.disabled = true;
    totals.innerHTML = "";
    chart.innerHTML = `<p class="report-empty">Could not load vaccine balances: ${escapeHTML(state.vaccineBalanceError)}</p>`;
    return;
  }
  const search = $("reportSearch").value.trim().toLowerCase();
  const vaccines = state.vaccineBalances.filter((item) =>
    `${item.name} ${item.code}`.toLowerCase().includes(search)
  );
  downloadButton.disabled = !vaccines.length;
  const totalBeginning = vaccines.reduce((sum, item) => sum + item.beginning, 0);
  const totalConsumed = vaccines.reduce((sum, item) => sum + item.consumed, 0);
  const totalEnding = vaccines.reduce((sum, item) => sum + item.ending, 0);
  totals.innerHTML = `
    <span><small>Beginning balance</small><strong>${formatQuantity(totalBeginning)}</strong></span>
    <span><small>Consumed</small><strong>${formatQuantity(totalConsumed)}</strong></span>
    <span><small>Ending balance</small><strong>${formatQuantity(totalEnding)}</strong></span>`;
  if (!vaccines.length) {
    chart.innerHTML = '<p class="report-empty">No vaccine inventory found for this clinic or search.</p>';
    return;
  }
  const maximum = Math.max(1, ...vaccines.flatMap((item) => [item.beginning, item.consumed, item.ending]));
  const bar = (label, value, className, unit) => `
    <div class="vaccine-chart-measure">
      <span>${label}</span>
      <div class="vaccine-chart-track"><i class="${className}" style="width:${Math.max(0, value) / maximum * 100}%"></i></div>
      <strong>${formatQuantity(value)} <small>${escapeHTML(unit)}</small></strong>
    </div>`;
  chart.innerHTML = vaccines.map((item) => `
    <article class="vaccine-chart-row">
      <div class="vaccine-chart-name"><strong>${escapeHTML(item.name)}</strong>${item.code ? `<small>${escapeHTML(item.code)}</small>` : ""}</div>
      <div class="vaccine-chart-bars">
        ${bar("Beginning", item.beginning, "vaccine-bar-beginning", item.unit)}
        ${bar("Consumed", item.consumed, "vaccine-bar-consumed", item.unit)}
        ${bar("Ending", item.ending, "vaccine-bar-ending", item.unit)}
      </div>
    </article>`).join("");
  chart.setAttribute("aria-label", `Vaccine inventory chart for ${vaccines.length} ${vaccines.length === 1 ? "vaccine" : "vaccines"}. Beginning total ${formatQuantity(totalBeginning)}, consumed total ${formatQuantity(totalConsumed)}, ending total ${formatQuantity(totalEnding)}.`);
}

$("downloadVaccineBalance").addEventListener("click", () => {
  try {
    if (!window.XLSX) throw new Error("Excel export library did not load. Check your connection and reload.");
    const search = $("reportSearch").value.trim().toLowerCase();
    const vaccines = state.vaccineBalances.filter((item) =>
      `${item.name} ${item.code}`.toLowerCase().includes(search)
    );
    if (!vaccines.length) return;
    const period = analyticsPeriodLabel();
    const rows = vaccines.map((item) => ({
      Month: period,
      "Item code": item.code,
      Vaccine: item.name,
      Unit: item.unit,
      "Beginning balance": item.beginning,
      Consumed: item.consumed,
      "Ending balance": item.ending
    }));
    rows.push({
      Month: period,
      "Item code": "",
      Vaccine: "TOTAL",
      Unit: "",
      "Beginning balance": vaccines.reduce((sum, item) => sum + item.beginning, 0),
      Consumed: vaccines.reduce((sum, item) => sum + item.consumed, 0),
      "Ending balance": vaccines.reduce((sum, item) => sum + item.ending, 0)
    });
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet["!cols"] = [18, 18, 42, 14, 20, 16, 18].map((wch) => ({ wch }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Vaccine Balance");
    const monthKey = $("reportMonth").value || "all-months";
    XLSX.writeFile(book, `${state.clinic}-vaccine-balance-${monthKey}.xlsx`);
  } catch (error) {
    alert(`Could not download vaccine balances: ${databaseFailureMessage(error)}`);
  }
});

$("reportCards").addEventListener("click", (event) => {
  const card = event.target.closest("[data-request-details]");
  if (card) openRequestReceipt(Number(card.dataset.requestDetails));
});
function closeQuantityDialog() {
  $("quantityModal").hidden = true;
  quantityItemId = null;
}

$("closeQuantity").addEventListener("click", closeQuantityDialog);
$("cancelQuantity").addEventListener("click", closeQuantityDialog);
$("quantityModal").addEventListener("click", (event) => {
  if (event.target === $("quantityModal")) closeQuantityDialog();
});
$("addQuantity").addEventListener("click", () => {
  const quantity = Number($("requestQuantity").value);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    showMessage("Enter a quantity greater than zero.", true);
    return;
  }
  if (quantityItemId !== null) addToRequestBox(quantityItemId, quantity);
  if (!$("requestMessage").classList.contains("error")) closeQuantityDialog();
});
$("requestQuantity").addEventListener("keydown", (event) => {
  if (event.key === "Enter") $("addQuantity").click();
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-decline-request]");
  if (!button) return;
  if (button.disabled || !window.confirm("Decline this request?")) return;
  button.disabled = true;
  button.textContent = "Declining...";
  try {
    const { data, error } = await db
      .from("department_requests")
      .update({ status: "rejected" })
      .eq("id", button.dataset.declineRequest)
      .eq("clinic_id", clinicConfig().requestClinicId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("This request is no longer pending or you cannot update it.");
    await loadAnalytics();
  } catch (error) {
    alert(`Could not decline the request: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "Decline";
  }
});
function openRequestPreview() {
  if (!Number($("departmentSelect").value)) {
    showMessage("Please select a department before previewing the request.", true);
    $("requestBox").hidden = true;
    $("toggleRequestBox").setAttribute("aria-expanded", "false");
    $("departmentSelect").focus();
    return;
  }
  if (!validRequestDate()) return;
  if (!state.requestBox.length) {
    showMessage("Please add at least one item to the box.", true);
    return;
  }
  pendingRequestReference ||= createReference();
  $("requestBox").hidden = true;
  $("toggleRequestBox").setAttribute("aria-expanded", "false");
  const department = state.departments.find(
    (entry) => entry.id === Number($("departmentSelect").value)
  );
  const clinic = clinicConfig();
  const items = state.requestBox.map((entry) => {
    const item = state.stock.find((stock) => stock.id === entry.id);
    return {
      item_name: item?.name || "Item",
      unit: item?.unit || "",
      requested_quantity: entry.quantity
    };
  });
  const requestForPreview = {
    stock_clerk_name: window.ClinicAccess.name(),
    clinic_id: clinic.requestClinicId,
    reference_number: pendingRequestReference,
    request_date: $("requestDate").value,
    requester_name: $("requesterName").value.trim(),
    receiver_name: $("receiverName").value.trim(),
    departments: { name: department?.name },
    remarks: $("requestRemarks").value.trim()
  };
  $("requestPreviewContent").innerHTML =
    `<div class="thermal-receipt">${thermalRequestReceiptHTML(requestForPreview, items)}</div>`;
  $("requestPreviewMessage").textContent = "";
  $("requestPreviewMessage").hidden = true;
  $("requestPreviewModal").hidden = false;
}

function closeRequestPreview() {
  $("requestPreviewModal").hidden = true;
}

$("previewRequest").addEventListener("click", openRequestPreview);
$("backRequestBox").addEventListener("click", () => {
  $("requestBox").hidden = true;
  $("toggleRequestBox").setAttribute("aria-expanded", "false");
});
$("saveRequest").addEventListener("click", openRequestPreview);
$("closeRequestPreview").addEventListener("click", closeRequestPreview);
$("cancelPreview").addEventListener("click", closeRequestPreview);
$("savePreviewImage").addEventListener("click", async () => {
  if (typeof window.html2canvas !== "function") {
    showMessage("Image export is unavailable. Check your internet connection and try again.", true);
    return;
  }
  const button = $("savePreviewImage");
  button.disabled = true;
  button.textContent = "Preparing Image...";
  try {
    const receipt = $("requestPreviewContent").querySelector(".thermal-receipt");
    await waitForReceiptImages(receipt);
    const canvas = await window.html2canvas(receipt, { backgroundColor: "#ffffff", scale: 2 });
    const link = document.createElement("a");
    link.download = "request-preview-" + new Date().toISOString().slice(0, 10) + ".png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  } catch (error) {
    showMessage("Could not save the request image: " + error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = "Save as Image";
  }
});
$("cancelRequest").addEventListener("click", () => {
  state.requestBox = [];
  pendingRequestReference = null;
  renderRequestBox();
  $("requesterName").value = "";
  $("receiverName").value = "";
  resetRequestDate();
  $("requestRemarks").value = "";
  $("requestBox").hidden = true;
  $("toggleRequestBox").setAttribute("aria-expanded", "false");
  closeRequestPreview();
  showMessage("Request box cleared.");
});
$("confirmSaveRequest").addEventListener("click", saveRequest);

[
  "reportMonth",
  "reportStatus"
].forEach((id) => {
  $(id).addEventListener(
    "change",
    loadAnalytics
  );
});

$("reportSearch").addEventListener(
  "input",
  renderAnalytics
);

$("reportCategory").addEventListener("change", renderAnalytics);

$("printReport").addEventListener("click", async () => {
  const rows = getFilteredAnalytics();
  if (!rows.length) {
    alert("There are no report rows to export with the current filters.");
    return;
  }
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Please allow pop-ups to print the report.");
    return;
  }
  printWindow.document.body.textContent = "Preparing request report...";
  const button = $("printReport");
  button.disabled = true;
  try {
    const requestIds = [...new Set(rows.map((item) => item.request_id))];
    const requests = [];
    for (let offset = 0; offset < requestIds.length; offset += 100) {
      const { data, error } = await db.from("department_requests")
        .select("id,clinic_id,reference_number,request_date,created_at,departments(name)")
        .eq("clinic_id", clinicConfig().requestClinicId)
        .in("id", requestIds.slice(offset, offset + 100));
      if (error) throw error;
      requests.push(...data);
    }
    if (requests.length !== requestIds.length) throw new Error("Some requests could not be loaded. Please refresh and try again.");
    const departments = new Map();
    requests.sort((a, b) => (a.request_date || a.created_at || "").localeCompare(b.request_date || b.created_at || ""));
    requests.forEach((request) => {
      const department = request.departments?.name || "Unassigned department";
      if (!departments.has(department)) departments.set(department, []);
      const date = request.request_date
        ? new Date(request.request_date + "T12:00:00").toLocaleDateString("en-PH", { dateStyle: "medium" })
        : formatDate(request.created_at);
      const items = rows.filter((item) => String(item.request_id) === String(request.id));
      departments.get(department).push(items.map((item) => `<tr>
        <td>${escapeHTML(date)}</td>
        <td>${escapeHTML(request.reference_number || "")}</td>
        <td>${escapeHTML(item.item_name || "")}</td>
        <td>${escapeHTML(item.unit || "")}</td>
        <td>${formatQuantity(item.requested_quantity)}</td>
        <td>${escapeHTML(item.status || "")}</td>
      </tr>`).join(""));
    });
    const tables = [...departments].sort(([a], [b]) => a.localeCompare(b))
      .map(([department, entries]) => `<section class="export-department">
        <h3>${escapeHTML(department)}</h3>
        <table><thead><tr><th>Request date</th><th>Reference</th><th>Item</th><th>Unit</th><th>Quantity</th><th>Status</th></tr></thead>
        <tbody>${entries.join("")}</tbody></table>
      </section>`).join("");
    openPrintableHTML(`
      <h3>STOCK REQUEST REPORT</h3>
      <p>${escapeHTML(clinicConfig().name)}</p>
      <p>Period: ${escapeHTML(analyticsPeriodLabel())}</p>
      ${tables}
      <style>.export-department{margin:24px 0}.export-department h3{text-align:left;break-after:avoid}thead{display:table-header-group}tr{break-inside:avoid}</style>
    `, printWindow);
  } catch (error) {
    printWindow.close();
    alert(`Could not export request report: ${databaseFailureMessage(error)}`);
  } finally {
    button.disabled = false;
  }
});
async function openRequestReceipt(
  requestId
) {
  const {
    data: request,
    error: requestError
  } = await db
    .from("department_requests")
    .select(
      "id,clinic_id,reference_number,status," +
      "stock_clerk_name,requester_name,receiver_name,remarks,created_at,request_date," +
      "departments(name)"
    )
    .eq("clinic_id", state.clinic)
    .eq(
      "id",
      requestId
    )
    .single();

  if (requestError) {
    alert(
      requestError.message
    );

    return;
  }

  const {
    data: items,
    error: itemsError
  } = await db
    .from("request_items_analytics")
    .select(
      "request_item_id,item_name,unit," +
      "requested_quantity"
    )
    .eq("clinic_id", state.clinic)
    .eq(
      "request_id",
      requestId
    )
    .order(
      "request_item_id"
    );

  if (itemsError) {
    alert(
      itemsError.message
    );

    return;
  }

  $('receiptPrintArea').classList.remove('audit-print');
  $('receiptPrintArea').innerHTML = thermalRequestReceiptHTML(request, items);

  $("receiptPrintArea").dataset.imageFilename =
    `request-${request.reference_number}`;

  $("receiptModal").hidden =
    false;
}

$("closeReceipt").addEventListener(
  "click",
  () => {
    $("receiptModal").hidden =
      true;
  }
);

$("printReceipt").addEventListener(
  "click",
  () => {
    window.print();
  }
);

$("saveReceiptImage").addEventListener("click", async () => {
  if (typeof window.html2canvas !== "function") {
    alert("Image export is unavailable. Check your internet connection and try again.");
    return;
  }
  const button = $("saveReceiptImage");
  button.disabled = true;
  button.textContent = "Preparing Image…";
  try {
    const receipt = $("receiptPrintArea");
    await waitForReceiptImages(receipt);
    const canvas = await window.html2canvas(receipt, {
      backgroundColor: "#ffffff",
      scale: 2
    });
    const link = document.createElement("a");
    link.download = `${$("receiptPrintArea").dataset.imageFilename || "receipt"}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  } catch (error) {
    alert(`Could not save the receipt image: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "Save as Image";
  }
});

/* ==========================================================
   STOCK AUDIT
   ========================================================== */

function applyDashboardColor(color) {
  if (!color) color = clinicConfig().color;
  const style = document.body.style;
  const picker = $("dashboardColor");
  if (!/^#[0-9a-f]{6}$/i.test(color)) {
    for (const key of ["fill", "on-fill", "accent", "accent-end", "soft", "tint", "line", "ink", "muted"]) {
      style.removeProperty("--clinic-" + key);
    }
    picker.value = getComputedStyle(document.body).getPropertyValue("--clinic-accent").trim();
    return;
  }
  picker.value = color;
  const rgb = color.match(/\w\w/g).map(hex => parseInt(hex, 16));
  const brightness = () => rgb.reduce((sum, channel, i) => {
    const c = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  style.setProperty("--clinic-fill", color);
  style.setProperty("--clinic-on-fill", brightness() > 0.179 ? "#000" : "#fff");
  while (brightness() > 0.16) rgb.forEach((v, i) => { rgb[i] = Math.floor(v * 0.97); });
  const accent = "rgb(" + rgb.join(",") + ")";
  style.setProperty("--clinic-accent", accent);
  for (const [key, percent, base] of [
    ["accent-end", 80, "black"], ["soft", 9, "white"], ["tint", 3, "white"],
    ["line", 22, "white"], ["ink", 35, "#202530"], ["muted", 25, "#59616d"]
  ]) {
    style.setProperty("--clinic-" + key, `color-mix(in srgb, ${accent} ${percent}%, ${base})`);
  }
}

async function updateDashboardColor(color) {
  const picker = $("dashboardColor");
  picker.disabled = $("resetDashboardColor").disabled = true;
  try {
    const { error } = await db.from("stock_clinics").update({ dashboard_color: color })
      .eq("id", state.clinic).select("id").single();
    if (error) throw error;
    clinicConfig().dashboardColor = color;
    $("colorStatus").textContent = color ? "Clinic color saved." : "Clinic color restored.";
  } catch (error) {
    $("colorStatus").textContent = "Could not save the clinic color. " + databaseFailureMessage(error);
  } finally {
    applyDashboardColor(clinicConfig().dashboardColor);
    picker.disabled = $("resetDashboardColor").disabled = false;
  }
}
$("dashboardColor").addEventListener("input", event => applyDashboardColor(event.target.value));
$("dashboardColor").addEventListener("change", event => updateDashboardColor(event.target.value));
$("resetDashboardColor").addEventListener("click", () => updateDashboardColor(null));

const signaturePad = $("signaturePad");
const signaturePen = signaturePad.getContext("2d");
let signaturePointer = null;
let stockclerkSignature = "";
let signatureRevision = 0;

$("importSignature").addEventListener("click", () => $("signaturePng").click());
$("signaturePng").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const revision = ++signatureRevision;
  const status = $("signatureStatus");
  status.textContent = "Loading signature…";
  let bitmap;
  try {
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)) {
      throw new Error("Invalid PNG");
    }
    bitmap = await createImageBitmap(file);
    if (revision !== signatureRevision) return;
    const scale = Math.min(signaturePad.width / bitmap.width, signaturePad.height / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    signaturePen.clearRect(0, 0, signaturePad.width, signaturePad.height);
    signaturePen.drawImage(bitmap, (signaturePad.width - width) / 2,
      (signaturePad.height - height) / 2, width, height);
    $("applySignature").disabled = false;
    status.textContent = "PNG loaded. Select Save to clinic to apply it.";
  } catch {
    if (revision === signatureRevision) status.textContent = "Could not open this image. Choose a valid PNG file.";
  } finally {
    bitmap?.close();
  }
});

function traceSignature(event, start) {
  const box = signaturePad.getBoundingClientRect();
  const x = (event.clientX - box.left) * signaturePad.width / box.width;
  const y = (event.clientY - box.top) * signaturePad.height / box.height;
  if (start) {
    signaturePen.beginPath();
    signaturePen.moveTo(x, y);
  } else {
    signaturePen.lineTo(x, y);
    signaturePen.lineWidth = 5;
    signaturePen.lineCap = signaturePen.lineJoin = "round";
    signaturePen.stroke();
    $("applySignature").disabled = false;
    $("signatureStatus").textContent = "Choose Save to clinic to apply this drawing.";
  }
}
signaturePad.addEventListener("pointerdown", event => {
  if (signaturePointer !== null || event.button !== 0) return;
  signatureRevision++;
  signaturePointer = event.pointerId;
  signaturePad.setPointerCapture(event.pointerId);
  traceSignature(event, true);
});
signaturePad.addEventListener("pointermove", event => {
  if (event.pointerId === signaturePointer) traceSignature(event, false);
});
signaturePad.addEventListener("lostpointercapture", () => { signaturePointer = null; });

function clearSignatureDraft() {
  signatureRevision++;
  signaturePen.clearRect(0, 0, signaturePad.width, signaturePad.height);
  $("applySignature").disabled = true;
}
async function syncClinicSignature(action, png) {
  const clinic = state.clinic;
  const controls = ["importSignature", "clearSignature", "removeSignature", "includeSignature"];
  const canSave = !$("applySignature").disabled;
  signatureRevision++;
  signaturePointer = null;
  signaturePad.style.pointerEvents = "none";
  for (const id of controls) $(id).disabled = true;
  $("applySignature").disabled = true;
  $("signatureStatus").textContent = action === "load" ? "Loading signature…" : "Updating signature…";
  try {
    const table = db.from("clinic_audit_signatures");
    const {data,error} = await (action === "save"
      ? table.upsert({clinic_id:clinic,png}).select("png").single()
      : action === "remove" ? table.delete().eq("clinic_id",clinic)
      : table.select("png").eq("clinic_id",clinic).maybeSingle());
    if (error) throw error;
    if (clinic !== state.clinic) return;
    const image = data?.png || "";
    if (image) {
      const check = new Image();
      check.src = image;
      await check.decode();
    }
    clearSignatureDraft();
    setStockclerkSignature(image);
  } catch (error) {
    $("applySignature").disabled = !canSave;
    $("signatureStatus").textContent = "Could not " + action + " the clinic signature. " +
      (error.code === "PGRST205" ? "Run clinic-audit-signatures.sql in Supabase." : error.message);
    if (action === "load") $("auditSignatureStatus").textContent = "Signature unavailable. Check Configuration before printing.";
  } finally {
    signaturePad.style.pointerEvents = "";
    for (const id of controls) $(id).disabled = false;
  }
}
function setStockclerkSignature(image) {
  stockclerkSignature = image;
  $("includeSignature").checked = Boolean(image);
  $("auditSignatureOption").hidden = !image;
  $("savedSignature").hidden = $("removeSignature").hidden = !image;
  if (image) $("savedSignature").src = image;
  else $("savedSignature").removeAttribute("src");
  $("signatureStatus").textContent = image ? "Saved for this clinic and enabled on audit tags." : "No signature saved.";
  $("auditSignatureStatus").textContent = image ? "" : "Add a signature in Configuration.";
}
$("applySignature").addEventListener("click", () => {
  // Fit the ink, not the empty margins of the drawing pad or imported PNG.
  const {width, height} = signaturePad;
  const pixels = signaturePen.getImageData(0, 0, width, height).data;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (pixels[i + 3] < 16 || Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 240) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) {
    $("signatureStatus").textContent = "Draw a signature or choose a PNG with visible ink.";
    return;
  }
  const cropped = document.createElement("canvas");
  cropped.width = right - left + 1;
  cropped.height = bottom - top + 1;
  cropped.getContext("2d").drawImage(signaturePad, -left, -top);
  if (stockclerkSignature && !confirm("Replace the saved signature for everyone at this clinic?")) return;
  syncClinicSignature("save", cropped.toDataURL());
});
$("clearSignature").addEventListener("click", () => {
  clearSignatureDraft();
  $("signatureStatus").textContent = "Drawing cleared. Saved signature unchanged.";
});
$("removeSignature").addEventListener("click", () => {
  if (confirm("Remove the saved signature for everyone at this clinic?")) syncClinicSignature("remove");
});
$("includeSignature").addEventListener("change", event => {
  $("signatureStatus").textContent = event.target.checked ? "Enabled for Stock Audit tags." : "Disabled on Stock Audit.";
});

const selectedAuditIds = new Set();

function auditTagHTML(item, signature = $("includeSignature").checked && stockclerkSignature, hideActual = false, hidePre = false) {
  const location = clinicConfig().name.replace(/ Clinic$/, "") + " Stock Room";
  const date = new Date().toLocaleDateString("en-PH", { dateStyle: "short" });
  return `
    <table class="audit-item-slip">
      <colgroup><col style="width:26%"><col style="width:25%"><col style="width:24%"><col style="width:25%"></colgroup>
      <tbody>
        <tr><th colspan="4">INVENTORY TAG</th></tr>
        <tr><td>Pre count Date:</td><td>${escapeHTML(date)}</td><td>Location:</td><td>${escapeHTML(location)}</td></tr>
        <tr><td>Item Code:</td><td colspan="3">${escapeHTML(item.code || "—")}</td></tr>
        <tr><td>Item Name:</td><td colspan="3">${escapeHTML(item.name)}</td></tr>
        <tr><td>Pre Count:</td><td>${hidePre ? "" : formatQuantity(item.balance)}</td><td>Actual Count:</td><td>${hideActual ? "" : formatQuantity(item.balance)}</td></tr>
        <tr><td>Stock Clerk Signature</td><td>${signature ? `<img class="stockclerk-mark" alt="Stockclerk signature" src="${signature}">` : ""}</td><td>Verifier Signature</td><td></td></tr>
      </tbody>
    </table>`;
}

function renderAudit() {
  $("printAllAudit").disabled = !state.stock.length;
  for (const selectedId of selectedAuditIds) {
    if (!state.stock.some((item) => Number(item.id) === selectedId)) {
      selectedAuditIds.delete(selectedId);
    }
  }

  const categoryFilter = $("auditCategoryFilter");
  const searchTerm = $("auditSearch").value.trim().toLocaleLowerCase();
  const previousCategory = categoryFilter.value;
  const categories = [...new Set(
    state.stock.map((item) => item.category).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  categoryFilter.innerHTML =
    '<option value="">All categories</option>' +
    categories.map((category) =>
      '<option value="' + escapeHTML(category) + '">' +
        escapeHTML(category) +
      '</option>'
    ).join("");
  categoryFilter.value = categories.includes(previousCategory)
    ? previousCategory
    : "";

  const visibleItems = state.stock.filter((item) => {
    const matchesCategory =
      !categoryFilter.value || item.category === categoryFilter.value;
    const searchable = `${item.name} ${item.code} ${item.category} ${item.unit}`
      .toLocaleLowerCase();
    return matchesCategory && (!searchTerm || searchable.includes(searchTerm));
  });

  $("auditGrid").innerHTML =
    visibleItems.length
      ? visibleItems.map(
        (item) => `
          <article class="item-card">
            <span class="item-category">
              ${escapeHTML(
                item.category
              )}
            </span>

            <h4>
              ${escapeHTML(
                item.name
              )}
            </h4>

            <span class="item-unit">
              ${escapeHTML(
                item.unit
              )}
            </span>

            <span class="stock-badge">
              Balance:
              ${formatQuantity(
                item.balance
              )}
            </span>

            <label class="audit-select-label">
              <input
                type="checkbox"
                data-audit-select="${item.id}"
                ${selectedAuditIds.has(Number(item.id)) ? "checked" : ""}
              >
              Select for batch print
            </label>

            <button
              class="primary-btn"
              data-audit-id="${item.id}"
            >
              Small Print
            </button>
          </article>
        `
      ).join("")
      : `
        <p>
          ${searchTerm
            ? "No items match your search."
            : categoryFilter.value
              ? "No items in this category."
              : "No inventory items found."}
        </p>
      `;

  updateSelectedAuditButton();
}

$("auditCategoryFilter").addEventListener(
  "change",
  renderAudit
);

$("auditSearch").addEventListener(
  "input",
  renderAudit
);

$("auditGrid").addEventListener(
  "click",
  (event) => {
    const button =
      event.target.closest(
        "[data-audit-id]"
      );

    if (!button) {
      return;
    }

    const item =
      state.stock.find(
        (entry) =>
          entry.id === Number(
            button.dataset.auditId
          )
      );

    if (!item) {
      return;
    }

    $("receiptPrintArea").classList.add("audit-print");
    $("receiptPrintArea").innerHTML = auditTagHTML(item);

    const imageName = item.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    $("receiptPrintArea").dataset.imageFilename =
      `stock-audit-${imageName}`;

    $("receiptModal").hidden =
      false;
  }
);

let creatingClerk = false;
const clerkForm = $("clinicPasswordForm");
const clerkSubmit = $("clinicPasswordSubmit");
const clerkToggle = $("toggleClerkAccount");
const clerkMessage = $("clinicPasswordMessage");

async function loadClinicDirectory() {
  const rows = await window.loadStockClinics(db);
  for (const row of rows) {
    if (!Object.hasOwn(CLINICS, row.id)) {
      $("clerkClinic").insertBefore(new Option(row.name, row.id), $("newClinicOption"));
    }
    CLINICS[row.id] = row;
  }
  DrParser.setClinics(rows);
  $("clinicDirectoryStatus").textContent = rows.length ? "" : "No clinics yet. Create an account to add the first clinic.";
}

function refreshClinicFields() {
  const option = $("newClinicOption");
  option.disabled = option.hidden = !creatingClerk;
  if (creatingClerk && !Object.keys(CLINICS).length) $("clerkClinic").value = "new";
  if (!creatingClerk && $("clerkClinic").value === "new") $("clerkClinic").value = "";
  const adding = creatingClerk && $("clerkClinic").value === "new";
  $("newClinicFields").disabled = $("newClinicFields").hidden = !adding;
  $("newClinicSample").textContent = $("newClinicName").value.trim() || "New clinic";
  $("newClinicSample").style.setProperty("--sample", $("newClinicColor").value);
}
$("clerkClinic").addEventListener("change", refreshClinicFields);
$("newClinicFields").addEventListener("input", refreshClinicFields);

let manualAccess = false;
clerkForm.addEventListener("input", () => { manualAccess = true; });
clerkToggle.addEventListener("click", () => {
  manualAccess = true;
  creatingClerk = !creatingClerk;
  refreshClinicFields();
  $("clinicHeading").innerHTML = creatingClerk ? "Create <em>account</em>" : "Stock clerk <em>login</em>";
  clerkSubmit.textContent = creatingClerk ? "Create account" : "Log in";
  clerkToggle.textContent = creatingClerk ? "Back to login" : "Create account";
  $("clinicPassword").value = "";
  $("clinicPassword").autocomplete = creatingClerk ? "new-password" : "current-password";
  $("clinicPassword").minLength = creatingClerk ? 8 : 1;
  $("clinicPassword").placeholder = creatingClerk ? "At least 8 characters" : "";
  clerkMessage.textContent = "";
  $("clerkName").focus();
});

clerkForm.addEventListener("submit", async event => {
  event.preventDefault();
  manualAccess = true;
  const clinic = $("clerkClinic").value;
  const adding = creatingClerk && clinic === "new";
  if (clerkSubmit.disabled || (!adding && !Object.hasOwn(CLINICS, clinic))) return;
  const details = adding ? {
    name: $("newClinicName").value.normalize("NFKC").trim().replace(/\s+/g, " "),
    color: $("newClinicColor").value
  } : null;
  clerkMessage.textContent = creatingClerk ? "Creating account…" : "Logging in…";
  for (const control of clerkForm.elements) control.disabled = true;
  try {
    const assigned = await window.ClinicAccess.login(db, clinic, $("clerkName").value,
      $("clinicPassword").value, creatingClerk, details);
    if (adding) await loadClinicDirectory();
    if (!CLINICS[assigned]) throw new Error("Your account exists, but its clinic is missing from the directory. Ask the administrator to run repair-clinic-registration.sql. Do not sign up again.");
    clerkForm.reset();
    state.clinic = assigned;

    await initializeDashboard();
  } catch (error) {
    clerkMessage.textContent = error.message || "Unable to open the dashboard.";
  } finally {
    $("clinicPassword").value = "";
    for (const control of clerkForm.elements) control.disabled = false;
    refreshClinicFields();
  }
});

function updateSelectedAuditButton() {
  const selectedCount = selectedAuditIds.size;
  const button = $("printSelectedAudit");
  const floatingButton = $("printSelectedAuditFloat");

  button.disabled = selectedCount === 0;
  button.textContent =
    "Print selected (" + selectedCount + ")";
  floatingButton.hidden = selectedCount === 0 || state.page !== "audit";
  $("auditPrintFloatCount").textContent = selectedCount;
}

$("auditGrid").addEventListener(
  "change",
  (event) => {
    if (event.target.matches("[data-audit-select]")) {
      const itemId = Number(event.target.dataset.auditSelect);
      if (event.target.checked) {
        selectedAuditIds.add(itemId);
      } else {
        selectedAuditIds.delete(itemId);
      }
      updateSelectedAuditButton();
    }
  }
);

$("printSelectedAuditFloat").addEventListener(
  "click",
  () => $("printSelectedAudit").click()
);

$("printSelectedAudit").addEventListener(
  "click",
  () => {
    const selectedItems = state.stock.filter(
      (item) => selectedAuditIds.has(Number(item.id))
    );

    if (!selectedItems.length) {
      return;
    }

    showAuditSheets(selectedItems, "stock-audit-selected-items");
  }
);

$("printAllAudit").addEventListener("click", () => previewAuditPdf(state.stock));

const auditRows = 5;
const auditTagHeight = 2 * 72; // PDF points
const auditTagsPerSheet = 2 * auditRows;
// Letter portrait in PDF points, with 20 pt margins and a 4 pt center gutter.
async function createAuditPdf(items, hideActual, hidePre) {
  const signature = $("includeSignature").checked && stockclerkSignature;
  const pdf = await PDFLib.PDFDocument.create();
  const mark = signature ? await pdf.embedPng(signature) : null;
  const font = await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
  const supported = new Set(font.getCharacterSet());
  const template = document.createElement("template");
  let page;
  for (const [index, item] of items.entries()) {
    const slot = index % auditTagsPerSheet;
    if (!slot) page = pdf.addPage([612, 792]);
    const left = 20 + (slot % 2) * 288;
    const top = 772 - Math.floor(slot / 2) * (auditTagHeight + 8);
    template.innerHTML = auditTagHTML(item, false, hideActual, hidePre);
    const rows = template.content.querySelector("table").rows;
    for (const row of rows) {
      const edges = row.rowIndex === 5 ? [0, 52, 142, 194, 284] : [0, 74, 142, 213, 284];
      const rowHeight = 20;
      const height = row.rowIndex === 5 ? auditTagHeight - 5 * rowHeight : rowHeight;
      const y = top - row.rowIndex * rowHeight - height;
      let column = 0;
      for (const cell of row.cells) {
        const x = left + edges[column];
        column += cell.colSpan;
        const width = left + edges[column] - x;
        page.drawRectangle({ x, y, width, height, borderWidth: 0.25,
          borderColor: PDFLib.grayscale(0.75) });
        if (row.rowIndex === 5) {
          if (column % 2) {
            page.drawText(column === 1 ? "Stock Clerk" : "Verifier", { x: x + 4, y: y + 13, font, size: 8 });
            page.drawText("Signature:", { x: x + 4, y: y + 4, font, size: 8 });
          } else {
            page.drawLine({ start: { x: x + 3, y: y + 4 }, end: { x: x + width - 3, y: y + 4 }, thickness: 0.5 });
            if (mark && column === 2) {
              const size = mark.scaleToFit(width - 6, height - 6);
              page.drawImage(mark, { x: x + (width - size.width) / 2,
                y: y + 4 + (height - 4 - size.height) / 2, ...size });
            }
          }
          continue;
        }
        if (row.rowIndex > 0 && column % 2 === 0) {
          page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.55 });
        }
        const text = cell.textContent.trim().replace(/\s+/g, " ");
        if (!text) continue;
        // Keep names with symbols outside Helvetica's character set printable.
        if (Array.from(text).some(char => !supported.has(char.codePointAt(0)))) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil((width - 4) * 5);
          canvas.height = Math.ceil(height * 5);
          const ctx = canvas.getContext("2d");
          ctx.font = "42px Arial, sans-serif";
          ctx.textBaseline = "middle";
          ctx.fillText(text, 0, canvas.height / 2, canvas.width);
          const image = await pdf.embedPng(canvas.toDataURL());
          page.drawImage(image, { x: x + 2, y, width: width - 4, height });
          continue;
        }
        const size = Math.min(8.4, (width - 4) / font.widthOfTextAtSize(text, 1));
        const offset = row.rowIndex === 0
          ? (width - font.widthOfTextAtSize(text, size)) / 2 : 2;
        page.drawText(text, { x: x + offset, y: y + (height - size * 0.72) / 2, font, size });

      }
    }
    page.drawRectangle({ x: left, y: top - auditTagHeight, width: 284, height: auditTagHeight,
      borderWidth: 0.8, borderColor: PDFLib.grayscale(0) });
    if (slot === auditTagsPerSheet - 1) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return pdf.save();
}

let auditPreviewId = 0;
const preToggle = $("togglePreCount");
const actualToggle = $("toggleActualCount");
const zeroToggle = $("toggleZeroQuantity");
$("closeAuditPdf").addEventListener("click", () => $("auditPdfPreview").close());
$("auditPdfPreview").addEventListener("close", () => {
  auditPreviewId++;
  preToggle.onclick = null;
  actualToggle.onclick = null;
  zeroToggle.onclick = null;
  const link = $("downloadAuditPdf");
  $("auditPdfFrame").removeAttribute("src");
  if (link.href) URL.revokeObjectURL(link.href);
  link.removeAttribute("href");
});

async function previewAuditPdf(allItems, hideActual = false, hideZero = false, hidePre = false) {
  if (!allItems.length) return;
  const items = hideZero ? allItems.filter(item => Number(item.balance) !== 0) : allItems;
  const id = ++auditPreviewId;
  const frame = $("auditPdfFrame");
  const link = $("downloadAuditPdf");
  const status = $("auditPdfStatus");
  frame.hidden = link.hidden = true;
  frame.removeAttribute("src");
  if (link.href) URL.revokeObjectURL(link.href);
  link.removeAttribute("href");
  preToggle.textContent = hidePre ? "Show Pre Count" : "Hide Pre Count";
  preToggle.onclick = () => previewAuditPdf(allItems, hideActual, hideZero, !hidePre);
  actualToggle.textContent = hideActual ? "Show Actual Count" : "Hide Actual Count";
  actualToggle.onclick = () => previewAuditPdf(allItems, !hideActual, hideZero, hidePre);
  zeroToggle.textContent = hideZero ? "Show 0 Quantity" : "Hide 0 Quantity";
  zeroToggle.onclick = () => previewAuditPdf(allItems, hideActual, !hideZero, hidePre);
  if (!items.length) {
    status.textContent = "All quantities are zero. Select Show 0 Quantity to restore the tags.";
    return;
  }
  status.textContent = "Preparing inventory tags…";
  if (!$("auditPdfPreview").open) $("auditPdfPreview").showModal();
  try {
    const bytes = await createAuditPdf(items, hideActual, hidePre);
    if (id !== auditPreviewId) return;
    link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    link.download = "stock-audit-2x5-" + state.clinic + (hideZero ? "-exclude-zero" : "") + (hidePre ? "-blank-pre" : "") + (hideActual ? "-blank-actual" : "") + ".pdf";
    frame.src = link.href + "#zoom=page-fit";
    frame.hidden = link.hidden = false;
    status.textContent = items.length + " tags · " + Math.ceil(items.length / auditTagsPerSheet) + " sheet(s)";
  } catch (error) {
    console.error(error);
    if (id === auditPreviewId) status.textContent = "PDF unavailable. Check your connection and reload the dashboard.";
  }
}

function showAuditSheets(items, filename) {
  if (!items.length) return;
  const sheets = [];
  for (let i = 0; i < items.length; i += auditTagsPerSheet) {
    const tags = items.slice(i, i + auditTagsPerSheet).map(item => auditTagHTML(item)).join("");
    sheets.push(`<section class="audit-sheet">${tags}</section>`);
  }
  const area = $("receiptPrintArea");
  area.classList.add("audit-print");
  area.innerHTML = sheets.join("");
  area.dataset.imageFilename = filename;
  $("receiptModal").hidden = false;
}

/* ==========================================================
   PRINT REPORT
   ========================================================== */

function openPrintableHTML(content, existingWindow) {
  const printWindow = existingWindow || window.open(
      "",
      "_blank"
    );

  if (!printWindow) {
    alert(
      "Please allow pop-ups to print the report."
    );

    return;
  }

  printWindow.document.open();

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">

        <title>
          ${escapeHTML(clinicConfig().name)} Report
        </title>

        <style>
          body {
            font-family:
              Arial,
              sans-serif;

            color: #000;

            padding: 15px;
          }

          h2,
          h3 {
            text-align: center;
          }

          table {
            width: 100%;

            border-collapse:
              collapse;

            font-size: 11px;
          }

          th,
          td {
            border:
              1px solid #000;

            padding: 6px;

            text-align: left;
          }

          @page {
            size: A4;

            margin: 8mm;
          }
        </style>
      </head>

      <body>
        ${content}
      </body>
    </html>
  `);

  printWindow.document.close();

  printWindow.onload = () => {
    printWindow.focus();

    printWindow.print();
  };
}

/* ==========================================================
   CONFIGURATION — ADD ITEM
   ========================================================== */

function renderConfigurationForm(html) {
  $("configurationForm").innerHTML =
    html;
  $("configurationModal").hidden = false;
}

$("closeConfigurationModal").addEventListener("click", () => {
  $("configurationModal").hidden = true;
});

$("configurationModal").addEventListener("click", (event) => {
  if (event.target === $("configurationModal")) {
    $("configurationModal").hidden = true;
  }
});

$("addItemButton").addEventListener(
  "click",
  () => {
    renderConfigurationForm(`
      <form id="addStockItemForm">
        <h3>
          Add Inventory Item
        </h3>

        <label>
          Item Code

          <input
            name="item_id"
            required
          >
        </label>

        <label>
          Item Name

          <input
            name="description"
            required
          >
        </label>

        <label>
          Category

          <input
            name="category"
            required
          >
        </label>

        <label>
          Unit

          <input
            name="unit"
            required
          >
        </label>

        <label>
          Unit Price

          <input
            name="unit_price"
            type="number"
            min="0"
            step="0.01"
            value="0"
          >
        </label>

        <label>
          Beginning Quantity

          <input
            name="beginning_quantity"
            type="number"
            min="0"
            step="1"
            value="0"
            required
          >
        </label>

        <button
          class="primary-btn"
          type="submit"
        >
          Save Item
        </button>
      </form>
    `);

    $("addStockItemForm").addEventListener(
      "submit",
      addStockItem
    );
  }
);

async function addStockItem(event) {
  event.preventDefault();

  const form =
    event.currentTarget;

  const values =
    Object.fromEntries(
      new FormData(
        form
      ).entries()
    );

  const quantity =
    Number(
      values.beginning_quantity
    );

  const price =
    Number(
      values.unit_price
    );

  if (
    !Number.isInteger(quantity) ||
    quantity < 0 ||
    !Number.isFinite(price) ||
    price < 0
  ) {
    alert(
      "Enter a valid quantity and unit price."
    );

    return;
  }

  const payload = {
    item_id:
      values.item_id.trim(),

    description:
      values.description.trim(),

    category:
      values.category.trim(),

    unit:
      values.unit.trim(),

    unit_price:
      price,

    beginning_quantity:
      quantity,

    beginning_amount:
      quantity * price,

    incoming_quantity:
      0,

    incoming_amount:
      0,

    consumed_quantity:
      0,

    consumed_amount:
      0,

    expired_quantity:
      0,

    expired_amount:
      0,

    transfer_quantity:
      0,

    transfer_amount:
      0,

    ending_quantity:
      quantity,

    ending_amount:
      quantity * price,

    clinic_id: state.clinic,
    clinic_branch:
      clinicConfig().name
  };

  const { error } =
    await db
      .from(
        clinicConfig().table
      )
      .insert(
        payload
      );

  if (error) {
    alert(
      error.message
    );

    return;
  }

  alert(
    "Item added successfully."
  );

  form.reset();

  await loadStock();
  $("configurationModal").hidden = true;
}

/* ==========================================================
   CONFIGURATION — EDIT ITEM
   ========================================================== */

$("editItemButton").addEventListener(
  "click",
  () => {
    renderConfigurationForm(`
      <form id="editStockItemForm">
        <h3>
          Edit Inventory Item
        </h3>

        <label>
          Filter by Category

          <select name="category_filter">
            <option value="">All categories</option>
            ${[...new Set(state.stock.map((item) => item.category))]
              .sort((a, b) => a.localeCompare(b))
              .map((category) => `
                <option value="${escapeHTML(category)}">
                  ${escapeHTML(category)}
                </option>
              `).join("")}
          </select>
        </label>

        <label>
          Search Item
          <input type="search" id="editStockSearch" placeholder="Search by item name or code" autocomplete="off">
        </label>

        <label>
          Select Item

          <select
            name="id"
            required
          >
            <option value="">
              Select an item
            </option>

            ${state.stock.map(
              (item) => `
                <option value="${item.id}">
                  ${escapeHTML(
                    item.name
                  )}
                </option>
              `
            ).join("")}
          </select>
        </label>

        <label>
          Item Name

          <input
            name="description"
            required
          >
        </label>

        <label>
          Category

          <input
            name="category"
            required
          >
        </label>

        <label>
          Unit

          <input
            name="unit"
            required
          >
        </label>

        <label>
          Quantity on Hand

          <input
            name="ending_quantity"
            type="number"
            min="0"
            step="any"
            required
          >
        </label>

        <label>
          Unit Price

          <input
            name="unit_price"
            type="number"
            min="0"
            step="0.01"
            required
          >
        </label>

        <button
          class="primary-btn"
          type="submit"
        >
          Save Changes
        </button>
      </form>
    `);

    const form =
      $("editStockItemForm");

    function populateEditItemFields(item) {
      form.elements.description.value = item?.name || "";
      form.elements.category.value = item?.category || "";
      form.elements.unit.value = item?.unit || "";
      form.elements.ending_quantity.value = item?.balance ?? "";
      form.elements.unit_price.value = item?.price ?? "";
    }

    const search = $("editStockSearch");
    search.addEventListener("input", refreshEditItemOptions);
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });

    function refreshEditItemOptions() {
      const selectedId = form.elements.id.value;
      const selectedCategory = form.elements.category_filter.value;
      const query = search.value.trim().toLowerCase();
      const availableItems = state.stock.filter(
        (item) => (!selectedCategory || item.category === selectedCategory) &&
          (!query || item.name.toLowerCase().includes(query) ||
            String(item.code ?? "").toLowerCase().includes(query))
      );

      form.elements.id.innerHTML =
        '<option value="">' + (availableItems.length ? "Select an item" : "No matching items") + '</option>' +
        availableItems.map((item) =>
          '<option value="' + item.id + '">' +
            escapeHTML(item.name) +
          '</option>'
        ).join("");

      const selectedItem = availableItems.find(
        (item) => String(item.id) === selectedId
      );
      form.elements.id.value = selectedItem ? selectedId : "";
      if (selectedId && !selectedItem) populateEditItemFields(null);
    }

    form.elements.category_filter.addEventListener(
      "change",
      refreshEditItemOptions
    );

    form.elements.id.addEventListener(
      "change",
      () => {
        const item = state.stock.find(
          (entry) => entry.id === Number(form.elements.id.value)
        );
        populateEditItemFields(item);
      }
    );

    form.addEventListener(
      "submit",
      async (event) => {
        event.preventDefault();

        const values =
          Object.fromEntries(
            new FormData(
              form
            ).entries()
          );

        const quantity = Number(values.ending_quantity);
        const unitPrice = Number(values.unit_price);

        if (
          !Number.isFinite(quantity) ||
          quantity < 0 ||
          !Number.isFinite(unitPrice) ||
          unitPrice < 0
        ) {
          alert("Quantity and unit price must be valid non-negative numbers.");
          return;
        }

        let updateError;
        try {
          const result = await db
            .from(clinicConfig().table)
            .update({
              description: values.description.trim(),
              category: values.category.trim(),
              unit: values.unit.trim(),
              unit_price: unitPrice,
              ending_quantity: quantity,
              ending_amount: quantity * unitPrice
            })
            .eq("clinic_id", state.clinic).eq("id", Number(values.id));
          updateError = result.error;
        } catch (error) {
          console.error("Inventory update request failed.", error);
          alert(databaseFailureMessage(error));
          return;
        }

        if (updateError) {
          alert(
            databaseFailureMessage(updateError)
          );

          return;
        }

        alert(
          "Item updated successfully."
        );

        try {
          await loadStock();
        } catch (error) {
          console.error("Inventory refresh failed after saving.", error);
          alert(databaseFailureMessage(error));
        }
        $("configurationModal").hidden = true;
      }
    );
  }
);

/* ==========================================================
   STOCK MANAGEMENT
   ========================================================== */

$("manageStockButton").addEventListener(
  "click",
  () => {
    renderConfigurationForm(`
      <div class="config-card">
        <h3>
          Stock Management
        </h3>

        <p>
          Stock movement recording requires
          a database transaction that updates
          quantities and movement history
          together.
        </p>

        <p>
          Direct balance editing is not enabled
          here because it could overwrite stock
          quantities or create inaccurate
          monthly consumption reports.
        </p>
      </div>
    `);
  }
);

/* ==========================================================
   INITIALIZE
   ========================================================== */

async function initializeDashboard() {
  if (scanReleaseEntry) {
    if (state.clinic !== linkedClinic || !window.ClinicAccess.isUnlocked(linkedClinic)) {
      window.location.replace("scan-request-items.html");
      return;
    }
    document.title = "Scan Request Items";
    document.body.dataset.clinic = state.clinic;
    document.body.dataset.scanRelease = "";
    $("clinicGate").hidden = true;
    $("appShell").hidden = false;
    applyDashboardColor(clinicConfig().dashboardColor);
    $("scanReleaseHeader").hidden = false;
    $("scanReleaseHeader").querySelector(".scanner-brand").append($("sidebarLogout"));
    navigate("scanRelease");
    void initializeGuidedScan().catch((error) => {
      $("guidedPageMessage").textContent = databaseFailureMessage(error);
    });
    return;
  }

  if (!window.ClinicAccess.isUnlocked(state.clinic)) {
    $("clerkClinic").value = state.clinic;
    return;
  }
  $("sidebarClerkName").textContent = window.ClinicAccess.name();
  document.body.dataset.clinic = state.clinic;
  applyDashboardColor(clinicConfig().dashboardColor);
  setStockclerkSignature("");
  await syncClinicSignature("load");
  $('sidebarClinicName').textContent = clinicConfig().name;
  $('clinicGate').hidden = true;
  $('appShell').hidden = false;
  startDrNotifications();

  const results = await Promise.allSettled([
    loadStock(),
    loadDepartments()
  ]);

  const failedLoad = results.find(
    (result) => result.status === "rejected"
  );
  if (failedLoad) {
    showError(failedLoad.reason);
  }

  navigate(dashboardEntryPage === "dr" ? "dr" : "dashboard", false);
}

async function startClinicAccess() {
  $("retryDirectory").hidden = true;
  $("clinicDirectoryStatus").textContent = "Loading clinics…";
  if (scanReleaseEntry) clerkToggle.hidden = true;
  try {
    try {
      await loadClinicDirectory();
    } catch (error) {
      $("clinicDirectoryStatus").textContent = error?.code === "42703" ? "Clinic directory update required. Apply stock-directory-upgrade.sql in Supabase." : "Could not load clinics. Check your connection and retry.";
      $("retryDirectory").hidden = false;
      return;
    }
    const linked = Object.hasOwn(CLINICS, linkedClinic) ? linkedClinic : null;
    if (scanReleaseEntry && !linked) {
      window.location.replace("scan-request-items.html");
      return;
    }
    if (scanReleaseEntry) {
      clerkToggle.hidden = true;
      for (const option of $("clerkClinic").options) option.disabled = option.value !== linked;
    }
    if (!creatingClerk && (linked || !manualAccess)) $("clerkClinic").value = linked || "";
    if (clerkSubmit.disabled) return;
    refreshClinicFields();
    if (manualAccess) return;
    const clinic = await window.ClinicAccess.restore(db, () => manualAccess);
    if (manualAccess) return;
    if (!Object.hasOwn(CLINICS, clinic)) return;
    if (linked && linked !== clinic) {
      clerkMessage.textContent = "Log in with an account for the selected clinic.";
      return;
    }
    state.clinic = clinic;

    await initializeDashboard();
  } catch {
    if (!manualAccess) clerkMessage.textContent = "Unable to restore your session. Please log in again.";
  }
}
$("retryDirectory").addEventListener("click", startClinicAccess);
document.addEventListener("DOMContentLoaded", startClinicAccess);

db.auth.onAuthStateChange((event, session) => {
  if ($("appShell").hidden || $("sidebarLogout").disabled) return;
  if (event === "SIGNED_OUT" || (session && session.user.id !== window.ClinicAccess.userId())) {
    window.ClinicAccess.lock();
    window.location.replace(window.location.pathname);
  }
});

$("reportCards").addEventListener("click", (event) => {
  const button = event.target.closest("[data-slide-requests]");
  if (!button) return;
  const grid = $("reportCards").querySelector(".grouped-request-grid");
  if (!grid) return;
  grid.scrollBy({
    left: Number(button.dataset.slideRequests) * grid.clientWidth,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
  });
});
function receiptAcknowledgementNoteHTML() {
  return `<div class="receipt-acknowledgement-note"><img src="Please%20Acknowledge%20This%20Item.png" alt="Please acknowledge this item once you have received it. Thank you!"></div>`;
}

function thermalRequestReceiptHTML(request, items) {
  const clinicName = CLINICS[request.clinic_id]?.name || "";

  const totalQuantity =
    items.reduce(
      (sum, item) =>
        sum +
        toNumber(
          item.requested_quantity
        ),
      0
    );

  return `
    <div class="receipt-title">
      ${escapeHTML(
        clinicName
      )}

      <br>

      STOCK REQUEST RECEIPT
    </div>

    <div class="receipt-divider">
    </div>

    <div>
      Req:
      <span class="receipt-reference-value">${escapeHTML(
        request.reference_number
      )}</span>
    </div>

    <div>
      Requester:
      ${escapeHTML(request.requester_name || "—")}
    </div>

    <div>
      Department:
      ${escapeHTML(
        request.departments?.name || "—"
      )}
    </div>

    <div>
      Date:
      ${escapeHTML(
        request.request_date
          ? new Date(request.request_date + "T12:00:00").toLocaleDateString("en-PH", { dateStyle: "medium" })
          : formatDate(request.created_at)
      )}
    </div>

    <div class="receipt-divider">
    </div>

    <div class="receipt-row">
      <strong>ITEM</strong>
      <strong>QTY</strong>
    </div>

    <div class="receipt-divider">
    </div>

    ${items.map(
      (item) => `
        <div class="receipt-row receipt-item">
          <span>
            <span class="receipt-item-check" aria-hidden="true"></span>
            ${escapeHTML(
              item.item_name
            )}

            <br>

            ${escapeHTML(
              item.unit
            )}
          </span>

          <strong>
            ${formatQuantity(
              item.requested_quantity
            )}
          </strong>
        </div>
      `
    ).join("")}

    <div class="receipt-divider">
    </div>

    <strong>
      Total:
      ${formatQuantity(
        totalQuantity
      )}
    </strong>

    <div style="margin-top: 12px;">
      Receiver:
      ${escapeHTML(
        request.receiver_name || "—"
      )}
    </div>

    <div class="receipt-signature${request.stock_clerk_name ? " receipt-named-signature" : ""}">
      ${request.stock_clerk_name ? `<span class="receipt-signer-name">${escapeHTML(request.stock_clerk_name)}</span>` : ""}
      <span>Stock Clerk Signature</span>
    </div>

    <div class="receipt-signature">
      Receiver Signature
    </div>

    <div style="margin-top: 15px;">
      Encoded by ${escapeHTML(clinicName.replace(/ Clinic$/i, ""))} Stock Clerk
    </div>
    ${request.remarks ? `<div class="receipt-remarks"><strong>Remarks:</strong> ${escapeHTML(request.remarks)}</div>` : ""}
    ${receiptAcknowledgementNoteHTML()}
  `;

}

async function waitForReceiptImages(receipt) {
  if (document.fonts?.ready) await document.fonts.ready;
  await Promise.all([...receipt.querySelectorAll("img")].map(async (img) => {
    if (!img.complete) {
      await new Promise((resolve) => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      });
    }
    if (img.complete && img.naturalWidth && typeof img.decode === "function") {
      await img.decode().catch(() => {});
    }
  }));
}

$("closeSidebar").addEventListener("click", () => {
  $("sidebar").classList.remove("open");
  if (!window.matchMedia("(max-width: 768px)").matches) {
    $("appShell").classList.add("sidebar-collapsed");
  }
  $("menuToggle").focus();
});
$("sidebarLogout").addEventListener("click", async () => {
  if (!window.confirm("Log out and return to the login screen? Unsaved changes will be lost.")) return;
  const button = $("sidebarLogout");
  button.disabled = true;
  button.textContent = "Logging out...";
  try {
    const { error } = await db.auth.signOut({ scope: "local" });
    if (error) throw error;

    window.ClinicAccess.lock();
    window.location.replace(window.location.pathname);
  } catch (error) {
    alert(`Could not log out: ${databaseFailureMessage(error)}`);
    button.disabled = false;
    button.textContent = "Log out";
  }
});
function renderRequestRankings(rows) {
  const departments = new Map();
  const items = new Map();
  rows.forEach((row) => {
    const department = row.department_name || "Unassigned department";
    if (!departments.has(department)) departments.set(department, new Set());
    departments.get(department).add(JSON.stringify([row.clinic_id || state.clinic, row.request_id ?? row.reference_number]));
    const name = row.item_name || "Unnamed item";
    const unit = row.unit || "units";
    const key = JSON.stringify([row.item_code || name, unit]);
    if (!items.has(key)) items.set(key, { name, unit, quantity: 0, requests: new Set() });
    const item = items.get(key);
    item.quantity += toNumber(row.requested_quantity);
    item.requests.add(row.request_id ?? row.reference_number);
  });
  const rankedDepartments = [...departments].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).slice(0, 10);
  const rankedItems = [...items.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)).slice(0, 10);
  $("departmentRanking").innerHTML = rankedDepartments.map(([name, requests], index) => `<li><span class="ranking-position">${index + 1}</span><div><strong>${escapeHTML(name)}</strong><small>${requests.size} ${requests.size === 1 ? "request" : "requests"}</small><div class="ranking-track"><span style="width:${requests.size / rankedDepartments[0][1].size * 100}%"></span></div></div></li>`).join("") || '<li>No requests for these filters.</li>';
  $("itemRanking").innerHTML = rankedItems.map((item, index) => `<li><span class="ranking-position">${index + 1}</span><div><strong>${escapeHTML(item.name)}</strong><small>${formatQuantity(item.quantity)} ${escapeHTML(item.unit)} · ${item.requests.size} ${item.requests.size === 1 ? "request" : "requests"}</small><div class="ranking-track"><span style="width:${rankedItems[0].quantity > 0 ? Math.max(0, item.quantity / rankedItems[0].quantity * 100) : 0}%"></span></div></div></li>`).join("") || '<li>No requested items for these filters.</li>';
}
$("reportMonth").value = analyticsMonthKey(new Date());
function analyticsMonthKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((part) => part.type === "year").value}-${parts.find((part) => part.type === "month").value}`;
}
