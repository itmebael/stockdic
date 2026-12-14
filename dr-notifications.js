'use strict';

const drNotifications = { rows: [], seen: new Set(), timer: null, loading: false };
const drNav = document.querySelector('.nav-btn[data-page="dr"]');
const drQueueLink = document.createElement('a');
drQueueLink.className = 'nav-btn dr-queue-nav';
drQueueLink.href = 'dr-queue.html';
drQueueLink.innerHTML = '<span class="nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h12M9 12h12M9 19h12M3 4h2v3M3 12h2l-2 2h2M3 18h2v3H3"/></svg></span>DR Queue';
drNav.after(drQueueLink);
const drBadge = document.createElement('span');
drBadge.className = 'dr-notification-badge';
drBadge.hidden = true;
drBadge.setAttribute('aria-live','polite');
drNav.append(drBadge);
const drNotice = document.createElement('dialog');
drNotice.className = 'request-details-dialog dr-notification-dialog';
drNotice.setAttribute('aria-labelledby','drNoticeTitle');
drNotice.innerHTML = '<h2 id="drNoticeTitle">New DR receipts</h2><p>Review each receipt and acknowledge it when received.</p><div class="dr-notification-list"></div><p class="dr-notification-error" role="status"></p><button type="button" class="secondary-btn">Close</button>';
drNotice.querySelector('button').onclick = () => drNotice.close();
document.body.append(drNotice);

function renderDrNotifications() {
  const count = drNotifications.rows.length;
  drBadge.textContent = String(count);
  drBadge.hidden = !count;
  drBadge.setAttribute('aria-label',`${count} DR receipts awaiting acknowledgment`);
  const list = drNotice.querySelector('.dr-notification-list');
  list.replaceChildren();
  drNotifications.rows.forEach(record => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-btn';
    button.textContent = `${record.dr_number || 'DR receipt'} — ${record.record_date}`;
    button.onclick = () => { drNotice.close(); navigate('dr'); openDrForm(record); };
    list.append(button);
  });
  if(!count && drNotice.open) drNotice.close();
}

async function refreshDrNotifications() {
  if(!state.clinic || drNotifications.loading || $('appShell').hidden) return;
  drNotifications.loading = true;
  const clinic = state.clinic;
  try {
    const rows = [];
    for(let offset=0;;offset+=1000) {
      const result = await db.from('vaccine_dr_requests').select('*')
        .eq('clinic_id',clinicConfig().requestClinicId).is('acknowledged_at',null)
        .not('dr_path','is',null).order('id',{ascending:false}).range(offset,offset+999);
      if(result.error) throw result.error;
      rows.push(...result.data);
      if(result.data.length < 1000) break;
    }
    if(state.clinic !== clinic) return;
    drNotifications.rows = rows;
    renderDrNotifications();
    const hasNew = rows.some(row => !drNotifications.seen.has(`${clinic}:${row.id}`));
    // Defer the popup while the user is reviewing another dialog.
    if(hasNew && !document.querySelector('dialog[open], .modal:not([hidden])')) {
      rows.forEach(row => drNotifications.seen.add(`${clinic}:${row.id}`));
      drNotice.showModal();
    }
    drBadge.title = '';
  } catch {
    drBadge.title = 'Could not load DR notifications. Check the connection and apply the DR acknowledgment migration.';
  } finally { drNotifications.loading = false; }
}

function startDrNotifications() {
  drQueueLink.href = `dr-queue.html?clinic=${state.clinic}`;
  clearInterval(drNotifications.timer);
  drNotifications.rows = [];
  renderDrNotifications();
  refreshDrNotifications();
  drNotifications.timer = setInterval(refreshDrNotifications,20000);
}
window.addEventListener('focus',refreshDrNotifications);

function addDrAcknowledgment(record) {
  $('drAcknowledgment')?.remove();
  if(!record?.dr_path) return;
  const container = document.createElement('div');
  container.id = 'drAcknowledgment';
  const label = document.createElement('label');
  label.className = 'dr-acknowledgment-control';
  const button = document.createElement('input');
  button.type = 'checkbox';
  button.checked = Boolean(record.acknowledged_at);
  button.disabled = button.checked;
  const caption = document.createElement('span');
  caption.textContent = button.checked ? 'Acknowledged' : 'Acknowledge receipt';
  label.append(button,caption);
  const message = document.createElement('p');
  message.setAttribute('role','status');
  button.onchange = async () => {
    button.disabled = true;
    message.textContent = 'Acknowledging...';
    try {
      const result = await db.from('vaccine_dr_requests').update({acknowledged_at:new Date().toISOString()})
        .eq('id',record.id).eq('clinic_id',record.clinic_id).select('id,acknowledged_at').single();
      if(result.error || !result.data) throw result.error || new Error('Acknowledgment was not confirmed.');
      record.acknowledged_at = result.data.acknowledged_at;
      drNotifications.rows = drNotifications.rows.filter(row => row.id !== record.id);
      renderDrNotifications();
      button.checked = true;
      caption.textContent = 'Acknowledged';
      message.textContent = 'Receipt acknowledged. Notification cleared.';
      await loadClinicRecordsPage('dr');
    } catch(error) {
      message.textContent = `Could not acknowledge: ${databaseFailureMessage(error)}`;
      button.checked = false;
      button.disabled = false;
    }
  };
  container.append(label,message);
  $('existingDr').before(container);
}
