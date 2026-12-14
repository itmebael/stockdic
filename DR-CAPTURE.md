# Delivery receipt capture

Follow [the SQL setup guide](SUPABASE-SETUP.md) and deploy the updated read-receipt function. Open dr-capture.html and select a clinic, or use Camera / Scan DR on the clinic dashboard. A direct camera link takes the form dr-capture.html?clinic=UUID using the registered clinic ID. The queue at dr-queue.html uses the same directory.

The receipt reader matches names from stock_clinics. An administrator can add alternative spellings in the receipt_aliases text array. Unrecognized destinations require manual verification. Check the original photo, destination, item quantities and encoder before saving. The receipt does not change stock quantities.

Photos go to the private clinic-dr bucket under the clinic ID. Public uploads start pending acknowledgment. The clerk can acknowledge them from the dashboard, which removes them from the queue and keeps the receipt record.
## Roboflow setup

1. Set the `ROBOFLOW_API_KEY` secret in Supabase Edge Functions (never in config.js or browser code).
2. Deploy `supabase/functions/read-receipt/index.ts` to the existing project:
   `supabase functions deploy read-receipt --project-ref duyhejnrqrsuecviuley`
3. The function uses the standard server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment variables. It temporarily uploads the receipt to the private clinic-dr bucket, creates a 180-second signed URL, calls Roboflow with api_key in the server-side JSON body, then removes the temporary image. Saving the reviewed receipt still uploads its permanent photo separately.
4. Test a real scan and confirm the workflow returns one object containing dr_no, delivered_to, delivery_date and items (quantity/description). Direct, wrapped outputs and JSON-string output objects are supported. parse_error anywhere in the response triggers the incomplete scan notice. Missing/invalid dates and quantities remain blank for manual review. Ambiguous multiple receipt objects are rejected.

The function follows the existing login-free clinic access model (`verify_jwt = false`); it is a public inference endpoint. Configure gateway rate limits for the intended deployment. No API key is returned to the browser. A missing server secret returns a configuration error and manual entry remains available. Both camera captures and uploaded photos use this endpoint.

Validation: `node tests/dr-parser.test.cjs`. Also test workflow errors, missing server secret, parse_error, destination mismatch, invalid quantities and a full camera-to-save flow. Live inference requires deployment and the Roboflow secret.
