# StockDic

Clinic inventory, stock requests, Excel imports, and printable stock audit tags.

## Setup

1. Follow [Supabase setup](SUPABASE-SETUP.md) for the schema and Edge Functions. Use the fresh install script only on an empty database.
2. Run [clinic-audit-signatures.sql](supabase/clinic-audit-signatures.sql) after setting up the clinic directory.
3. Set the project URL and publishable key in config.js. Keep all privileged keys out of the site.
4. Serve the root HTML, JS, CSS and PNG files over HTTPS. For local testing, run `./serve-local.ps1` in PowerShell and visit http://localhost:8080.

Registration is open. Anyone who joins a clinic can access its stock and use, replace or remove its shared signature. Restrict enrollment before using sensitive data.

## Stock audit

In Configuration, draw a signature or import a PNG and select **Save to clinic**. Print All creates 20 tags per letter sheet. The preview can skip zero quantities or leave the actual count blank. Each tag has separate clerk and verifier signing spaces.
