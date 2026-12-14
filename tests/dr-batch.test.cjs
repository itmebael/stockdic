const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const context = { window: {}, DrParser: { clinicFor: value => ({ ANE: 'ane', PASAY: 'pasay', MANILA: 'manila' })[value] || null } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dr-batch-core.js'), 'utf8'), context);
const { scanQueue, validate, saveReceipt } = context.window.DrBatch;
const image = name => ({ name, type: 'image/jpeg', size: 100 });
const entry = name => ({ file: image(name), status: 'waiting' });
const ready = (name, number = name) => ({
  file: image(name), status: 'ready', reviewed: true, destination: 'ane',
  draft: { drNumber: number, date: '2026-11-06', items: [{ vaccine: 'Test vaccine', quantity: 3 }] }
});
function client(options = {}) {
  const uploads = [], inserts = [], removed = [], rows = [];
  const bucket = {
    upload: async (path, file) => { uploads.push({ path, file }); return { error: options.uploadError || null }; },
    remove: async paths => { removed.push(...paths); return {}; }
  };
  const db = {
    storage: { from: () => bucket },
    from: () => ({
      select: () => ({ eq: (_, clinicId) => ({ ilike: async () => ({ data: rows.filter(row => row.clinic_id === clinicId), error: options.lookupError || null }) }) }),
      insert: values => ({ select: () => ({ single: async () => {
        inserts.push(values);
        if (options.insertError) return { error: options.insertError };
        rows.push(values);
        return { data: { id: rows.length } };
      } }) })
    })
  };
  return { db, uploads, inserts, removed };
}

module.exports = (async () => {
  let active = 0, maxActive = 0;
  const entries = ['one', 'wrong', 'failed', 'unknown'].map(entry);
  entries.push({ file: { name: 'bad.pdf', type: 'application/pdf', size: 10 }, status: 'waiting' });
  await scanQueue(entries, 'ane', async file => {
    active++;
    maxActive = Math.max(active, maxActive);
    await Promise.resolve();
    active--;
    if (file.name === 'failed') throw new Error('OCR unavailable');
    return { deliveredTo: file.name === 'wrong' ? 'PASAY' : file.name === 'unknown' ? '' : 'ANE', drNumber: file.name };
  }, { aborted: false }, () => {});
  assert.equal(maxActive, 1);
  assert.equal(entries.map(item => item.status).join(','), 'ready,skipped,ready,ready,skipped');
  assert.equal(entries[0].file.name, 'one');
  assert.equal(entries[0].parsed.drNumber, 'one');
  assert.equal(entries[1].destination, 'pasay');
  assert.equal(entries[2].message.includes('OCR unavailable'), true);
  const signal = { aborted: false }, cancelled = ['first', 'second'].map(entry);
  let calls = 0;
  await scanQueue(cancelled, 'ane', async () => { calls++; signal.aborted = true; return {}; }, signal, () => {});
  assert.equal(calls, 1);
  assert.equal(cancelled.every(item => item.status === 'skipped'), true);
  assert.throws(() => validate({ ...ready('one'), reviewed: false }, 'ane'), /confirm/);
  assert.throws(() => validate({ ...ready('one'), destination: 'pasay' }, 'ane'), /another clinic/);
  const invalid = ready('invalid');
  invalid.draft.date = '2026-02-31';
  assert.throws(() => validate(invalid, 'ane'), /valid delivery date/);
  invalid.draft.date = '2026-11-06';
  invalid.draft.items[0].quantity = 0;
  assert.throws(() => validate(invalid, 'ane'), /positive whole quantity/);
  const c = client(), first = ready('first.jpg', 'DR-1'), second = ready('second.jpg', 'DR-2');
  await saveReceipt(first, 'ane', c.db, () => 'first-id');
  await saveReceipt(second, 'ane', c.db, () => 'second-id');
  assert.equal(c.uploads[0].file, first.file);
  assert.equal(c.uploads[1].file, second.file);
  assert.equal(c.inserts[0].dr_path, 'ane/first-id.jpg');
  assert.equal(c.inserts[1].dr_path, 'ane/second-id.jpg');
  assert.equal(c.inserts[0].dr_number, 'DR-1');
  assert.equal(c.inserts[1].dr_number, 'DR-2');
  assert.ok(c.inserts[0].acknowledged_at);
  assert.equal(first.status, 'saved');
  const duplicate = ready('duplicate', ' dr-1 ');
  await saveReceipt(duplicate, 'ane', c.db, () => 'duplicate-id');
  assert.equal(duplicate.status, 'skipped');
  assert.equal(c.uploads.length, 2);
  const otherClinic = { ...ready('other-clinic', 'DR-1'), destination: 'pasay' };
  await saveReceipt(otherClinic, 'pasay', c.db, () => 'other-clinic-id');
  assert.equal(otherClinic.status, 'saved');
  assert.equal(c.inserts[2].clinic_id, 'pasay');
  const pending = { ...ready('pending', 'DR-3'), alreadyAcknowledged: false };
  await saveReceipt(pending, 'ane', c.db, () => 'pending-id');
  assert.equal(pending.status, 'saved');
  assert.equal(c.inserts[3].acknowledged_at, null);
  await assert.rejects(() => saveReceipt(first, 'ane', c.db, () => 'retry'), /not available/);
  const failed = client({ insertError: new Error('Database unavailable') });
  const retry = ready('retry');
  await assert.rejects(() => saveReceipt(retry, 'ane', failed.db, () => 'orphan'), /Database unavailable/);
  assert.equal(failed.removed.join(','), 'ane/orphan.jpg');
  assert.equal(retry.status, 'ready');
  const uploadFailed = client({ uploadError: new Error('Upload failed') });
  await assert.rejects(() => saveReceipt(ready('upload'), 'ane', uploadFailed.db, () => 'upload'), /Upload failed/);
  assert.equal(uploadFailed.inserts.length, 0);
  const lookupFailed = client({ lookupError: new Error('Lookup failed') });
  const cachedDuplicate = { ...ready('cached', ' dr-1 '), reviewed: false };
  await saveReceipt(cachedDuplicate, 'ane', lookupFailed.db, () => 'unused', [{ clinic_id: 'ane', dr_number: 'DR-1' }]);
  assert.equal(cachedDuplicate.status, 'skipped');
  assert.equal(lookupFailed.uploads.length, 0);
  assert.equal(lookupFailed.inserts.length, 0);
  await assert.rejects(() => saveReceipt(ready('lookup'), 'ane', lookupFailed.db, () => 'lookup'), /Lookup failed/);
  assert.equal(lookupFailed.uploads.length, 0);
  console.log('Batch DR queue, clinic filtering, cancellation, validation, image pairing, duplicates and save failure checks passed.');
})();
