# Stock setup for the new Supabase project

Project **duyhejnrqrsuecviuley** is configured in `config.js`. This app serves static HTML and JavaScript. It reads its publishable key and URL from that file. No Next.js build is required.

## 1. Choose one SQL file

Open the [project SQL Editor](https://supabase.com/dashboard/project/duyhejnrqrsuecviuley/sql/new) with an administrator account. Back up an existing database before installing a schema change.

- **Existing Stock project** — If you installed the previous Stock SQL, run [stock-directory-upgrade.sql](supabase/stock-directory-upgrade.sql) once. This is the path for the configured project as checked on December 14, 2026. The script retains old tables and records, but the app lists only clinics from `stock_clinics`. Old preset identities, records and QR codes are not reassigned to newly registered clinics. Export any legacy inventory you need before switching, then use Import Stock and reprint the QR labels.
- **Empty project** — Run [stock-fresh-install.sql](supabase/stock-fresh-install.sql) once. The installation starts with no clinics, staff, departments or stock. Skip the historical migrations.

Run only one complete file. Each file uses a single transaction. After the upgrade, verify that `select name from public.stock_clinics order by name;` returns only clinics created during registration.

## 2. Enable account creation

Use a [Supabase CLI](https://supabase.com/docs/guides/functions/deploy) authenticated for this project. Run these commands in the folder containing the `supabase` directory.

```sh
supabase login
supabase functions deploy register-clerk --project-ref duyhejnrqrsuecviuley --no-verify-jwt
```

Keep email/password login enabled in Supabase Auth. Registration uses the Edge Function to create a confirmed account with server-assigned clinic metadata. No confirmation email is delivered. Do not put a service role key, database password or personal access token in a browser file.

## 3. Optional receipt recognition

Set `ROBOFLOW_API_KEY` in [Edge Function secrets](https://supabase.com/dashboard/project/duyhejnrqrsuecviuley/functions/secrets) if you want image recognition. Then deploy the reader.

```sh
supabase functions deploy read-receipt --project-ref duyhejnrqrsuecviuley --no-verify-jwt
```

The reader sends a time-limited image link to the configured Roboflow workflow. Confirm that this is appropriate for your receipts. Manual entry remains available without the reader.

## 4. Check the app

Serve the updated static app over HTTPS or localhost. Publish the contents of the site folder in the deployment ZIP including config.js, dr-capture.html and the clinic selection pages. Keep the backend setup files out of the public web root.

1. Select **Create account** and enter the stock clerk name, password, new clinic name and color. Subsequent clerks can choose an existing clinic.
2. Add an item under Configuration or use Inventory → Import Stock. Check the dashboard and Stock Audit.
3. Add a department in Request Items before using scan-request-items.html. Use dr-capture.html for receipt capture and dr-queue.html for the shared queue.
4. Log out and check a second clinic. Its inventory should be independent.

Every registered clinic uses the same inventory, Stock Audit, requests, QR, analytics, monthly buffer and receipt workflows. Dashboard colors, reorder levels and stock targets are shared through Supabase. Previous browser overrides are not imported. Temporary signature drawings clear on refresh or logout.

## Access to review before launch

Registration is open to anyone who chooses a clinic. The system does not verify employment. Scanning requests and looking up inventory require a clerk signed in to the matching clinic. On existing directory installations run supabase/clinic-isolation.sql once in the SQL Editor and publish the updated site together. Signed-out receipt capture supports manual entry only for inventory descriptions. Public camera pages can upload receipts and check receipt numbers. The queue shows pending numbers, clinics and timestamps. Public visitors cannot directly read the request history or download private attachments through the database policies. Anonymous failed camera uploads may need an administrator to clean up orphan files.

Keep these public workflows behind appropriate access controls if the site will be exposed to the internet. Review rate limits for both public functions. See [Supabase API key guidance](https://supabase.com/docs/guides/getting-started/api-keys).
