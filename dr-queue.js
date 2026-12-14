'use strict';
(function () {
  const el = id => document.getElementById(id);
  const board = document.querySelector('.queue-board');
  let slides = [], labels = [], directory = [];
  let slideIndex = 0;
  function buildColumns(rows) {
    directory = rows;
    labels = rows.map(row => row.name);
    slides = rows.map(row => {
      const section = document.createElement("section");
      const header = document.createElement("div");
      header.className = "column-heading";
      const title = document.createElement("h2");
      title.textContent = row.name;
      title.style.setProperty("--queue-accent", row.dashboardColor || row.color);
      const count = document.createElement("span");
      count.id = row.id + "Count";
      const list = document.createElement("div");
      list.className = "queue-list";
      list.id = row.id + "Queue";
      header.append(title,count);
      section.append(header,list);
      return section;
    });
    board.replaceChildren(...slides);
    el("backToClinic").href = "dr-capture.html" + (rows.some(row => row.id === clinic) ? "?clinic=" + clinic : "");
    updateSlide();
  }
  function updateSlide() {
    if (!slides.length) { el("queueSlideLabel").textContent = ""; el("previousClinic").disabled = el("nextClinic").disabled = true; return; }
    slideIndex = slides.reduce((closest, slide, index) =>
      Math.abs(slide.getBoundingClientRect().left - board.getBoundingClientRect().left) <
      Math.abs(slides[closest].getBoundingClientRect().left - board.getBoundingClientRect().left) ? index : closest, 0);
    el('queueSlideLabel').textContent = `${labels[slideIndex]} · ${slideIndex + 1} / ${slides.length}`;
    el('previousClinic').disabled = slideIndex === 0;
    el('nextClinic').disabled = slideIndex === slides.length - 1;
  }
  function moveSlide(step) {
    slideIndex = Math.max(0, Math.min(slides.length - 1, slideIndex + step));
    board.scrollTo({left: slideIndex * board.clientWidth, behavior: 'auto'});
    updateSlide();
  }
  el('previousClinic').onclick = () => moveSlide(-1);
  el('nextClinic').onclick = () => moveSlide(1);
  board.addEventListener('scroll', updateSlide, {passive:true});
  board.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault(); moveSlide(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  window.addEventListener('resize', () => {
    board.scrollTo({left: slideIndex * board.clientWidth, behavior:'auto'});
    updateSlide();
  });
  updateSlide();
  const config = window.STOCK_DICTIONARY_CONFIG;
  const db = window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey);
  const clinic = new URLSearchParams(location.search).get('clinic');
  let rows = [], loading = false;
  function render() {
    el('queueTotal').textContent = `${rows.length} awaiting acknowledgment`;
    for(const {id} of directory) {
      const entries = rows.filter(row => row.clinic_id === id);
      el(id+'Count').textContent = String(entries.length);
      const list = el(id+'Queue'); list.replaceChildren();
      if(!entries.length) { const empty = document.createElement('p'); empty.className='queue-empty'; empty.textContent='Queue clear'; list.append(empty); }
      entries.forEach(record => {
        const card = document.createElement('article'); card.className='queue-card';
        const title = document.createElement('h3'); title.textContent=record.dr_number || 'DR receipt';
        card.append(title); list.append(card);
      });
    }
  }
  async function refresh() {
    if(loading) return;
    loading=true; el('refreshQueue').disabled=true;
    try {
      const clinics = await window.loadStockClinics(db);
      if (JSON.stringify(clinics) !== JSON.stringify(directory)) buildColumns(clinics);
      if (!clinics.length) {
        el("queueTotal").textContent = "";
        el("queueMessage").textContent = "No clinics registered yet.";
        return;
      }
      const next=[];
      for(let offset=0;;offset+=1000) {
        const result=await db.from('pending_dr_queue').select('id,clinic_id,dr_number,created_at')
          .order('created_at',{ascending:true}).order('id').range(offset,offset+999);
        if(result.error) throw result.error;
        next.push(...result.data); if(result.data.length<1000) break;
      }
      rows=next; render(); el('queueMessage').textContent='Unacknowledged DR receipts · Oldest first · Updates every 20 seconds · Swipe left or right to view clinics on mobile';
    } catch(error) {
      el('queueMessage').textContent = error.code === '42703' || error.code === 'PGRST204'
        ? 'The DR acknowledgment database update has not been applied. Run 202611030001_dr_acknowledgment.sql in Supabase SQL Editor, then click Refresh.'
        : `Could not load the DR queue: ${error.message || 'Connection unavailable'}. Click Refresh to retry.`;
    }
    finally { loading=false; el('refreshQueue').disabled=false; }
  }
  el('refreshQueue').onclick=refresh;
  window.addEventListener('focus',refresh);
  setInterval(() => { if(!document.hidden) refresh(); },20000);
  refresh();
})();
