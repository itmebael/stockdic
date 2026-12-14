Old DR batch upload

Open DR Receipt → Add old DR → Upload / Scan DRs. Select multiple JPG, PNG or WebP images (up to 10 MB each). The queue calls the existing receipt OCR function one image at a time. Stop scanning cancels the current request and skips unprocessed images; completed results remain available for review.

When scanning finishes, the dialog switches to review. Swipe horizontally, use the arrow buttons, or focus the slide strip and use the keyboard arrows. Each slide retains its own original File, image preview, extracted fields and editable item rows. Receipts recognized as a different clinic are skipped. Missing destinations and OCR failures require manual review and explicit clinic confirmation before saving. PDFs are not supported by batch OCR; use Manual entry for a PDF attachment.

Check the image and details and tick the review checkbox on each receipt. Editing any field clears its review checkbox. Save reviewed receipts saves only checked receipts, in order. Each original image is uploaded to the active clinic's private clinic-dr folder and its unique path is stored on that receipt's vaccine_dr_requests row. Clinic IDs and destination names come from Supabase. Inventory quantities are not changed.

Existing DR numbers in the same clinic are skipped, including repeats within a batch after the first copy is saved. Supabase also enforces a unique receipt number per clinic. Failed uploads do not insert records. Failed inserts attempt cleanup under the existing policy that permits removing only unattached files. Failed receipts remain editable for retry; saved and skipped receipts are not submitted again. Closing discards unsaved files and refreshes the dashboard if records were saved.

Validation: node tests/dr-batch.test.cjs. Covers sequential reads, wrong-clinic skips, failed/unknown OCR results, unsupported files, cancellation, validation, clinic folder mapping, image/record pairing, duplicate saves, upload failure, lookup failure and insert cleanup.

Browser acceptance check: upload three different receipt images including a different-clinic image; verify sequential progress, skipped clinic, correct image on each slide, swipe/arrow navigation, editing and review checkbox reset. Save reviewed receipts and reopen the records to verify attachments. Test scan cancellation, failed OCR, duplicate DR numbers and a failed save followed by retry. Live OCR and database saves require the deployed Supabase receipt function and its existing credentials.
Each receipt has an Already acknowledged checkbox, checked by default. Uncheck it to keep that receipt pending. Apply migration 202611060003_old_dr_acknowledgment_choice.sql so the database respects unchecked uploads.
