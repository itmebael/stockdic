# Stock clerk accounts

Deploy the registration function before publishing the updated dashboard. The previous shared clinic passwords and saved browser unlocks no longer open the dashboard. Each clerk needs to register once.

## Deployment

Follow [the SQL setup guide](SUPABASE-SETUP.md). Use the directory upgrade on the existing Stock installation or the fresh SQL on an empty database.

Use an authenticated Supabase CLI with access to the dashboard project. Run this command from the Stock folder.

```powershell
supabase functions deploy register-clerk --project-ref duyhejnrqrsuecviuley --no-verify-jwt
```

The function accepts public registration because applicants have no session yet. It uses the server-side Supabase service role to create a confirmed password account. Keep that key exclusively on the server. No changes to the project's global email confirmation setting are required.

Publish the complete updated static app, including config.js, over HTTPS or localhost.

[Supabase function deployment](https://supabase.com/docs/guides/functions/deploy) and [admin account creation](https://supabase.com/docs/reference/javascript/auth-admin-createuser) describe the deployment and server API.

## Sign in

Select Create account. Enter the stock clerk's name, a password of at least eight characters, and the clinic. The dashboard opens after successful signup. On another device use Log in with the same name, password and clinic. Names ignore case and extra spaces. Clerks with identical names in one clinic should use a middle name or initial to distinguish their accounts.

The internal login address is derived from the normalized name and clinic. It cannot receive email. Password resets require administrator assistance. Clinical assignments and display names come from server-managed app metadata. Logout ends the session on this device.

## Add a clinic

Select Create account, choose + Add new clinic in the Clinic menu, enter the name, and choose the default color. Submitting the form creates the first clerk and the clinic together. The name and color appear in the public directory. Other clerks can select the clinic by name when registering. Configuration changes the dashboard color for this clinic across devices.

All registered clinics use the same inventory, receipt, scanning, analytics, department request, buffer and audit workflows.

Select a stock card to set or clear its target and reorder level. Supabase shares these settings across the clinic. Until both values are set, the card shows a neutral ring and no stock status. The request summary is under Request overview below the cards.

## Access scope

Anyone may register for any listed clinic. This does not verify employment. On a fresh installation, dashboard inventory writes and request history are scoped to the authenticated clerk's assigned clinic. Authenticated scanner and public camera access are described in the setup guide.

## Local checks

Run `node tests/clerk-access.test.cjs` with Node 22.14 or later. This simulates Supabase Auth and exercises the registration function and browser code without creating live accounts.
