"use strict";

const stockOverview = (() => {
  const grid = $("stockCards");
  const dialog = $("stockLevels");
  const form = $("stockLevelForm");
  const previous = $("stockBack");
  const next = $("stockForward");
  let first = 0;
  let size = 12;
  let loaded = false;
  let editing;
  let touch;

  function levels(item) {
    return Number.isFinite(item.target) && Number.isFinite(item.reorder) &&
      item.target > item.reorder && item.reorder >= 0 ? item : null;
  }
  function card(item, index) {
    const limits = levels(item);
    const quantity = formatQuantity(item.balance);
    const percent = limits ? Math.min(100, Math.max(0, item.balance / limits.target * 100)) : 0;
    const status = !limits ? "" : item.balance <= 0 ? "Out of Stock" :
      item.balance <= limits.reorder ? "Low Stock" : "In Stock";
    const info = limits
      ? `<span class="stock-badge">${status}</span>
         <span class="stock-thresholds">Target ${formatQuantity(limits.target)} <i>·</i> Reorder at ${formatQuantity(limits.reorder)}</span>`
      : '<span class="stock-setup">Set stock levels</span>';
    const title = item.name + (item.code ? " · " + item.code : "");
    return `<button type="button" class="stock-tile" data-index="${first + index}"
              data-status="${status}" title="${escapeHTML(title)}" aria-haspopup="dialog">
      <span class="stock-name">${escapeHTML(item.name)}</span>
      <span class="stock-ring" style="--filled:${percent}%">
        <strong style="--digits:${Math.max(4, quantity.length)}">${escapeHTML(quantity)}</strong>
        <span>units on hand</span>
      </span>
      ${info}
    </button>`;
  }

  function draw() {
    if (!loaded || !grid.clientWidth) return;
    const count = state.stock.length;
    size = Number(getComputedStyle(grid).getPropertyValue("--columns")) * 3 || 12;
    first = Math.max(0, Math.min(Math.floor(first / size), Math.ceil(count / size) - 1) * size);
    const end = Math.min(count, first + size);
    grid.innerHTML = count ? state.stock.slice(first, end).map(card).join("") :
      '<p class="stock-empty">No stock items yet. Add an item in Configuration or import an Excel file in Inventory.</p>';
    previous.disabled = first === 0;
    next.disabled = end === count;
    $("stockRange").textContent = count ? `${first + 1}–${end} of ${count} items` : "0 items";
  }

  function move(direction) {
    if (direction < 0 ? previous.disabled : next.disabled) return;
    first += size * direction;
    draw();
  }
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  grid.addEventListener("touchstart", e => {
    touch = e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  grid.addEventListener("touchend", e => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.clientX;
    const dy = e.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
  }, { passive: true });

  let lastWidth = 0;
  new ResizeObserver(([entry]) => {
    if (lastWidth !== entry.contentRect.width) {
      lastWidth = entry.contentRect.width;
      draw();
    }
  }).observe(grid);

  grid.addEventListener("click", event => {
    const button = event.target.closest(".stock-tile");
    if (!button) return;
    editing = state.stock[Number(button.dataset.index)];
    const saved = levels(editing);
    $("stockLevelItem").textContent = [editing.name, editing.code, editing.unit].filter(Boolean).join(" · ");
    form.elements.target.value = saved?.target ?? "";
    form.elements.reorder.value = saved?.reorder ?? "";
    $("clearLevels").hidden = !saved;
    $("stockLevelError").textContent = "";
    dialog.showModal();
  });

  async function save(value) {
    const item = editing;
    const buttons = form.querySelectorAll("button");
    buttons.forEach(button => button.disabled = true);
    try {
      const { data, error } = await db.from(clinicConfig().table).update({
        stock_target: value?.target ?? null, reorder_level: value?.reorder ?? null
      }).eq("id", item.id).eq("clinic_id", state.clinic).select("stock_target,reorder_level").single();
      if (error) throw error;
      const current = state.stock.find(row => row.id === item.id);
      if (current) {
        current.target = data.stock_target == null ? null : Number(data.stock_target);
        current.reorder = data.reorder_level == null ? null : Number(data.reorder_level);
      }
      if (editing === item) dialog.close();
      draw();
      grid.querySelector('[data-index="' + state.stock.indexOf(current) + '"]')?.focus({ preventScroll: true });
    } catch (error) {
      $("stockLevelError").textContent = databaseFailureMessage(error);
    } finally {
      buttons.forEach(button => button.disabled = false);
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    const target = form.elements.target.valueAsNumber;
    const reorder = form.elements.reorder.valueAsNumber;
    if (!(target > reorder && reorder >= 0)) {
      $("stockLevelError").textContent = "The target must be higher than the reorder level.";
      return;
    }
    save({ target, reorder });
  });
  $("clearLevels").addEventListener("click", () => save(null));
  $("cancelLevels").addEventListener("click", () => dialog.close());


  return {
    render() { loaded = true; draw(); },
    failed() {
      loaded = false;
      grid.textContent = "Inventory could not be loaded. Reopen Dashboard to retry.";
      $("stockRange").textContent = "";
      previous.disabled = next.disabled = true;
    }
  };
})();
