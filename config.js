
window.STOCK_DICTIONARY_CONFIG = {
  supabaseUrl: "https://duyhejnrqrsuecviuley.supabase.co",
  supabaseAnonKey: "sb_publishable_ej2OXSj6cXUADEvS4dCIaA__lNuLM_F"
};

// The public directory contains only clinics created through registration.
window.loadStockClinics = async function () {
  const {supabaseUrl, supabaseAnonKey} = window.STOCK_DICTIONARY_CONFIG;
  const rows = [];
  for (let start = 0; ; start += 500) {
    // The public directory must not wait for a stored login to refresh.
    const url = new URL("/rest/v1/stock_clinics", supabaseUrl);
    url.search = new URLSearchParams({select:"id,name,color,dashboard_color,receipt_aliases",
      order:"name.asc,id.asc", offset:start, limit:500});
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let data;
    try {
      const response = await fetch(url, {headers:{apikey:supabaseAnonKey},
        cache:"no-store", signal:controller.signal});
      data = await response.json();
      if (!response.ok || !Array.isArray(data)) throw data || new Error("Directory unavailable");
    } finally {
      clearTimeout(timer);
    }
    for (const row of data) {
      rows.push({ id: row.id, requestClinicId: row.id, name: row.name, color: row.color,
        dashboardColor: row.dashboard_color, aliases: row.receipt_aliases || [], table: "stock_clinic_items" });
    }
    if (data.length < 500) return rows;
  }
};
