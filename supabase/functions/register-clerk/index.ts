import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (status: number, message: string) =>
  Response.json({ message }, { status, headers });

async function handleRegistration(request: Request) {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply(503, "Supabase server configuration is missing.");
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (request.method === "GET") {
    const { error } = await admin.from("stock_clinics")
      .select("id,name_key,directory_id,dashboard_color,receipt_aliases").limit(0);
    if (error) return reply(503, "Check the clinic directory upgrade in SQL Editor.");
    return reply(200, "Registration endpoint and clinic directory are ready.");
  }
  if (request.method !== "POST") return reply(405, "Use POST.");
  const body = await request.json().catch(() => null);
  if (typeof body?.name !== "string" || typeof body.password !== "string" ||
      typeof body.clinic !== "string") {
    return reply(400, "Enter a name, password and clinic.");
  }
  const name = body.name.normalize("NFKC").trim().replace(/\s+/g, " ");
  const password = body.password;
  let clinic = body.clinic;
  if (!name || name.length > 100 || password.length < 8 ||
      !password.trim() || new TextEncoder().encode(password).length > 72) {
    return reply(400, "Use a valid name and a password of 8 to 72 bytes.");
  }
  const details: Record<string, string> = {};
  if (clinic === "new") {
    const label = typeof body.clinicName === "string"
      ? body.clinicName.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
    const key = label.toLowerCase().replace(/ clinic$/, "");
    if (!label || label.length > 80 || typeof body.color !== "string" || !/^#[0-9a-f]{6}$/i.test(body.color)) {
      return reply(400, "Enter a clinic name and choose a color.");
    }
    const { data, error } = await admin.from("stock_clinics").select("id").eq("name_key", key).maybeSingle();
    if (error) return reply(503, "The clinic directory is unavailable.");
    if (data) {
      return reply(409, "This clinic already exists. Choose it from the clinic list.");
    }
    clinic = crypto.randomUUID();
    details.new_clinic_name = label;
    details.new_clinic_color = body.color;
  } else {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(clinic)) return reply(400, "Choose a valid clinic.");
    const { data, error } = await admin.from("stock_clinics").select("id").eq("id", clinic).maybeSingle();
    if (error) return reply(503, "The clinic directory is unavailable.");
    if (!data) return reply(400, "Choose a valid clinic.");
  }
  // Keep the internal identifier in sync with clinic-access.js.
  const bytes = new TextEncoder().encode(clinic + ":" + name.toLowerCase());
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const email = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("") + "@clerks.invalid";
  const { error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: { stock_clinic: clinic, stock_clerk: name, ...details },
  });
  if (error) {
    if (error.code === "email_exists" || error.code === "user_already_exists") {
      return reply(409, "That name is registered at this clinic. Log in or include your middle name.");
    }
    if (error.code === "weak_password") return reply(400, "Choose a stronger password.");
    if (error.status === 429) return reply(429, "Too many registration attempts. Please try again later.");
    console.error("Registration failed", error.status, error.code);
    return reply(500, "Account creation failed. Check Supabase Auth logs and the clinic registration trigger.");
  }
  return Response.json({ clinic }, { status: 201, headers });
}

Deno.serve(async request => {
  try {
    return await handleRegistration(request);
  } catch {
    return reply(503, "The registration service could not reach Supabase. Try again later.");
  }
});
