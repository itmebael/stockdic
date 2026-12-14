/* Receipt parsing is separate so routing never depends on the opened folder. */
(function (root) {
  let routes = [];
  const normalize = value => String(value || "").normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  function setClinics(clinics) {
    routes = clinics.map(({id, name, aliases = []}) => ({
      id, labels: [name, name.replace(/ clinic$/i, ""), ...aliases].map(normalize).filter(Boolean)
    }));
  }
  function matches(value) {
    const text = " " + normalize(value) + " ";
    return routes.filter(route => route.labels.some(label => text.includes(" " + label + " ")));
  }
  function clinicFor(value) {
    const found = matches(value);
    return found.length === 1 ? found[0].id : null;
  }
  function parse(text) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const dr = text.match(/\bDR[A-Z]{2,6}\s*\d[\w-]*/i);
    const fallbackDr = text.match(/D\.?\s*R\.?\s*(?:NO\.?)?\s*[:#]\s*([A-Z0-9-]+)/i);
    const datePattern = /\b(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})\b/g;
    const dateCandidates = [...text.matchAll(datePattern)];
    // OCR often reads columns separately, placing the date before its label.
    const dateMatch = text.match(/DELIVERY\s*DATE\s*[:|]?\s*(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})/i)
      || (dateCandidates.length === 1 ? dateCandidates[0] : null);
    let date = '';
    if (dateMatch) {
      const [, m, d, y] = dateMatch;
      const candidate = `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;
      const check = new Date(candidate + 'T00:00:00Z');
      if (!Number.isNaN(check.getTime()) && check.toISOString().slice(0,10) === candidate) date = candidate;
    }
    const deliveredIndex = lines.findIndex(line => /DELIVERED\s*TO/i.test(line));
    const delivered = deliveredIndex < 0 ? '' : lines[deliveredIndex].replace(/^.*?DELIVERED\s*TO\s*:?/i,'').replace(/DELIVERY\s*DATE.*$/i,'').trim();
    const next = deliveredIndex < 0 ? '' : lines[deliveredIndex + 1] || '';
    const header = text.split(/QUANTITY|DESCRIPTION|REMARKS/i)[0];
    const isolatedDestinations = lines.filter(line => routes.some(route => route.labels.includes(normalize(line))));
    const fallbackDestination = isolatedDestinations.join(' ');
    let destination = clinicFor(delivered) ? delivered : clinicFor(next) ? next : '';
    if (!destination && !matches(delivered).length) {
      destination = clinicFor(fallbackDestination) ? fallbackDestination : clinicFor(header) ? header : '';
    }
    const start = lines.findIndex(line => /QUANTITY|DESCRIPTION/i.test(line));
    const items = [];
    const itemLines = lines.slice(start < 0 ? lines.length : start + 1);
    for (let index = 0; index < itemLines.length; index++) {
      let line = itemLines[index];
      if (/above items|prepared by|received by|approved by/i.test(line)) break;
      if (/^[|\s]*\d+[|\s]*$/.test(line) && itemLines[index + 1] && !/above items|prepared by|received by|approved by/i.test(itemLines[index + 1])) line += ' ' + itemLines[++index];
      const match = line.match(/^[|\s]*(\d+)\s+[|\s]*([A-Z][A-Z0-9 ()/.,%-]+)/i);
      if (match) items.push({quantity:Number(match[1]),description:match[2].split('|')[0].trim(),unit:''});
    }
    return {drNumber:(dr?.[0] || fallbackDr?.[1] || '').replace(/\s/g,''),date,deliveredTo:destination,items};
  }
  function matchItems(text, inventory) {
    const normalize = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim();
    const source = normalize(text);
    if (!source) return [];
    const words = source.split(' ');
    function distance(a,b) {
      let previous = Array.from({length:b.length + 1},(_,i) => i);
      for(let i=1;i<=a.length;i++) {
        const current = [i];
        for(let j=1;j<=b.length;j++) current[j] = Math.min(current[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
        previous = current;
      }
      return previous[b.length];
    }
    const unique = [...new Map(inventory.map(item => [normalize(item.description),item])).values()];
    return unique.map(item => {
      const name = normalize(item.description);
      if (!name) return {...item,score:0};
      if ((' '+source+' ').includes(' '+name+' ')) return {...item,score:1};
      const tokens = name.split(' ');
      let best = 0;
      for(let i=0;i<words.length;i++) {
        const candidate = words.slice(i,i+tokens.length).join(' ');
        // Strengths and product numbers must agree, even when letters are fuzzy.
        if ((candidate.match(/\d+/g)||[]).join(',') !== (name.match(/\d+/g)||[]).join(',')) continue;
        const score = 1 - distance(name,candidate)/Math.max(name.length,candidate.length);
        if(name.length >= 6) best = Math.max(best,score);
      }
      return {...item,score:best};
    }).filter(item => item.score >= .78).sort((a,b) => b.score-a.score || a.description.localeCompare(b.description)).slice(0,8);
  }
  function readTable(blocks) {
    const words = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => (paragraph.lines || []).flatMap(line => line.words || [])))
      .filter(word => word.bbox && word.text?.trim());
    const normalized = word => word.text.toUpperCase().replace(/[^A-Z]/g,'');
    const quantityHeader = words.find(word => /^(QUANTITY|QTY)$/.test(normalized(word)));
    const descriptionHeader = words.find(word => normalized(word) === 'DESCRIPTION');
    if (!quantityHeader || !descriptionHeader) return [];
    const q = quantityHeader.bbox, d = descriptionHeader.bbox;
    if (d.x0 <= q.x0 || Math.abs(d.y0-q.y0) > Math.max(q.y1-q.y0,d.y1-d.y0)*2) return [];
    const headerBottom = Math.max(q.y1,d.y1);
    const remarks = words.find(word => normalized(word) === 'REMARKS' && Math.abs(word.bbox.y0-d.y0) < (d.y1-d.y0)*2);
    const quantityRight = (q.x1+d.x0)/2;
    const descriptionRight = remarks ? remarks.bbox.x0 : Infinity;
    const footer = words.filter(word => /^(ABOVE|PREPARED|APPROVED|RECEIVED|SIGNATURE)$/.test(normalized(word)) && word.bbox.y0 > headerBottom);
    const bottom = footer.length ? Math.min(...footer.map(word => word.bbox.y0)) : Infinity;
    const numbers = words.filter(word => word.bbox.y0 > headerBottom && word.bbox.y1 < bottom && word.bbox.x1 < quantityRight && /^\d+$/.test(word.text.trim()) && word.confidence >= 85);
    return numbers.map(word => {
      const center = (word.bbox.y0+word.bbox.y1)/2;
      const rowWords = words.filter(candidate => candidate.bbox.x0 >= quantityRight && candidate.bbox.x0 < descriptionRight && Math.abs((candidate.bbox.y0+candidate.bbox.y1)/2-center) <= Math.max(word.bbox.y1-word.bbox.y0,candidate.bbox.y1-candidate.bbox.y0)*.65)
        .sort((a,b) => a.bbox.x0-b.bbox.x0);
      // Preserve legible rows for human review even if one description word is uncertain.
      // Quantity confidence remains strict because it affects stock records.
      const description = rowWords.length && rowWords.reduce((sum,candidate) => sum + candidate.confidence,0)/rowWords.length >= 60 ? rowWords.map(candidate => candidate.text).join(' ').replace(/\|/g,'').trim() : '';
      return {description,quantity:Number(word.text),unit:''};
    }).filter(item => item.description && item.quantity > 0 && Number.isSafeInteger(item.quantity));
  }
  function receiptCandidates(text, inventory) {
    const candidates = new Map();
    for (const scan of text.split(/(?:Additional|Region) scan:/i)) {
      const lines = scan.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const header = lines.findIndex(line => /DESCRIPTION/i.test(line));
      if(header < 0) continue;
      const body = lines.slice(header+1);
      for(let index=0;index<body.length;index++) {
        const line = body[index];
        if(/(?:above|bove|received|prepared|approved|signature)/i.test(line)) break;
        // Only full inventory-name matches can recover rows when OCR loses table coordinates.
        const matches = matchItems(line,inventory).filter(item => item.score === 1);
        for(const item of matches) {
          const key = item.description.trim().toUpperCase().replace(/\s+/g,' ');
          let quantity = null;
          const inline = line.match(/^\s*[|\[]?\s*(\d+)\s+[|\[]?\s*[A-Z]/i);
          if(inline) quantity = Number(inline[1]);
          else if(index > 0 && /^\d+$/.test(body[index-1])) quantity = Number(body[index-1]);
          if(!Number.isSafeInteger(quantity) || quantity < 1) quantity = null;
          if(!candidates.has(key)) candidates.set(key,{description:item.description,quantities:new Set()});
          if(quantity) candidates.get(key).quantities.add(quantity);
        }
      }
    }
    return [...candidates.values()].map(item => ({description:item.description,quantity:item.quantities.size === 1 ? [...item.quantities][0] : '',unit:''}));
  }
  function workflowReceipt(result) {
    const receipts = [];
    let parseError = false;
    function visit(value, depth = 0) {
      if(depth > 8 || value == null) return;
      if(typeof value === 'string') {
        try { visit(JSON.parse(value.replace(/^```(?:json)?\s*|\s*```$/g,'')),depth+1); } catch {}
        return;
      }
      if(typeof value !== 'object') return;
      if((value.parse_error && value.parse_error !== 'false') || (value.orientation_parse_error && value.orientation_parse_error !== 'false')) parseError = true;
      if(!Array.isArray(value) && ('dr_no' in value || 'delivery_date' in value || 'items' in value)) {
        receipts.push(value);
        // Structured fields are authoritative. ocr_raw may contain the same receipt
        // as fenced JSON; traversing it would incorrectly report two receipts.
        return;
      }
      Object.entries(value).forEach(([key,child]) => {
        if(key !== 'output_image' && key !== 'video_metadata') visit(child,depth+1);
      });
    }
    visit(result);
    // Never guess which image to use when a workflow returns multiple receipts.
    if(receipts.length !== 1) throw new Error('Workflow did not return one recognizable receipt. Review manually.');
    const receipt = receipts[0];
    const dateText = String(receipt.delivery_date || '');
    const iso = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const date = parse('DELIVERY DATE: ' + (iso ? `${iso[2]}/${iso[3]}/${iso[1]}` : dateText)).date;
    const text = value => typeof value === 'string' ? value.trim() : '';
    return {
      drNumber:text(receipt.dr_no),date,deliveredTo:text(receipt.delivered_to),parseError,
      items:(Array.isArray(receipt.items) ? receipt.items : []).filter(item => item && typeof item === 'object').map(item => {
        const quantity = typeof item.quantity === 'number' || /^\d+$/.test(String(item.quantity)) ? Number(item.quantity) : NaN;
        return {description:text(item.description),quantity:Number.isSafeInteger(quantity) && quantity > 0 ? quantity : '',unit:''};
      }),
    };
  }
  root.DrParser = {clinicFor,parse,matchItems,readTable,receiptCandidates,workflowReceipt,setClinics};
})(globalThis);
