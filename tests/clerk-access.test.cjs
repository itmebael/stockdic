const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const accounts = new Map();
let register;
const clinics = new Map();
const admin = { from(table) {
  assert.equal(table, "stock_clinics");
  return { select: () => ({ eq: (field, value) => ({
    maybeSingle: async () => ({ data: [...clinics.values()].find(row => row[field] === value) })
  }), limit: async count => { assert.equal(count, 0); return { data: [] }; } }) };
}, auth: { admin: {
  async createUser({ email, password, app_metadata, email_confirm }) {
    assert.equal(email_confirm, true);
    if (accounts.has(email)) return { error: { code: "email_exists" } };
    if (app_metadata.new_clinic_name) {
      const id = app_metadata.stock_clinic;
      clinics.set(id, { id, name_key: app_metadata.new_clinic_name.toLowerCase().replace(/ clinic$/, ""),
        color: app_metadata.new_clinic_color });
    }
    accounts.set(email, { password, user: { id: String(accounts.size), app_metadata } });
    return {};
  }
} } };
const source = read("supabase/functions/register-clerk/index.ts").replace(/^import .*;/, "");
vm.runInNewContext(stripTypeScriptTypes(source), {
  Response, TextEncoder, crypto, createClient: () => admin,
  Deno: { serve(handler) { register = handler; }, env: { get() { return "mock"; } } }
});

function browser() {
  const window = {};
  vm.runInNewContext(read("clinic-access.js"), { window, crypto, TextEncoder });
  return window.ClinicAccess;
}

function client() {
  let user = null;
  return {
    functions: { async invoke(name, { body }) {
      assert.equal(name, "register-clerk");
      const result = await register(new Request("https://example.invalid", {
        method: "POST", body: JSON.stringify(body)
      }));
      return result.ok ? { data: await result.json() } : { error: { context: result } };
    } },
    auth: {
      async signInWithPassword({ email, password }) {
        const account = accounts.get(email);
        if (!account || account.password !== password) return { error: true };
        user = account.user;
        return { data: { user } };
      },
      async getSession() { return { data: { session: user && { user } } }; },
      async getUser() { return { data: { user } }; },
      async signOut() { user = null; }
    }
  };
}

(async () => {
  const endpoint = "https://example.invalid/register-clerk";
  const health = await register(new Request(endpoint));
  assert.equal(health.status, 200);
  assert.match((await health.json()).message, /ready/);
  const preflight = await register(new Request(endpoint, { method: "OPTIONS" }));
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(accounts.size, 0);
  for (const [status, message] of [[404, /Deploy the function/], [401, /JWT verification/]]) {
    const missing = { functions: { invoke: async () => ({ error: { context: Response.json({}, { status }) } }) } };
    await assert.rejects(browser().login(missing, "new", "Tester", "test-only-password", true), message);
  }
  const first = browser(), second = browser();
  const db = client(), other = client();
  const password = "synthetic-password";
  const original = await first.login(db, "new", "  Test  Clerk ", password, true, { name: "Test Clinic", color: "#145778" });
  assert.equal(first.name(), "Test Clerk");
  assert(first.isUnlocked(original));
  assert(!first.isUnlocked("ane"));
  await assert.rejects(second.login(other, original, "test clerk", password, true), /registered/);
  await assert.rejects(second.login(other, "ane", "Test Clerk", password, false), /log in/);
  await assert.rejects(second.login(other, original, "Test Clerk", "bad-password", false), /log in/);
  await assert.rejects(second.login(other, "unknown", "Test Clerk", password, true), /clinic/);
  await second.login(other, original, "test clerk", password, false);
  assert.equal(second.userId(), first.userId());
  assert.equal(await browser().restore(other), original);
  await other.auth.signOut();
  second.lock();
  assert(!second.isUnlocked(original));
  assert.equal(await browser().restore(other), null);
  assert.equal(await browser().restore(db), original);
  const details = { name: "North Clinic", color: "#2357ab" };
  const id = await second.login(other, "new", "Test Clerk", password, true, details);
  assert.equal(clinics.get(id).color, details.color);
  assert.equal(await browser().restore(other), id);
  await assert.rejects(browser().login(client(), "new", "Test", password, true, { ...details, name: "north" }), /exists/);
  await assert.rejects(browser().login(client(), "new", "Test", password, true, { ...details, color: "bad" }), /color/);
  await assert.rejects(browser().login(client(), "new", "Test", password, true, { ...details, name: "test" }), /exists/);
  assert.equal(await browser().login(client(), id, "Second Clerk", password, true), id);
  assert.equal(await browser().login(client(), id, "Test Clerk", password, false), id);
  console.log("Stock clerk registration and session tests passed.");
})();
