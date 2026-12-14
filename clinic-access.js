"use strict";

window.ClinicAccess = (() => {
  let clerk = null;

  async function login(db, clinic, rawName, password, register, newClinic) {
    const name = rawName.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!name || name.length > 100) throw new Error("Enter your stock clerk name.");
    if (!crypto.subtle) throw new Error("Use HTTPS or localhost to sign in.");
    if (register) {
      if (password.length < 8 || !password.trim() || new TextEncoder().encode(password).length > 72) {
        throw new Error("Use at least 8 characters and no more than 72 bytes for your password.");
      }
      const { data: created, error } = await db.functions.invoke("register-clerk", {
        body: { clinic, name, password, clinicName: newClinic?.name, color: newClinic?.color }
      });
      if (error) {
        const result = await error.context?.json?.().catch(() => null);
        if (error.context?.status === 404 || result?.code === "NOT_FOUND") {
          throw new Error("Supabase could not find register-clerk. Deploy the function in this project's Edge Functions dashboard.");
        }
        if (error.context?.status === 401) {
          throw new Error("Supabase requires a login for signup. Check JWT verification for register-clerk.");
        }
        throw new Error(result?.message || "Could not reach register-clerk. Check the registration endpoint and your network connection.");
      }
      if (clinic === "new") {
        if (!created?.clinic) throw new Error("Reload the clinic directory and log in.");
        clinic = created.clinic;
      }
    }
    // This identifier matches register-clerk. No personal email is collected.
    const bytes = new TextEncoder().encode(clinic + ":" + name.toLowerCase());
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const email = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("") + "@clerks.invalid";
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw new Error(register ? "Account created. Switch to Log in and try again." :
      "Could not log in. Check your name, password and clinic.");
    const profile = data.user.app_metadata;
    if (profile?.stock_clinic !== clinic || !profile.stock_clerk) {
      await db.auth.signOut({ scope: "local" });
      throw new Error("This account is not assigned to that clinic.");
    }
    clerk = data.user;
    return clinic;
  }

  async function restore(db, cancelled = () => false) {
    const { data: { session } } = await db.auth.getSession();
    if (!session || cancelled()) return null;
    const { data, error } = await db.auth.getUser();
    if (cancelled() || error || !data.user?.app_metadata?.stock_clerk) return null;
    clerk = data.user;
    return clerk.app_metadata.stock_clinic;
  }

  return Object.freeze({
    login, restore,
    isUnlocked: clinic => clerk?.app_metadata.stock_clinic === clinic,
    name: () => clerk?.app_metadata.stock_clerk,
    userId: () => clerk?.id,
    lock: () => { clerk = null; }
  });
})();
