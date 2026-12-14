'use strict';
(async function () {
  const initial = new URLSearchParams(location.search).get("clinic");
  const el = id => document.getElementById(id);
  let file = null, previewUrl = null, stream = null, busy = false;
  let client;
  let tableMatchText = '';
  let inventory = [], inventoryRequest = 0, destinationMismatch = false;
  function database() {
    if (!client) {
      const config = window.STOCK_DICTIONARY_CONFIG;
      client = window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey);
    }
    return client;
  }
  const directory = await window.loadStockClinics(database());
  DrParser.setClinics(directory);
  const clinics = Object.fromEntries(directory.map(row => [row.id, row]));
  if (!Object.hasOwn(clinics,initial)) {
    document.body.replaceChildren();
    const heading = document.createElement("h1");
    heading.textContent = directory.length ? "Choose a clinic" : "Create a clinic during account registration first.";
    document.body.append(heading);
    for (const row of directory) {
      const link = document.createElement("a");
      link.href = "dr-capture.html?clinic=" + encodeURIComponent(row.id);
      link.textContent = row.name;
      document.body.append(link, document.createElement("br"));
    }
    return;
  }
  const destinationLabel = clinics[initial].name;
  const acceptedDestinations = [destinationLabel, ...clinics[initial].aliases];
  document.title = clinics[initial].name + ' | Capture DR Receipt';
  document.body.innerHTML = `<aside class="capture-queue-sidebar"><a class="capture-queue-link" href="dr-queue.html?clinic=${initial}" aria-label="Open DR queue" title="DR Queue"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5h12M9 12h12M9 19h12M3 4h2v3M3 12h2l-2 2h2M3 18h2v3H3"/></svg><span>DR Queue</span></a></aside><main><h1><span id="captureClinic"></span> · DR Receipt</h1><p>Photograph the whole receipt in good light. Review the detected fields before saving.</p><div class="layout"><section><h2>1. Photograph receipt</h2><div class="actions"><button id="camera" type="button">Open camera</button><button id="snap" type="button" hidden>Take photo</button><button id="stop" type="button" hidden>Close camera</button></div><label>Or take / upload a photo<input id="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></label><video id="video" autoplay playsinline muted hidden></video><img id="preview" alt="Delivery receipt photo" hidden><p><small>JPG, PNG or WebP, up to 10 MB. Photo recognition uses our receipt service and Roboflow. Internet is required to scan and save.</small></p></section><section><h2>2. Review and save</h2><p id="status" role="status" aria-live="polite">Take or choose a photo to begin.</p><form id="receipt"><fieldset id="fields" disabled style="border:0;padding:0"><label>DR No.<input id="number" required maxlength="100"></label><label>Delivery date<input id="date" required type="date"></label><label>Delivered to<select id="destination" required></select></label><p id="route"></p><div id="lines"></div><button class="secondary" id="add" type="button">+ Add item</button><label>Input name / encoded by<input id="name" required maxlength="200" autocomplete="name"></label><label style="font-weight:normal"><input id="confirmed" type="checkbox" required style="display:inline;width:auto"> I checked the photo, destination and all receipt fields.</label><button id="save" type="submit">Save to DR Receipt</button></fieldset></form><details><summary>Detected receipt text</summary><textarea id="raw" readonly aria-label="Detected receipt text"></textarea></details><a id="success" hidden>Open saved clinic DR Receipt dashboard →</a></section></div></main>`;
  el("captureClinic").textContent = destinationLabel;
  const reviewDialog = document.createElement('dialog');
  reviewDialog.className = 'receipt-review-dialog';
  reviewDialog.setAttribute('aria-labelledby','receiptReviewTitle');
  const reviewSection = el('receipt').closest('section');
  const reviewHeading = reviewSection.querySelector('h2'); reviewHeading.id = 'receiptReviewTitle';
  const reviewHeader = document.createElement('div'); reviewHeader.className = 'review-dialog-header';
  const closeReview = document.createElement('button'); closeReview.type = 'button'; closeReview.className = 'secondary'; closeReview.textContent = 'Close';
  closeReview.onclick = () => { if(!busy) reviewDialog.close(); };
  reviewHeader.append(reviewHeading,closeReview); reviewSection.prepend(reviewHeader);
  reviewDialog.append(reviewSection); document.body.append(reviewDialog);
  const photoFigure = document.createElement('figure'); photoFigure.className = 'review-photo';
  const photoCaption = document.createElement('figcaption'); photoCaption.textContent = 'Original receipt photo';
  photoFigure.append(photoCaption,el('preview')); el('receipt').after(photoFigure);
  const reopenReview = document.createElement('button'); reopenReview.type = 'button'; reopenReview.className = 'secondary'; reopenReview.textContent = 'Review scanned receipt'; reopenReview.hidden = true;
  el('photo').closest('section').append(reopenReview);
  function openReview() {
    if(!file || busy) return;
    if(!reviewDialog.open) reviewDialog.showModal();
    reviewDialog.scrollTop = 0;
    closeReview.focus();
  }
  reopenReview.onclick = openReview;
  reviewDialog.addEventListener('cancel',event => { if(busy) event.preventDefault(); });
  el('photo').removeAttribute('capture');
  el('photo').closest('label').firstChild.textContent = 'Or upload a photo';
  const cameraPhoto = document.createElement('input');
  cameraPhoto.type = 'file';
  cameraPhoto.accept = 'image/jpeg,image/png,image/webp';
  cameraPhoto.setAttribute('capture','environment');
  cameraPhoto.hidden = true;
  cameraPhoto.onchange = event => {
    readPhoto(event.target.files[0]);
    event.target.value = '';
  };
  document.body.append(cameraPhoto);
  const captureStatus = document.createElement('p');
  captureStatus.setAttribute('role','status');
  captureStatus.setAttribute('aria-live','polite');
  el('photo').closest('label').after(captureStatus);
  const cameraDialog = document.createElement('dialog');
  el('destination').replaceChildren(...acceptedDestinations.map(value => new Option(value,value)));
  cameraDialog.className = 'camera-dialog';
  cameraDialog.setAttribute('aria-label', 'Capture delivery receipt');
  const cameraMessage = document.createElement('p');
  cameraMessage.textContent = 'Opening camera… Allow camera access when prompted.';
  const cameraActions = document.createElement('div');
  cameraActions.className = 'actions';
  el('snap').textContent = 'Capture';
  el('stop').textContent = 'Cancel';
  el('stop').className = 'secondary';
  cameraActions.append(el('snap'), el('stop'));
  cameraDialog.append(cameraMessage, el('video'), cameraActions);
  document.body.append(cameraDialog);
  const scanNotice = document.createElement('dialog');
  scanNotice.className = 'scan-notice';
  scanNotice.setAttribute('aria-labelledby','scanNoticeTitle');
  scanNotice.setAttribute('aria-describedby','scanNoticeMessage');
  scanNotice.innerHTML = '<button type="button" class="scan-notice-close" aria-label="Close notice">×</button><div class="scan-notice-mascot" aria-hidden="true"><span>▤</span><i>?</i></div><span class="scan-notice-tag">A little photo check</span><h2 id="scanNoticeTitle">Let’s try that receipt again</h2><p id="scanNoticeMessage"></p><ul class="scan-notice-fields"></ul><p class="scan-notice-reassurance">Your photo is still here. Nothing has been saved.</p><div class="scan-notice-actions"><button type="button" class="notice-retake">Retake photo</button><button type="button" class="secondary notice-review">Review manually</button></div>';
  document.body.append(scanNotice);
  const readingDialog = document.createElement('dialog');
  readingDialog.className = 'reading-dialog';
  readingDialog.setAttribute('aria-labelledby','readingTitle');
  readingDialog.setAttribute('aria-describedby','readingMessage');
  readingDialog.innerHTML = '<div class="reading-spinner" aria-hidden="true"></div><h2 id="readingTitle">Reading your receipt</h2><p id="readingMessage" role="status" aria-live="polite">Preparing photo…</p><button type="button" hidden>Review receipt</button>';
  document.body.append(readingDialog);
  readingDialog.addEventListener('cancel', event => { if(busy) event.preventDefault(); });
  readingDialog.querySelector('button').onclick = () => { readingDialog.close(); openReview(); };
  scanNotice.querySelector('.scan-notice-close').onclick = () => { scanNotice.close(); openReview(); };
  scanNotice.addEventListener('cancel',event => { event.preventDefault(); scanNotice.close(); openReview(); });
  scanNotice.querySelector('.notice-review').onclick = () => {
    scanNotice.close();
    openReview();
  };
  scanNotice.querySelector('.notice-retake').onclick = () => { scanNotice.close(); openCamera(); };
  function showScanNotice(missing, mismatch) {
    el('scanNoticeTitle').textContent = mismatch ? 'Oops, a different clinic!' : 'This receipt needs a little help';
    el('scanNoticeMessage').textContent = mismatch ? `This link is just for ${clinics[initial].name}. Please use the matching clinic link, or retake the photo if the reader got it wrong.` : 'I couldn’t clearly read these details. Take a sharper photo, or check them yourself:';
    const fields = scanNotice.querySelector('ul'); fields.replaceChildren();
    if (!mismatch) missing.forEach(field => { const item = document.createElement('li'); item.textContent = field; fields.append(item); });
    scanNotice.querySelector('.notice-review').hidden = mismatch;
    scanNotice.showModal();
    scanNotice.querySelector('.notice-retake').focus();
  }
  const inventoryMessage = document.createElement('p');
  inventoryMessage.setAttribute('role','status');
  const suggestions = document.createElement('div');
  suggestions.className = 'item-suggestions';
  const itemNames = document.createElement('datalist'); itemNames.id = 'inventory-names';
  const itemsTableFrame = document.createElement('div');
  itemsTableFrame.className = 'receipt-items-table-frame';
  itemsTableFrame.setAttribute('role','region');
  itemsTableFrame.setAttribute('aria-label','Receipt items');
  itemsTableFrame.tabIndex = 0;
  itemsTableFrame.innerHTML = '<table class="receipt-items-table"><caption>Receipt items</caption><thead><tr><th scope="col">Description</th><th scope="col">Quantity</th><th scope="col">Actions</th></tr></thead><tbody></tbody></table>';
  el('lines').replaceWith(itemsTableFrame);
  itemsTableFrame.querySelector('tbody').id = 'lines';
  itemsTableFrame.before(inventoryMessage,suggestions,itemNames);
  async function loadInventory() {
    const clinic = initial;
    const request = ++inventoryRequest;
    inventory = []; itemNames.replaceChildren(); suggestions.replaceChildren();
    inventoryMessage.textContent = `Loading ${clinics[clinic].name} inventory descriptions…`;
    try {
      const {data:{session}} = await database().auth.getSession();
      if(request !== inventoryRequest) return;
      if(session?.user?.app_metadata?.stock_clinic !== clinic) {
        inventoryMessage.textContent = "Sign in to this clinic for inventory suggestions, or type the description.";
        return;
      }
      const rows = [];
      for(let offset=0;;offset+=1000) {
        const result = await database().from('scanner_catalog').select('id,description,unit').eq('clinic_id',clinic).order('id').range(offset,offset+999);
        if(result.error) throw result.error;
        rows.push(...result.data);
        if(result.data.length < 1000) break;
      }
      if(request !== inventoryRequest) return;
      inventory = [...new Map(rows.filter(row => row.description).map(row => [row.description.trim().toUpperCase().replace(/\s+/g,' '),row])).values()];
      inventory.forEach(item => { const option = document.createElement('option'); option.value = item.description; itemNames.append(option); });
      inventoryMessage.textContent = `Match descriptions against ${clinics[clinic].name} inventory. Type an item name or choose a suggested match.`;
      showReceiptMatches();
    } catch(error) { if(request === inventoryRequest) inventoryMessage.textContent = `Could not load inventory: ${error.message}. You can still type the description.`; }
  }
  function showReceiptMatches() {
    suggestions.replaceChildren();
    const recovered = DrParser.receiptCandidates(el('raw').value,inventory);
    if(![...el('lines').children].some(row => row.querySelector('[name=description]').value.trim()) && recovered.length) {
      el('lines').replaceChildren();
      recovered.forEach(addLine);
    }
    const matches = DrParser.matchItems(tableMatchText,inventory);
    const rows = [...el('lines').children];
    rows.forEach(row => {
      const input = row.querySelector('[name=description]');
      if (input.value.trim()) row.updateMatches(DrParser.matchItems(input.value,inventory),!row.dataset.matched);
    });
    if (matches.length && !rows.some(row => row.querySelector('[name=description]').value.trim())) {
      const row = rows[0] || addLine();
      row.updateMatches(matches,true);
    }
  }
  let cameraRequest = 0;
  function status(text) {
    el('status').textContent = text;
    captureStatus.textContent = text;
    if(readingDialog.open) el('readingMessage').textContent = text;
  }
  function stopCamera() {
    cameraRequest++;
    stream?.getTracks().forEach(track => track.stop()); stream = null;
    el('video').srcObject = null; el('video').hidden = true;
    el('snap').disabled = true;
    if (cameraDialog.open) cameraDialog.close();
  }
  function addLine(item = {}) {
    const line = document.createElement('tr');
    line.innerHTML = '<td><input name="description" aria-label="Item description" required maxlength="200"></td><td><input name="quantity" aria-label="Item quantity" required type="number" min="1" step="1"></td><td class="item-row-actions"><button type="button" class="secondary">Remove item</button></td>';
    line.querySelector('[name=description]').value = item.description || '';
    line.querySelector('[name=quantity]').value = item.quantity || '';
    const description = line.querySelector('[name=description]');
    description.setAttribute('list','inventory-names');
    line.updateMatches = (matches, useTop = false) => {
      if(useTop && matches.length) {
        description.value = matches[0].description;
        line.dataset.matched = 'true';
        el('confirmed').checked = false;
      }
    };
    description.addEventListener('input', () => { line.dataset.matched = 'true'; });
    const matchButton = document.createElement('button'); matchButton.type = 'button'; matchButton.className = 'secondary'; matchButton.textContent = 'Match inventory item';
    const choices = document.createElement('div'); choices.className = 'item-suggestions';
    matchButton.onclick = () => {
      choices.replaceChildren();
      const matches = DrParser.matchItems(description.value,inventory);
      if (!matches.length) { choices.textContent = 'No close match found. Type the item name to search inventory suggestions.'; return; }
      line.updateMatches(matches,true);
    };
    line.querySelector('.item-row-actions').append(matchButton,choices);
    line.querySelector('button').onclick = () => line.remove(); el('lines').append(line);
    if (item.description && inventory.length) line.updateMatches(DrParser.matchItems(item.description,inventory),true);
    return line;
  }
  function route() {
    el('route').textContent = destinationMismatch ? `This receipt is for another clinic. This link only accepts ${clinics[initial].name} receipts.` : `This link saves only to ${clinics[initial].name} → DR Receipt. Check that the receipt is delivered here.`;
    el('save').disabled = destinationMismatch;
    el('confirmed').checked = false;
  }
  async function readPhoto(selected) {
    if (busy) return;
    if (!selected || !['image/jpeg','image/png','image/webp'].includes(selected.type) || selected.size > 10485760) { status('Choose a JPG, PNG or WebP up to 10 MB.'); return; }
    stopCamera(); busy = true; file = selected;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file); el('preview').src = previewUrl; el('preview').hidden = false;
    el('fields').disabled = true; el('photo').disabled = el('camera').disabled = true;
    destinationMismatch = false;
    tableMatchText = '';
    el('success').hidden = true; el('receipt').reset(); el('lines').replaceChildren(); el('raw').value = ''; route();
    let notice = null;
    el('readingTitle').textContent = 'Reading your receipt';
    readingDialog.classList.remove('reading-complete');
    readingDialog.querySelector('button').hidden = true;
    readingDialog.showModal();
    try {
      status('Reading receipt…');
      status('Uploading photo for receipt recognition...');
      const form = new FormData();
      form.append('image',file);
      form.append('clinic',clinics[initial].id);
      const config = window.STOCK_DICTIONARY_CONFIG;
      const response = await fetch(config.supabaseUrl + '/functions/v1/read-receipt', {
        method:'POST',headers:{apikey:config.supabaseAnonKey},body:form,
        signal:AbortSignal.timeout(110000)
      });
      const payload = await response.json();
      if(!response.ok) throw new Error(payload.error || 'Receipt service is unavailable.');
      el('raw').value = JSON.stringify(payload.result,null,2);
      const parsed = DrParser.workflowReceipt(payload.result);
      tableMatchText = parsed.items.map(item => item.description).join('\n');
      el('number').value = parsed.drNumber; el('date').value = parsed.date;
      const clinic = DrParser.clinicFor(parsed.deliveredTo);
      destinationMismatch = Boolean(clinic && clinic !== initial);
      el('destination').value = destinationLabel;
      parsed.items.forEach(addLine); route();
      await loadInventory();
      const missing = [];
      if(parsed.parseError) missing.push('workflow reported a parse error (verify all fields)');
      if (!parsed.drNumber) missing.push('DR number');
      if (!parsed.date) missing.push('delivery date');
      if (!clinic) missing.push('Delivered to (verify the receipt matches this clinic)');
      const finalRows = [...el('lines').children];
      if (!finalRows.length || finalRows.some(row => !row.querySelector('[name=description]').value.trim())) missing.push('item description');
      if (!finalRows.length || finalRows.some(row => {
        const quantity = Number(row.querySelector('[name=quantity]').value);
        return !Number.isSafeInteger(quantity) || quantity < 1;
      })) missing.push('quantity');
      el('raw').closest('details').open = missing.length > 0;
      status(destinationMismatch ? `Cannot save: the receipt says ${clinics[clinic].name}. Open that clinic’s link instead.` : missing.length ? `Could not detect: ${missing.join(', ')}. Enter these from the photo below, or retake a clearer photo. Nothing has been saved.` : 'Photo read. Check every field against the photo, then enter your name and save.');
      if (destinationMismatch || missing.length) notice = {missing,mismatch:destinationMismatch};
    } catch(error) {
      if(el('raw').value) el('raw').closest('details').open = true;
      status(`${error.message} You can enter the receipt details manually.`);
    }
    finally {

      if (!el('lines').children.length) addLine();
      busy = false; el('fields').disabled = false; el('photo').disabled = el('camera').disabled = false;
      reopenReview.hidden = false;
      readingDialog.close();
      if (notice) showScanNotice(notice.missing,notice.mismatch);
      else openReview();
    }
  }
  el('photo').onchange = event => readPhoto(event.target.files[0]);
  async function openCamera() {
    if (busy) return;
    stopCamera();
    // Keep native camera capture inside the click gesture on phones and tablets.
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
        !navigator.mediaDevices?.getUserMedia) {
      cameraPhoto.click();
      return;
    }
    const request = cameraRequest;
    cameraMessage.textContent = 'Opening camera… Allow camera access when prompted.';
    el('snap').hidden = el('stop').hidden = false;
    el('snap').disabled = true;
    cameraDialog.showModal();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Live camera requires HTTPS or localhost. Use the photo picker instead.');
      const openedStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:2560},height:{ideal:1920}},audio:false});
      if (request !== cameraRequest) { openedStream.getTracks().forEach(track => track.stop()); return; }
      stream = openedStream;
      el('video').srcObject = stream; el('video').hidden = false;
      await el('video').play();
      if (request !== cameraRequest) return;
      cameraMessage.textContent = 'Fill the camera view with the receipt. Hold steady until the letters are sharp, then press Capture.';
      el('snap').disabled = false;
    } catch(error) {
      if (request !== cameraRequest) return;
      stopCamera();
      const reason = error.name === 'NotAllowedError'
        ? 'Camera permission was blocked. Allow camera access in your browser settings and try again.'
        : error.name === 'NotFoundError'
          ? 'No camera was found on this device.'
          : error.name === 'NotReadableError'
            ? 'The camera is in use by another app. Close that app and try again.'
            : error.message;
      status(`Camera unavailable: ${reason} You can also upload a photo below.`);
    }
  }
  el('camera').onclick = openCamera;
  cameraDialog.addEventListener('cancel', event => { event.preventDefault(); stopCamera(); });
  el('stop').onclick = stopCamera;
  el('snap').onclick = () => {
    const video = el('video'); if (!video.videoWidth) return;
    const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video,0,0); canvas.toBlob(blob => { if(blob) readPhoto(new File([blob],'receipt.jpg',{type:'image/jpeg'})); },'image/jpeg',.92);
  };
  el('add').onclick = () => { addLine(); el('confirmed').checked = false; };
  el('destination').onchange = () => { route(); loadInventory(); };
  el('receipt').addEventListener('input', event => { if(event.target.id !== 'confirmed') el('confirmed').checked = false; });
  el('receipt').onsubmit = async event => {
    event.preventDefault(); if(busy || !file) return;
    const clinic = initial;
    const deliveredTo = el('destination').value;
    if (destinationMismatch || !acceptedDestinations.includes(deliveredTo)) { status('This receipt does not match the clinic for this link.'); return; }
    const items = [...el('lines').children].map(line => ({vaccine:line.querySelector('[name=description]').value.trim(),quantity:Number(line.querySelector('[name=quantity]').value),input_name:el('name').value.trim(),delivered_to:deliveredTo}));
    if (!el('number').value.trim() || !el('name').value.trim() || !items.length || items.some(item => !item.vaccine || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) { status('Enter DR number, input name and at least one item with a positive whole quantity.'); return; }
    busy = true; el('fields').disabled = true; el('photo').disabled = el('camera').disabled = true; let path = null, saved = false;
    try {
      if (!client) {
        const config = window.STOCK_DICTIONARY_CONFIG;
        client = window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey);
      }
      status(`Saving to ${clinics[clinic].name}…`);
      const drNumber = el('number').value.trim();
      const duplicate = await client.from('vaccine_dr_requests').select('id').eq('clinic_id',clinics[clinic].id).ilike('dr_number',drNumber.replace(/[\\%_]/g, '\\$&')).limit(1);
      if(duplicate.error) throw duplicate.error;
      if(duplicate.data.length) {
        status('Skipped: this DR number already exists in this clinic. Choose another photo to scan again.');
        return;
      }
      path = `${clinics[clinic].id}/${crypto.randomUUID()}.${{'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type]}`;
      const upload = await client.storage.from('clinic-dr').upload(path,file,{contentType:file.type,upsert:false}); if(upload.error) throw upload.error;
      const result = await client.from('vaccine_dr_requests').insert({clinic_id:clinics[clinic].id,dr_number:drNumber,record_date:el('date').value,items,source:'old_dr',dr_path:path,acknowledged_at:null}).select('id').single();
      if(result.error || !result.data) throw result.error || new Error('Save was not confirmed.');
      saved = true; stopCamera();
      window.location.assign(`dr-queue.html?clinic=${clinic}`);
      el('success').href = `request-dashboard.html?clinic=${clinic}&page=dr`; el('success').hidden = false;
      status(`Saved successfully to ${clinics[clinic].name} → DR Receipt. Choose another photo to scan again.`);
    } catch(error) {
      if(path && !saved) { const cleanup = await client.storage.from('clinic-dr').remove([path]); if(cleanup.error) console.warn('Unused photo cleanup failed',cleanup.error); }
      status(`Could not save: ${error.message}`);
    } finally { busy = false; el('fields').disabled = saved; el('photo').disabled = el('camera').disabled = false; }
  };
  window.addEventListener('pagehide', () => { stopCamera(); if(previewUrl) URL.revokeObjectURL(previewUrl); });
  loadInventory();
})().catch(() => { document.body.textContent = "Could not load clinics from Supabase. Check your connection and reload."; });