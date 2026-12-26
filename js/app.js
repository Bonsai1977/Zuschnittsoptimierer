/*
 * Zuschnitt-Optimierer – Bedienoberfläche
 * Verbindet Eingabeformular, Rechenkerne (Packer2D / Packer1D) und die Darstellung der Ergebnisse.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'zuschnitt-optimierer-v1';
  const COLORS = ['#f6c89f', '#a8d5ba', '#a9c8ec', '#f3a6a6', '#d6b8ec', '#f5e08e', '#9fd8d8', '#e8b9a0',
    '#c4d99a', '#f2b8d4', '#b6bfe8', '#dcc79c'];
  const color = (pid) => COLORS[pid % COLORS.length];

  const PRESETS = {
    platten: [
      { label: 'Spanplatte / MDF 2800 × 2070', name: 'Spanplatte', w: 2800, h: 2070 },
      { label: 'Multiplex / OSB 2500 × 1250', name: 'Multiplex', w: 2500, h: 1250 },
      { label: 'Leimholz 2000 × 600', name: 'Leimholzplatte', w: 2000, h: 600 },
    ],
    leisten: [
      { label: 'Leiste 2400 mm', name: 'Leiste', length: 2400 },
      { label: 'Kantholz 3000 mm', name: 'Kantholz', length: 3000 },
      { label: 'Dachlatte 4000 mm', name: 'Dachlatte', length: 4000 },
    ],
  };

  const EXAMPLE = {
    platten: {
      stocks: [{ name: 'Spanplatte weiß 19 mm', w: 2800, h: 2070, qty: null }],
      parts: [
        { name: 'Seitenwand', qty: 2, w: 1800, h: 400, dir: 'laengs' },
        { name: 'Boden / Deckel', qty: 2, w: 762, h: 400, dir: 'laengs' },
        { name: 'Einlegeboden', qty: 4, w: 760, h: 380, dir: 'egal' },
        { name: 'Sockelblende', qty: 1, w: 762, h: 80, dir: 'egal' },
        { name: 'Rückwandleiste', qty: 2, w: 762, h: 100, dir: 'egal' },
      ],
      kerf: 3, trim: 0, effort: '1200',
    },
    leisten: {
      stocks: [{ name: 'Kantholz 45 × 70', length: 3000, qty: null }],
      parts: [
        { name: 'Pfosten', length: 900, qty: 4 },
        { name: 'Längsriegel', length: 1500, qty: 4 },
        { name: 'Querriegel', length: 700, qty: 4 },
        { name: 'Strebe', length: 1100, qty: 2 },
      ],
      kerf: 3, trim: 10,
    },
  };

  const DEFAULTS = {
    mode: 'platten',
    platten: { stocks: [{ name: 'Spanplatte', w: 2800, h: 2070, qty: null }], parts: [emptyPart('platten')], kerf: 3, trim: 0, effort: '1200' },
    leisten: { stocks: [{ name: 'Leiste', length: 2400, qty: null }], parts: [emptyPart('leisten')], kerf: 3, trim: 0 },
  };

  function emptyPart(mode) {
    return mode === 'platten' ? { name: '', qty: '', w: '', h: '', dir: 'egal' } : { name: '', length: '', qty: 1 };
  }

  /** Richtung eines Teils: Wie liegt seine Länge auf der Platte? */
  const DIRS = { egal: 'egal', laengs: 'längs ↔', quer: 'quer ↕' };

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  const fmt = (v, d = 1) => Number(v).toLocaleString('de-DE', { maximumFractionDigits: d, useGrouping: false });
  const pct = (v) => fmt(v * 100, 1) + ' %';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Zahl aus Texteingabe lesen (Komma oder Punkt, „1.800“ = 1800). Leer -> null, ungültig -> NaN. */
  function parseNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return v;
    let s = String(v).trim().replace(/\s/g, '');
    if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, ''); // Tausenderpunkte
    s = s.replace(',', '.');
    if (s === '') return null;
    return /^-?\d*\.?\d+$/.test(s) ? parseFloat(s) : NaN;
  }

  /* ---------------- Zustand ---------------- */

  let state = load() || clone(DEFAULTS);
  let resultFresh = false;

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && s.platten && s.leisten) return migrate(s);
    } catch (e) { /* ignorieren */ }
    return null;
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignorieren */ }
  }
  const cur = () => state[state.mode];

  /** Ältere Projekte (mit „Maserung“-Häkchen) auf die Angabe „Richtung“ umstellen. */
  function migrate(s) {
    const p = s.platten;
    const grain = p.stocks.some((st) => st.grain);
    p.parts = p.parts.map((x) => ({
      name: x.name || '', qty: x.w || x.h ? x.qty : (x.dir ? x.qty : ''), w: x.w, h: x.h,
      dir: DIRS[x.dir] ? x.dir : (x.grain && grain ? 'laengs' : 'egal'),
    }));
    p.stocks = p.stocks.map((st) => ({ name: st.name, w: st.w, h: st.h, qty: st.qty }));
    return s;
  }

  const isBlank = (p) => (state.mode === 'platten' ? !p.name && !p.qty && !p.w && !p.h : !p.name && !p.length);

  /** Am Ende der Liste steht immer genau eine leere Zeile zum Weiterschreiben. */
  function tidyParts() {
    const c = cur();
    c.parts = c.parts.filter((p) => !isBlank(p));
    c.parts.push(emptyPart(state.mode));
  }

  /* ---------------- Formular ---------------- */

  function cellInput(list, idx, field, value, opts = {}) {
    const v = value === null || value === undefined ? '' : String(value).replace('.', ',');
    return `<input type="text" data-list="${list}" data-idx="${idx}" data-field="${field}" value="${esc(v)}"
      ${opts.num ? 'inputmode="decimal"' : ''} placeholder="${esc(opts.ph || '')}" aria-label="${esc(opts.label || field)}">`;
  }
  const tip = (t) => `<span class="info-dot" tabindex="0" data-tip="${esc(t)}">?</span>`;
  const del = (list, idx) => `<button type="button" class="btn-icon" data-action="del" data-list="${list}" data-idx="${idx}" title="Zeile löschen" aria-label="Zeile löschen">✕</button>`;

  function partRow(p, i) {
    const pos = `<td><span class="pos" style="background:${color(i)}">${i + 1}</span></td>`;
    if (state.mode === 'platten') {
      return `<tr>${pos}
        <td class="name-col">${cellInput('parts', i, 'name', p.name, { ph: 'z. B. Regalboden', label: 'Bezeichnung' })}</td>
        <td>${cellInput('parts', i, 'qty', p.qty, { num: 1, label: 'Anzahl' })}</td>
        <td>${cellInput('parts', i, 'w', p.w, { num: 1, label: 'Länge' })}</td>
        <td>${cellInput('parts', i, 'h', p.h, { num: 1, label: 'Breite' })}</td>
        <td><select data-list="parts" data-idx="${i}" data-field="dir" aria-label="Richtung">${Object.entries(DIRS).map(([k, t]) =>
          `<option value="${k}" ${p.dir === k ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
        <td>${del('parts', i)}</td></tr>`;
    }
    return `<tr>${pos}
      <td class="name-col">${cellInput('parts', i, 'name', p.name, { ph: 'z. B. Pfosten', label: 'Bezeichnung' })}</td>
      <td>${cellInput('parts', i, 'length', p.length, { num: 1, label: 'Länge' })}</td>
      <td>${cellInput('parts', i, 'qty', p.qty, { num: 1, label: 'Anzahl' })}</td>
      <td>${del('parts', i)}</td></tr>`;
  }

  function renderTables() {
    tidyParts();
    const m = state.mode, c = cur();
    const st = $('#stock-table'), pt = $('#parts-table');

    if (m === 'platten') {
      st.innerHTML = `<tr><th>Bezeichnung</th><th>Länge (mm)</th><th>Breite (mm)</th>
        <th>Anzahl ${tip('Wie viele Platten dieser Art stehen zur Verfügung? Leer lassen = so viele wie nötig (die App sagt dir dann, wie viele du kaufen musst).')}</th><th></th></tr>` +
        c.stocks.map((s, i) => `<tr>
          <td class="name-col">${cellInput('stocks', i, 'name', s.name, { ph: 'z. B. Spanplatte', label: 'Bezeichnung' })}</td>
          <td>${cellInput('stocks', i, 'w', s.w, { num: 1, label: 'Länge' })}</td>
          <td>${cellInput('stocks', i, 'h', s.h, { num: 1, label: 'Breite' })}</td>
          <td>${cellInput('stocks', i, 'qty', s.qty, { num: 1, ph: 'beliebig', label: 'Anzahl' })}</td>
          <td>${c.stocks.length > 1 ? del('stocks', i) : ''}</td></tr>`).join('');

      pt.innerHTML = `<tr><th>Pos.</th><th>Bezeichnung</th><th>Anzahl</th><th>Länge</th><th>Breite</th>
        <th>Richtung ${tip('Wie soll das Teil auf der Platte liegen? „längs“: Die Länge des Teils läuft entlang der langen Plattenseite – wichtig bei sichtbarer Holzmaserung. „quer“: Die Länge läuft quer dazu. „egal“: Die App darf drehen, das spart oft Material (gut bei Spanplatte, MDF und einfarbigen Platten).')}</th><th></th></tr>` +
        c.parts.map(partRow).join('');
    } else {
      st.innerHTML = `<tr><th>Bezeichnung</th><th>Länge (mm)</th>
        <th>Anzahl ${tip('Wie viele Stangen dieser Länge stehen zur Verfügung? Leer lassen = so viele wie nötig.')}</th><th></th></tr>` +
        c.stocks.map((s, i) => `<tr>
          <td class="name-col">${cellInput('stocks', i, 'name', s.name, { ph: 'z. B. Dachlatte', label: 'Bezeichnung' })}</td>
          <td>${cellInput('stocks', i, 'length', s.length, { num: 1, label: 'Länge' })}</td>
          <td>${cellInput('stocks', i, 'qty', s.qty, { num: 1, ph: 'beliebig', label: 'Anzahl' })}</td>
          <td>${c.stocks.length > 1 ? del('stocks', i) : ''}</td></tr>`).join('');

      pt.innerHTML = `<tr><th>Pos.</th><th>Bezeichnung</th><th>Länge (mm)</th><th>Anzahl</th><th></th></tr>` +
        c.parts.map(partRow).join('');
    }

    $('#stock-presets').innerHTML = 'Schnellauswahl: ' +
      PRESETS[m].map((p, i) => `<button type="button" class="chip" data-action="preset" data-idx="${i}">${esc(p.label)}</button>`).join('');
    updateSum();
  }

  function renderSettings() {
    const c = cur();
    $('#kerf').value = String(c.kerf ?? '').replace('.', ',');
    $('#trim').value = String(c.trim ?? '').replace('.', ',');
    if (state.mode === 'platten') $('#effort').value = c.effort || '1200';
  }

  /** Kurzfassung von Platte & Säge, damit man sie auch zugeklappt sieht. */
  function updateSetup() {
    const c = cur();
    const show = (v) => { const n = parseNum(v); return n === null || isNaN(n) ? '?' : fmt(n); };
    const mat = c.stocks.map((s) => `${s.name || 'Material'} ${state.mode === 'platten' ? `${show(s.w)} × ${show(s.h)}` : show(s.length)} mm`).join(' + ');
    const trim = parseNum(c.trim) > 0 ? ` · ${state.mode === 'platten' ? 'Rand' : 'Enden'} ${show(c.trim)} mm` : '';
    $('#setup-summary').textContent = `${mat} · Schnittbreite ${show(c.kerf)} mm${trim}`;
  }

  function renderMode() {
    document.body.dataset.mode = state.mode;
    $$('.mode-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === state.mode)));
    renderTables();
    renderSettings();
    $('#errors').hidden = true;
    $('#results').hidden = true;
    $('#results').innerHTML = '';
  }

  function updateSum() {
    const c = { parts: cur().parts.filter((p) => !isBlank(p)) };
    updateSetup();
    const n = c.parts.reduce((a, p) => a + (parseNum(p.qty) > 0 ? parseNum(p.qty) : 0), 0);
    let txt = `${n} Teil${n === 1 ? '' : 'e'} insgesamt`;
    if (state.mode === 'platten') {
      const area = c.parts.reduce((a, p) => a + (parseNum(p.w) * parseNum(p.h) * parseNum(p.qty) || 0), 0);
      if (area) txt += ` · ${fmt(area / 1e6, 2)} m² Teilefläche`;
    } else {
      const len = c.parts.reduce((a, p) => a + (parseNum(p.length) * parseNum(p.qty) || 0), 0);
      if (len) txt += ` · ${fmt(len / 1000, 2)} m Gesamtlänge`;
    }
    $('#parts-sum').textContent = txt;
  }

  function markStale() {
    if (!resultFresh) return;
    resultFresh = false;
    const r = $('#results');
    if (!r.hidden && !$('.stale', r)) {
      r.insertAdjacentHTML('afterbegin', '<div class="notice warn stale no-print">Du hast Eingaben geändert. Klicke erneut auf <strong>Zuschnitt berechnen</strong>, um den Plan zu aktualisieren.</div>');
    }
  }

  /* ---------------- Prüfen der Eingaben ---------------- */

  function validate() {
    const m = state.mode, c = cur();
    const errors = [];
    const bad = [];
    const num = (list, i, field, label, rowLabel, { allowEmpty = false, int = false } = {}) => {
      const v = parseNum(c[list][i][field]);
      if (v === null && allowEmpty) return null;
      if (v === null || isNaN(v) || v <= 0 || (int && !Number.isInteger(v))) {
        errors.push(`${rowLabel}: Bitte bei „${label}“ eine ${int ? 'ganze ' : ''}Zahl größer als 0 eintragen.`);
        bad.push([list, i, field]);
        return NaN;
      }
      return v;
    };

    const stocks = c.stocks.map((s, i) => {
      const rl = `Material Zeile ${i + 1}${s.name ? ` („${s.name}“)` : ''}`;
      return m === 'platten'
        ? { name: s.name || `Platte ${i + 1}`, w: num('stocks', i, 'w', 'Länge', rl), h: num('stocks', i, 'h', 'Breite', rl),
          qty: num('stocks', i, 'qty', 'Anzahl', rl, { allowEmpty: true, int: true }) }
        : { name: s.name || `Stange ${i + 1}`, length: num('stocks', i, 'length', 'Länge', rl),
          qty: num('stocks', i, 'qty', 'Anzahl', rl, { allowEmpty: true, int: true }) };
    });

    // Komplett leere Teilezeilen ignorieren
    const parts = [];
    c.parts.forEach((p, i) => {
      if (isBlank(p)) return;
      const rl = `Pos. ${i + 1}${p.name ? ` („${p.name}“)` : ''}`;
      parts.push(m === 'platten'
        ? { name: (p.name || '').trim(), qty: num('parts', i, 'qty', 'Anzahl', rl, { int: true }), w: num('parts', i, 'w', 'Länge', rl),
          h: num('parts', i, 'h', 'Breite', rl), dir: p.dir }
        : { name: p.name || `Pos. ${i + 1}`, length: num('parts', i, 'length', 'Länge', rl),
          qty: num('parts', i, 'qty', 'Anzahl', rl, { int: true }) });
    });
    if (!parts.length) errors.push('Bitte trage mindestens ein Teil in die Materialliste ein.');

    const kerf = parseNum($('#kerf').value), trim = parseNum($('#trim').value);
    if (kerf === null || isNaN(kerf) || kerf < 0 || kerf > 20) { errors.push('Schnittbreite: Bitte eine Zahl zwischen 0 und 20 mm eintragen (typisch 3).'); bad.push(['set', 'kerf']); }
    if (trim !== null && (isNaN(trim) || trim < 0)) { errors.push('Rand/Enden abziehen: Bitte 0 oder eine positive Zahl eintragen.'); bad.push(['set', 'trim']); }

    $$('#form input.invalid').forEach((el) => el.classList.remove('invalid'));
    bad.forEach(([list, i, field]) => {
      const el = list === 'set' ? $('#' + i) : $(`input[data-list="${list}"][data-idx="${i}"][data-field="${field}"]`);
      if (el) el.classList.add('invalid');
    });
    if (bad.some(([list]) => list !== 'parts')) $('#setup').open = true;

    return { errors, stocks, parts, kerf: kerf || 0, trim: trim || 0 };
  }

  /* ---------------- Optimieren ---------------- */

  function run() {
    // Leere Zeilen zwischendrin entfernen, damit Positionsnummern und Farben überall zusammenpassen
    renderTables();
    const v = validate();
    const box = $('#errors');
    if (v.errors.length) {
      box.innerHTML = `<strong>Bitte prüfe noch Folgendes:</strong><ul>${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
      box.hidden = false;
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    box.hidden = true;
    const btn = $('#run-btn');
    btn.disabled = true;
    btn.textContent = 'Rechne …';
    setTimeout(() => {
      try {
        if (state.mode === 'platten') {
          const res = Packer2D.solve({ stocks: v.stocks, parts: v.parts },
            { kerf: v.kerf, trim: v.trim, timeLimitMs: +(cur().effort || 1200) });
          renderResults2D(res, v);
        } else {
          const res = Packer1D.solve({ stocks: v.stocks, parts: v.parts }, { kerf: v.kerf, trim: v.trim });
          renderResults1D(res, v);
        }
        resultFresh = true;
        $('#results').hidden = false;
        fitA4Pages();
        $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        console.error(err);
        box.innerHTML = `<strong>Da ist leider etwas schiefgelaufen:</strong> ${esc(err.message)}`;
        box.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Zuschnitt berechnen';
      }
    }, 30);
  }

  /* ---------------- Ergebnis: Platten ---------------- */

  function shoppingList(items, countKey, unit) {
    const map = new Map();
    items.forEach((it) => {
      const k = it.stock.name + '|' + countKey(it.stock);
      map.set(k, { label: `${it.stock.name} (${countKey(it.stock)})`, n: (map.get(k)?.n || 0) + 1 });
    });
    return Array.from(map.values()).map((e) => `<li><strong>${e.n} ${unit}</strong> ${esc(e.label)}</li>`).join('');
  }

  function groupSame(list, sig) {
    const groups = [];
    list.forEach((it, i) => {
      const s = sig(it);
      const last = groups[groups.length - 1];
      if (last && last.sig === s) last.items.push(i);
      else groups.push({ sig: s, items: [i], first: it });
    });
    return groups;
  }

  /** „Pos. 3 Regalboden“ bzw. nur „Pos. 3“, wenn keine Bezeichnung eingetragen ist. */
  const posName = (p) => `Pos. ${p.pid + 1}${p.name ? ' ' + p.name : ''}`;

  function problemNotices(res, kind) {
    let html = '';
    const summarize = (arr) => {
      const m = new Map();
      const label = (p) => (kind === 'platten' ? posName(p) : p.name);
      arr.forEach((p) => m.set(label(p), (m.get(label(p)) || 0) + 1));
      return Array.from(m.entries()).map(([n, c]) => `${c}× ${esc(n)}`).join(', ');
    };
    if (res.tooBig.length) {
      html += `<div class="notice bad"><strong>Zu groß: ${summarize(res.tooBig)}.</strong> ${kind === 'platten'
        ? 'Passt so auf keine Platte. Prüfe die Maße, die Richtung („egal“ erlaubt das Drehen) oder nimm eine größere Platte.'
        : 'Länger als jede Stange. Prüfe die Maße oder füge längere Stangen hinzu.'}</div>`;
    }
    if (res.unplaced.length) {
      html += `<div class="notice bad"><strong>Material reicht nicht für: ${summarize(res.unplaced)}.</strong> Erhöhe beim Material die „Anzahl“ oder lass das Feld leer (= so viel wie nötig).</div>`;
    }
    return html;
  }

  function renderResults2D(res) {
    const s = res.stats;
    const groups = groupSame(res.sheets, (sh) => sh.stock.index + ':' +
      sh.placements.map((p) => `${p.pid},${p.x},${p.y},${p.w},${p.h}`).sort().join(';'));
    const problems = problemNotices(res, 'platten');

    let html = `<div class="card"><div class="no-print"><h2>Dein Zuschnittplan</h2>${problems}`;
    if (s.sheetCount) {
      html += `<p><strong>Das brauchst du:</strong></p><ul>${shoppingList(res.sheets, (st) => `${fmt(st.w)} × ${fmt(st.h)} mm`, '×')}</ul>
        <p class="meta">${pct(s.utilization)} der Fläche werden zu Teilen, ${s.cutCount} Schnitte insgesamt.
        ${groups.length > 1 ? `Es gibt ${groups.length} verschiedene Platten – jede bekommt ihr eigenes A4-Blatt.` : ''}</p>
        <div class="toolbar"><button type="button" class="btn btn-primary" data-action="print">A4-Blatt drucken / als PDF speichern</button></div>`;
    }
    html += `</div>`;

    let no = 1;
    groups.forEach((g, gi) => {
      const n = g.items.length;
      const range = n > 1 ? `Platten ${no}–${no + n - 1} von ${s.sheetCount}` : `Platte ${no} von ${s.sheetCount}`;
      no += n;
      html += a4Page(g.first, gi, n, range, res.settings, gi === 0 ? problems : '');
    });
    html += `</div>`;
    $('#results').innerHTML = html;
  }

  /* ---------------- A4-Blatt ---------------- */

  /** Ein A4-Blatt: Kopf, Zeichnung, Materialliste und Schnittfolge für eine Platte. */
  function a4Page(sh, gi, count, range, settings, problems) {
    const st = sh.stock;
    const today = new Date().toLocaleDateString('de-DE');
    return `<div class="a4-frame"><article class="a4"><div class="a4-in">
      <header class="a4-head"><h3>Zuschnittplan – ${range}</h3>
        ${count > 1 ? `<span class="a4-badge">${count}× genau gleich zuschneiden</span>` : ''}<span class="a4-date">${today}</span></header>
      <p class="a4-sub"><strong>${esc(st.name)}, ${fmt(st.w)} × ${fmt(st.h)} mm</strong> · Schnittbreite ${fmt(settings.kerf)} mm · Ausnutzung ${pct(sh.utilization)}</p>
      ${problems}
      <div class="a4-draw">${sheetSVG(sh, gi, settings)}</div>
      <p class="a4-legend">Rote Zahlen = Reihenfolge. Immer ganz durchsägen. Das Sägeblatt läuft <strong>rechts</strong> bzw. <strong>unterhalb</strong> der angezeichneten Linie.</p>
      <div class="a4-body">
        ${materialTable(sh)}
        <h4>So sägst du</h4>
        <ol class="a4-steps">${cutSteps(sh, gi, settings)}</ol>
        ${restPieces(sh)}
      </div>
    </div></article></div>`;
  }

  function materialTable(sh) {
    const m = new Map();
    sh.placements.forEach((p) => {
      const e = m.get(p.pid) || { pid: p.pid, name: p.name, n: 0, w: p.rot ? p.h : p.w, h: p.rot ? p.w : p.h, dir: p.dir };
      e.n++;
      m.set(p.pid, e);
    });
    const rows = Array.from(m.values()).sort((a, b) => a.pid - b.pid).map((e) =>
      `<tbody>${e.name ? `<tr class="a4-name"><td rowspan="2"><span class="pos" style="background:${color(e.pid)}">${e.pid + 1}</span></td><td colspan="4">${esc(e.name)}</td></tr><tr>`
        : `<tr><td><span class="pos" style="background:${color(e.pid)}">${e.pid + 1}</span></td>`}<td>${e.n}×</td><td>${fmt(e.w)}</td><td>${fmt(e.h)}</td><td>${DIRS[e.dir]}</td></tr></tbody>`);
    return `<h4>Teile auf dieser Platte (mm)</h4>
      <table class="a4-list"><thead><tr><th>Pos.</th><th>Anz.</th><th>Länge</th><th>Breite</th><th>Richtung</th></tr></thead>${rows.join('')}</table>`;
  }

  const size = (r) => `${fmt(r.w)}\u00a0×\u00a0${fmt(r.h)}`; // geschützte Leerzeichen: Maß nie umbrechen

  function restPieces(sh) {
    const rests = sh.free.filter((f) => Math.min(f.w, f.h) >= 80).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 4);
    if (!rests.length) return '';
    return `<p class="a4-rest"><strong>Reste zum Aufheben:</strong> ${rests.map(size).join(', ')} mm</p>`;
  }

  function cutSteps(sh, gi, settings) {
    const same = (a, b) => Math.abs(a - b) < 0.01;
    // Welche Teile sind nach diesem Schritt fertig?
    const done = (cuts) => {
      const n = new Map();
      cuts.flatMap(Packer2D.cutResult).forEach((r) => {
        const p = sh.placements.find((q) => same(q.x, r.x) && same(q.y, r.y) && same(q.w, r.w) && same(q.h, r.h));
        if (p) n.set(posName(p), (n.get(posName(p)) || 0) + 1);
      });
      return Array.from(n, ([label, k]) => `${k > 1 ? k + '× ' : ''}${esc(label)}`);
    };
    const steps = [];
    sh.cuts.forEach((c) => { (steps[c.step - 1] = steps[c.step - 1] || []).push(c); });
    let html = '';
    if (settings.trim > 0) {
      html += `<li><span class="cn pre">0</span><span>Rand ringsum <strong>${fmt(settings.trim)} mm</strong> abschneiden (gestrichelte Linie)</span></li>`;
    }
    steps.forEach((cuts) => {
      const c = cuts[0], P = c.piece, n = cuts.length;
      const whole = same(P.w, sh.stock.w - 2 * settings.trim) && same(P.h, sh.stock.h - 2 * settings.trim);
      const fin = done(cuts);
      html += `<li data-cut="${gi}-${c.step}"><span class="cn">${c.step}</span><span>${c.dir === 'h' ? 'Waagerecht' : 'Senkrecht'}, <strong>${n > 1 ? `${n}× je ` : ''}${fmt(c.offset)} mm</strong> von ${c.dir === 'h' ? 'oben' : 'links'}
        <small>${whole ? 'ganze Platte' : `Stück ${size(P)}`}${fin.length ? ` → <b>${fin.join(' + ')} fertig</b>` : ''}</small></span></li>`;
    });
    return html;
  }

  /**
   * Schrift so groß wie möglich wählen, damit alles auf ein A4-Blatt passt.
   * Erst wenn selbst die kleinste lesbare Schrift nicht reicht, geht es auf einem Folgeblatt weiter.
   */
  function fitA4Pages() {
    const SIZES = [[2, 11], [2, 10], [3, 10], [3, 9], [3, 8], [4, 7.5], [4, 7]];
    const tooFull = (b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1;
    $$('#results .a4-frame').forEach((f) => { f.style.zoom = 1; });

    const fit = (frame) => {
      const body = $('.a4-body', frame);
      for (const [cols, pt] of SIZES) {
        body.style.columnCount = cols;
        body.style.fontSize = pt + 'pt';
        if (!tooFull(body)) return;
      }
      // Reste stehen auch in der Zeichnung: lieber hier weglassen, als dafür ein zweites Blatt zu drucken
      const extra = $('.a4-rest', frame);
      if (extra) {
        extra.style.display = 'none';
        if (!tooFull(body)) return;
        extra.style.display = '';
      }
      const steps = $('.a4-steps', frame);
      const cont = frame.cloneNode(true);
      $$('.a4-draw, .a4-legend, .a4-list, .a4-sub, .notice, h4', cont).forEach((el) => el.remove());
      $('h3', cont).textContent = $('h3', frame).textContent.replace(/( \(Fortsetzung\))?$/, ' (Fortsetzung)');
      const contSteps = $('.a4-steps', cont);
      contSteps.innerHTML = '';
      const rest = $('.a4-rest', frame);
      if (rest) rest.remove();
      while (tooFull(body) && steps.children.length > 1) contSteps.prepend(steps.lastElementChild);
      if (!contSteps.children.length && !$('.a4-rest', cont)) return;
      frame.after(cont);
      if (steps.children.length > 1) fit(cont);
    };
    $$('#results .a4-frame').forEach(fit);
    scaleA4Pages();
  }

  /** Auf schmalen Bildschirmen das Blatt verkleinert anzeigen (gedruckt wird immer in Originalgröße). */
  function scaleA4Pages() {
    const card = $('#results .card');
    if (!card || !$('.a4-frame', card)) return;
    const cs = getComputedStyle(card);
    const avail = card.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    $$('.a4-frame', card).forEach((f) => { f.style.zoom = Math.min(1, avail / 796); });
  }

  function sheetSVG(sh, gi, settings) {
    const W = sh.stock.w, H = sh.stock.h, M = Math.max(W, H * 1.45); // M: Bezugsgröße für Schrift und Linien
    const pad = M * 0.035;
    let svg = `<svg viewBox="${-pad} ${-pad} ${W + pad * 1.2} ${H + pad * 1.2}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Zuschnittplan ${esc(sh.stock.name)}">
      <rect x="0" y="0" width="${W}" height="${H}" fill="#f3efe8" stroke="#3d3229" stroke-width="${M / 500}"/>`;
    // Reststücke
    sh.free.forEach((f) => {
      if (Math.min(f.w, f.h) >= 80) svg += textBlock(f.x, f.y, f.w, f.h, [['Rest', `${fmt(f.w)} × ${fmt(f.h)}`], [`Rest ${fmt(f.w)} × ${fmt(f.h)}`]], M, '#7d6f5c', 0.02);
    });
    // Teile
    sh.placements.forEach((p) => {
      const L = p.rot ? p.h : p.w, B = p.rot ? p.w : p.h;
      svg += `<rect class="piece-rect" x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${color(p.pid)}" stroke="#3d3229" stroke-width="${M / 700}">
        <title>${esc(posName(p))}: ${fmt(L)} × ${fmt(B)} mm</title></rect>`;
      svg += pieceLabel(p, L, B, M);
    });
    // Schnitte
    sh.cuts.forEach((c) => {
      const t = Math.max(c.t, M / 450);
      const r = c.dir === 'h'
        ? { x: c.x1, y: c.y + c.t / 2 - t / 2, w: c.x2 - c.x1, h: t }
        : { x: c.x + c.t / 2 - t / 2, y: c.y1, w: t, h: c.y2 - c.y1 };
      svg += `<rect class="cut-line" data-line="${gi}-${c.step}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`;
    });
    // Schnittnummern am Anfang der Linie, damit die Maße in der Mitte frei bleiben
    const rad = M / 85, dots = [];
    sh.cuts.forEach((c, i) => {
      // Bei vielen schmalen gleichen Schnitten nur den ersten beschriften, sonst verdecken die Kreise die Teile
      if (i && sh.cuts[i - 1].step === c.step && c.offset < rad * 5) return;
      const len = c.dir === 'h' ? c.x2 - c.x1 : c.y2 - c.y1;
      const at = (d) => (c.dir === 'h' ? { x: c.x1 + d, y: c.y + c.t / 2 } : { x: c.x + c.t / 2, y: c.y1 + d });
      // Liegt dort schon eine andere Nummer, auf der Linie weiterrücken
      let d = Math.min(rad * 2.2, len / 2);
      const free = (q) => dots.every((o) => Math.hypot(o.x - q.x, o.y - q.y) > rad * 2.1);
      for (let t = d; t <= len; t += rad / 2) if (free(at(t))) { d = t; break; }
      const { x: cx, y: cy } = at(d);
      dots.push({ x: cx, y: cy });
      svg += `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="#c8281c" stroke="#fff" stroke-width="${M / 900}"/><text x="${cx}" y="${cy}" font-size="${rad * (c.step > 99 ? 0.95 : 1.25)}" fill="#fff" text-anchor="middle" dominant-baseline="central" font-weight="700">${c.step}</text>`;
    });
    // Rand (Besäumung)
    if (settings.trim > 0) {
      svg += `<rect x="${settings.trim}" y="${settings.trim}" width="${W - 2 * settings.trim}" height="${H - 2 * settings.trim}" fill="none" stroke="#c8281c" stroke-dasharray="${M / 150} ${M / 250}" stroke-width="${M / 900}"/>`;
    }
    // Bemaßung außen
    const fs = M * 0.018;
    svg += `<text x="${W / 2}" y="${-pad * 0.4}" font-size="${fs}" text-anchor="middle" fill="#463f38">↔ Plattenlänge ${fmt(W)} mm</text>`;
    svg += `<text x="${-pad * 0.4}" y="${H / 2}" font-size="${fs}" text-anchor="middle" fill="#463f38" transform="rotate(-90 ${-pad * 0.4} ${H / 2})">Plattenbreite ${fmt(H)} mm</text>`;
    return svg + `</svg>`;
  }

  /** Große Teile: Positionsnummer in der Mitte, Maße an den Kanten. Kleine Teile: eine Zeile, notfalls nur die Nummer. */
  function pieceLabel(p, L, B, M) {
    const ink = '#1f1b17', cx = p.x + p.w / 2, cy = p.y + p.h / 2, fs = M * 0.018;
    if (p.w >= M * 0.11 && p.h >= M * 0.09) {
      const attr = `font-size="${fs}" fill="${ink}" text-anchor="middle" dominant-baseline="central" pointer-events="none"`;
      const ex = p.x + fs * 0.95, ey = p.y + fs * 0.95;
      // Bezeichnung unter die Nummer; zu lange Namen erst kleiner schreiben, dann kürzen
      const room = p.w - fs;
      const nfs = Math.max(M * 0.0125, Math.min(fs, room / (Math.max(1, p.name.length) * 0.56)));
      const max = Math.floor(room / (nfs * 0.56));
      const name = p.name.length > max ? p.name.slice(0, Math.max(1, max - 1)) + '…' : p.name;
      const ny = cy + M * 0.032; // unterhalb der seitlichen Maßzahl
      return `<text x="${cx}" y="${ey}" ${attr}>${fmt(p.w)}</text>
        ${name ? `<text x="${cx}" y="${ny}" ${attr.replace(/font-size="[^"]*"/, `font-size="${nfs}"`)}>${esc(name)}</text>` : ''}
        <text x="${ex}" y="${cy}" ${attr} transform="rotate(-90 ${ex} ${cy})">${fmt(p.h)}</text>
        <text x="${cx}" y="${cy}" ${attr.replace(/font-size="[^"]*"/, `font-size="${M * 0.034}" font-weight="700"`)}>${p.pid + 1}</text>`;
    }
    return textBlock(p.x, p.y, p.w, p.h, [...(p.name ? [[`${p.pid + 1} ${p.name}`, `${fmt(L)} × ${fmt(B)}`]] : []),
      [`${p.pid + 1}`, `${fmt(L)} × ${fmt(B)}`], [`${p.pid + 1}:  ${fmt(L)} × ${fmt(B)}`], [`${p.pid + 1}`]], M, ink, 0.018, 600);
  }

  /** Erste Beschriftungsvariante, die lesbar ins Rechteck passt, mittig setzen (ggf. gedreht). */
  function textBlock(x, y, w, h, variants, M, fill, maxSize, weight = 400) {
    const lh = 1.2, min = M * 0.0115;
    for (const lines of variants) {
      const chars = Math.max(...lines.map((l) => l.length));
      const fit = (bw, bh) => Math.min(bh / (lines.length * lh + 0.3), bw / (chars * 0.56 + 0.8), M * maxSize);
      const edge = lines.length > 1 ? M / 85 : 0; // mehrzeilig: Platz für die roten Schnittnummern am Rand
      const fsH = fit(w - edge, h - edge), fsV = fit(h - edge, w - edge);
      const vertical = fsV > fsH * 1.2, fs = vertical ? fsV : fsH;
      if (fs < min && lines !== variants[variants.length - 1]) continue;
      if (fs < M * 0.007) return '';
      const cx = x + w / 2, cy = y + h / 2, y0 = cy - ((lines.length - 1) * lh * fs) / 2;
      return `<text font-size="${fs}" font-weight="${weight}" fill="${fill}" text-anchor="middle" dominant-baseline="central" pointer-events="none"
        ${vertical ? `transform="rotate(-90 ${cx} ${cy})"` : ''}>${lines.map((l, i) => `<tspan x="${cx}" y="${y0 + i * lh * fs}">${esc(l)}</tspan>`).join('')}</text>`;
    }
    return '';
  }

  /* ---------------- Ergebnis: Leisten ---------------- */

  function renderResults1D(res) {
    const s = res.stats;
    const groups = groupSame(res.bars, (b) => b.stock.name + b.stock.length + ':' + b.pieces.map((p) => p.pid + '/' + p.length).join(','));
    let html = `<div class="card"><h2>Dein Schnittplan</h2>`;
    html += problemNotices(res, 'leisten');
    html += `<div class="stats">
      <div class="stat"><div class="v">${s.barCount}</div><div class="k">Stange${s.barCount === 1 ? '' : 'n'} benötigt</div></div>
      <div class="stat"><div class="v">${pct(s.utilization)}</div><div class="k">Materialausnutzung</div></div>
      <div class="stat"><div class="v">${fmt(s.wasteLength / 1000, 2)} m</div><div class="k">Verschnitt &amp; Reste</div></div>
      <div class="stat"><div class="v">${s.cutCount}</div><div class="k">Schnitte</div></div>
    </div>`;
    if (s.barCount) html += `<p><strong>Einkaufsliste:</strong></p><ul>${shoppingList(res.bars, (st) => `${fmt(st.length)} mm`, '×')}</ul>`;
    html += `<div class="toolbar no-print"><button type="button" class="btn" data-action="print">Drucken / als PDF speichern</button></div>`;

    const maxLen = Math.max(1, ...res.bars.map((b) => b.stock.length));
    let no = 1;
    groups.forEach((g) => {
      const b = g.first, n = g.items.length;
      const range = n > 1 ? `Stangen ${no}–${no + n - 1}` : `Stange ${no}`;
      no += n;
      html += `<div class="sheet">
        <div class="sheet-head"><h3>${range}</h3>${n > 1 ? `<span class="badge">${n}× genau gleich zuschneiden</span>` : ''}
          <span class="meta">${esc(b.stock.name)} · ${fmt(b.stock.length)} mm · Ausnutzung ${pct(b.utilization)}</span></div>
        <div class="svg-box">${barSVG(b, maxLen, res.settings)}</div>
        <table class="list"><tr><th>Schritt</th><th>Was</th><th>Länge</th></tr>
          ${res.settings.trim > 0 ? `<tr><td>0</td><td>Anfang gerade abschneiden</td><td>${fmt(res.settings.trim)} mm</td></tr>` : ''}
          ${b.pieces.map((p, i) => `<tr><td>${i + 1}</td><td><span class="swatch" style="background:${color(p.pid)}"></span> ${esc(p.name)}</td><td><strong>${fmt(p.length)} mm</strong></td></tr>`).join('')}
          <tr><td></td><td class="meta">Rest${b.offcut >= 300 ? ' – lohnt sich aufzuheben' : ' (Abfall)'}</td><td class="meta">${fmt(b.offcut)} mm</td></tr>
        </table>
        <p class="hint">Immer vom frisch gesägten Ende aus messen, die Säge neben der Linie auf der Restseite ansetzen.</p>
      </div>`;
    });
    html += `</div>`;
    $('#results').innerHTML = html;
  }

  function barSVG(b, maxLen, settings) {
    const W = 800, H = 84, sc = W / maxLen;
    const len = b.stock.length * sc;
    let svg = `<svg class="bar-svg" viewBox="-2 -2 ${W + 4} ${H + 30}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${len}" height="${H}" fill="#ede6da" stroke="#5a4c3d" stroke-width="1"/>`;
    b.pieces.forEach((p) => {
      const x = p.start * sc, w = p.length * sc;
      svg += `<rect class="p" x="${x}" y="0" width="${w}" height="${H}" fill="${color(p.pid)}"><title>${esc(p.name)}: ${fmt(p.length)} mm</title></rect>`;
      const num = fmt(p.length);
      const fs = Math.min(22, (w - 6) / (num.length * 0.6));
      if (fs >= 9) {
        const nameFs = Math.min(17, fs * 0.8);
        const maxChars = Math.floor((w - 8) / (nameFs * 0.56));
        const label = maxChars >= 4 ? (p.name.length > maxChars ? p.name.slice(0, maxChars - 1) + '…' : p.name) : '';
        svg += `<text x="${x + w / 2}" y="${H / 2 - (label ? fs * 0.55 : 0)}" font-size="${fs}" text-anchor="middle" dominant-baseline="central" font-weight="700">${esc(num)}</text>`;
        if (label) svg += `<text x="${x + w / 2}" y="${H / 2 + nameFs * 0.8}" font-size="${nameFs}" text-anchor="middle" dominant-baseline="central" fill="#463f38">${esc(label)}</text>`;
      }
    });
    if (b.offcut > 0) {
      const x = b.offcutStart * sc, w = b.offcut * sc;
      const t = `Rest ${fmt(b.offcut)}`;
      if (w > t.length * 8.5) svg += `<text x="${x + w / 2}" y="${H / 2}" font-size="15" text-anchor="middle" dominant-baseline="central" fill="#8c7d69">${t}</text>`;
    }
    svg += `<text x="0" y="${H + 20}" font-size="15" fill="#6c645b">0</text>
      <text x="${len}" y="${H + 20}" font-size="15" fill="#6c645b" text-anchor="end">${fmt(b.stock.length)} mm</text></svg>`;
    return svg;
  }

  /* ---------------- Speichern / Laden ---------------- */

  function downloadProject() {
    const blob = new Blob([JSON.stringify({ app: 'zuschnitt-optimierer', version: 1, ...state }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `zuschnitt-projekt-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function loadProject(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(reader.result);
        if (!d.platten || !d.leisten || !Array.isArray(d.platten.parts) || !Array.isArray(d.leisten.parts)) throw new Error('Format');
        state = { mode: d.mode === 'leisten' ? 'leisten' : 'platten', platten: d.platten, leisten: d.leisten };
        migrate(state);
        save(); renderMode();
      } catch (e) {
        alert('Diese Datei konnte nicht geöffnet werden. Ist es eine mit dieser App gespeicherte Projektdatei (.json)?');
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- Ereignisse ---------------- */

  function onInput(e) {
    const el = e.target;
    if (el.dataset.list) {
      const row = cur()[el.dataset.list][+el.dataset.idx];
      if (!row) return;
      row[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value;
      el.classList.remove('invalid');
      const parts = cur().parts;
      if (el.dataset.list === 'parts' && !isBlank(parts[parts.length - 1])) {
        parts.push(emptyPart(state.mode));
        $('#parts-table').tBodies[0].insertAdjacentHTML('beforeend', partRow(parts[parts.length - 1], parts.length - 1));
      }
      updateSum();
    } else if (el.id === 'kerf' || el.id === 'trim') {
      cur()[el.id] = el.value;
      el.classList.remove('invalid');
      updateSetup();
    } else if (el.id === 'effort') {
      cur().effort = el.value;
    } else return;
    save();
    markStale();
  }

  /** Enter springt ins nächste Feld – so lässt sich die Liste flott über den Ziffernblock tippen. */
  function onKeydown(e) {
    if (e.key !== 'Enter' || e.target.dataset.list !== 'parts') return;
    e.preventDefault();
    const fields = $$('#parts-table [data-list="parts"]:not(button)');
    const next = fields[fields.indexOf(e.target) + 1] || $('#run-btn');
    next.focus();
    if (next.select) next.select();
  }

  function onClick(e) {
    const modeBtn = e.target.closest('.mode-btn');
    if (modeBtn) { state.mode = modeBtn.dataset.mode; save(); renderMode(); return; }

    const t = e.target.closest('[data-action]');
    if (!t) return;
    const c = cur();
    switch (t.dataset.action) {
      case 'add-stock':
        c.stocks.push(state.mode === 'platten' ? { name: '', w: '', h: '', qty: null } : { name: '', length: '', qty: null });
        renderTables(); markStale(); save();
        $$(`input[data-list="stocks"][data-field="name"]`).pop().focus();
        break;
      case 'del':
        c[t.dataset.list].splice(+t.dataset.idx, 1);
        renderTables(); markStale(); save();
        break;
      case 'preset': {
        const p = PRESETS[state.mode][+t.dataset.idx];
        const row = state.mode === 'platten' ? { name: p.name, w: p.w, h: p.h, qty: null } : { name: p.name, length: p.length, qty: null };
        // Wurde bisher nur eine Schnellauswahl benutzt, wird sie ausgetauscht statt ergänzt
        const isPreset = PRESETS[state.mode].some((x) => x.name === c.stocks[0].name && x.w === c.stocks[0].w && x.length === c.stocks[0].length);
        if (c.stocks.length === 1 && isPreset && !c.stocks[0].qty) c.stocks[0] = row;
        else c.stocks.push(row);
        renderTables(); markStale(); save();
        break;
      }
      case 'example':
        state[state.mode] = clone(EXAMPLE[state.mode]);
        save(); renderMode();
        run();
        break;
      case 'save': downloadProject(); break;
      case 'clear':
        if (confirm('Wirklich alle Eingaben in diesem Bereich löschen?')) {
          state[state.mode] = clone(DEFAULTS[state.mode]);
          save(); renderMode();
        }
        break;
      case 'print':
        window.print();
        break;
    }
  }

  function setupTooltips() {
    const tt = $('#tooltip');
    const show = (el) => {
      tt.textContent = el.dataset.tip;
      tt.hidden = false;
      const r = el.getBoundingClientRect();
      const w = tt.offsetWidth;
      tt.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
      const top = r.bottom + 8;
      tt.style.top = (top + tt.offsetHeight > window.innerHeight ? r.top - tt.offsetHeight - 8 : top) + 'px';
    };
    const hide = () => { tt.hidden = true; };
    document.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-tip]'); if (el) show(el); });
    document.addEventListener('mouseout', (e) => { if (e.target.closest('[data-tip]')) hide(); });
    document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el) show(el); });
    document.addEventListener('focusout', (e) => { if (e.target.closest('[data-tip]')) hide(); });
    window.addEventListener('scroll', hide, { passive: true });
  }

  function setupCutHighlight() {
    const results = $('#results');
    const set = (li, on) => {
      li.classList.toggle('hl', on);
      $$(`[data-line="${li.dataset.cut}"]`, results).forEach((r) => r.classList.toggle('hl', on));
    };
    results.addEventListener('mouseover', (e) => { const li = e.target.closest('li[data-cut]'); if (li) set(li, true); });
    results.addEventListener('mouseout', (e) => { const li = e.target.closest('li[data-cut]'); if (li) set(li, false); });
  }

  function init() {
    const form = $('#form');
    form.addEventListener('input', onInput);
    form.addEventListener('change', onInput);
    form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
    document.addEventListener('click', onClick);
    $('#load-file').addEventListener('change', (e) => { if (e.target.files[0]) loadProject(e.target.files[0]); e.target.value = ''; });
    form.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', scaleA4Pages);
    setupTooltips();
    setupCutHighlight();
    // Wer schon Teile eingegeben hat, braucht die Einführung nicht mehr aufgeklappt
    if (load() && state.platten.parts.some((p) => p.w)) $('#intro').open = false;
    renderMode();
  }

  init();

  // Offline-Funktion; beim Öffnen per Doppelklick (file://) gibt es sie nicht und sie wird dort nicht gebraucht
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
