/*
 * Selbsttest der Rechenkerne. Ausführen mit:  node test/test.js
 * Prüft u. a., dass sich keine Teile überlappen, alles innerhalb der Platte liegt,
 * die Schnittbreite eingehalten wird und die Maserung respektiert wird.
 */
'use strict';
const assert = require('assert');
const Packer2D = require('../js/packer2d.js');
const Packer1D = require('../js/packer1d.js');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

/** Prüft ein 2D-Ergebnis auf geometrische Korrektheit. */
function check2D(res, input, kerf, trim) {
  const total = input.parts.reduce((a, p) => a + p.qty, 0);
  const placed = res.sheets.reduce((a, s) => a + s.placements.length, 0);
  assert.strictEqual(placed + res.unplaced.length + res.tooBig.length, total, 'Teileanzahl stimmt nicht');
  for (const s of res.sheets) {
    const P = s.placements;
    for (const p of P) {
      assert(p.x >= trim - 1e-6 && p.y >= trim - 1e-6, 'Teil im Randbereich');
      assert(p.x + p.w <= s.stock.w - trim + 1e-6 && p.y + p.h <= s.stock.h - trim + 1e-6, 'Teil ragt über die Platte');
      const part = input.parts[p.pid];
      if (part.grain && s.stock.grain) assert(!p.rot, 'Teil mit Maserung wurde gedreht');
      if (part.dir === 'laengs') assert(!p.rot, 'Richtung längs missachtet');
      if (part.dir === 'quer') assert(p.rot, 'Richtung quer missachtet');
      const dims = p.rot ? [p.h, p.w] : [p.w, p.h];
      assert(Math.abs(dims[0] - part.w) < 1e-6 && Math.abs(dims[1] - part.h) < 1e-6, 'Maß verändert');
    }
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j];
      // Abstand zwischen zwei Teilen muss mind. eine Schnittbreite sein (sonst Überlappung)
      const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
      const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
      assert(gapX >= kerf - 1e-6 || gapY >= kerf - 1e-6, `Teile zu dicht/überlappend: ${JSON.stringify(a)} ${JSON.stringify(b)}`);
    }
    // Schnitte dürfen kein Teil durchtrennen
    for (const c of s.cuts) for (const p of P) {
      if (c.dir === 'h') {
        const crossesX = c.x1 < p.x + p.w - 1e-6 && c.x2 > p.x + 1e-6;
        const inside = c.y > p.y + 1e-6 && c.y < p.y + p.h - 1e-6;
        assert(!(crossesX && inside), 'Längsschnitt durchtrennt ein Teil');
      } else {
        const crossesY = c.y1 < p.y + p.h - 1e-6 && c.y2 > p.y + 1e-6;
        const inside = c.x > p.x + 1e-6 && c.x < p.x + p.w - 1e-6;
        assert(!(crossesY && inside), 'Querschnitt durchtrennt ein Teil');
      }
    }
    // Schnittnummern fortlaufend
    s.cuts.forEach((c, i) => assert.strictEqual(c.nr, i + 1));
    // Schnittfolge wirklich "nachsägen": Jeder Schnitt braucht ein Stück, das es schon gibt,
    // und am Ende muss jedes Teil einzeln daliegen.
    const same = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 1e-3);
    const pieces = [{ x: trim, y: trim, w: s.stock.w - 2 * trim, h: s.stock.h - 2 * trim }];
    for (const c of s.cuts) {
      const i = pieces.findIndex((p) => same(p, c.piece));
      assert(i >= 0, 'Schnitt ' + c.nr + ' an einem Stück, das es noch nicht gibt');
      pieces.splice(i, 1, ...Packer2D.cutResult(c));
    }
    for (const p of P) assert(pieces.some((q) => same(p, q)), 'Teil ist nach allen Schnitten nicht fertig');
  }
}

console.log('Plattenzuschnitt (2D)');

test('Einzelnes Teil passt genau auf die Platte', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 500, qty: null }], parts: [{ name: 'A', w: 1000, h: 500, qty: 1 }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 50 });
  assert.strictEqual(r.sheets.length, 1);
  assert.strictEqual(r.sheets[0].cuts.length, 0);
  assert(Math.abs(r.stats.utilization - 1) < 1e-9);
});

test('Schnittbreite wird berücksichtigt: 2 × 500 passt nicht auf 1000', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 500, qty: null }], parts: [{ name: 'A', w: 500, h: 500, qty: 2 }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 50 });
  assert.strictEqual(r.sheets.length, 2);
  const r0 = Packer2D.solve(input, { kerf: 0, timeLimitMs: 50 });
  assert.strictEqual(r0.sheets.length, 1);
});

test('Teile werden gedreht, wenn erlaubt', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 400, qty: null }], parts: [{ name: 'A', w: 300, h: 900, qty: 1 }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 50 });
  assert.strictEqual(r.tooBig.length, 0);
  assert(r.sheets[0].placements[0].rot);
});

test('Maserung verhindert Drehen', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 400, qty: null, grain: true }], parts: [{ name: 'A', w: 300, h: 900, qty: 1, grain: true }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 50 });
  assert.strictEqual(r.tooBig.length, 1);
});

test('Richtung längs/quer wird eingehalten (auch ohne Maserung der Platte)', () => {
  const stocks = [{ name: 'P', w: 1000, h: 400, qty: null }];
  const go = (w, h, dir) => Packer2D.solve({ stocks, parts: [{ name: 'A', w, h, qty: 1, dir }] }, { kerf: 3, timeLimitMs: 20 });
  assert.strictEqual(go(900, 300, 'laengs').sheets[0].placements[0].rot, false);
  assert.strictEqual(go(900, 300, 'quer').tooBig.length, 1);
  assert.strictEqual(go(300, 900, 'laengs').tooBig.length, 1);
  const q = go(300, 900, 'quer').sheets[0].placements[0];
  assert(q.rot && q.w === 900 && q.h === 300);
});

test('Begrenzte Plattenanzahl meldet fehlende Teile', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 1000, qty: 1 }], parts: [{ name: 'A', w: 600, h: 600, qty: 3 }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 50 });
  assert.strictEqual(r.sheets.length, 1);
  assert.strictEqual(r.unplaced.length, 2);
  check2D(r, input, 3, 0);
});

test('Randbesäumung wird freigehalten', () => {
  const input = { stocks: [{ name: 'P', w: 1000, h: 1000, qty: null }], parts: [{ name: 'A', w: 990, h: 990, qty: 1 }] };
  assert.strictEqual(Packer2D.solve(input, { kerf: 3, trim: 10, timeLimitMs: 50 }).tooBig.length, 1);
  const r = Packer2D.solve(input, { kerf: 3, trim: 5, timeLimitMs: 50 });
  assert.strictEqual(r.tooBig.length, 0);
  check2D(r, input, 3, 5);
});

test('Beispiel-Schrank: geometrisch korrekt, 1 Platte', () => {
  const input = {
    stocks: [{ name: 'Spanplatte', w: 2800, h: 2070, qty: null, grain: false }],
    parts: [
      { name: 'Seitenwand', w: 1800, h: 400, qty: 2 }, { name: 'Boden', w: 762, h: 400, qty: 2 },
      { name: 'Einlegeboden', w: 760, h: 380, qty: 4 }, { name: 'Sockel', w: 762, h: 80, qty: 1 },
      { name: 'Leiste', w: 762, h: 100, qty: 2 },
    ],
  };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 300 });
  check2D(r, input, 3, 0);
  assert.strictEqual(r.sheets.length, 1);
});

test('Zufällige Aufgaben: immer geometrisch korrekt (200 Durchläufe)', () => {
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let t = 0; t < 200; t++) {
    const stocks = [{ name: 'A', w: 2800, h: 2070, qty: rnd() < 0.3 ? 2 : null, grain: rnd() < 0.5 }];
    if (rnd() < 0.4) stocks.push({ name: 'B', w: 1250, h: 625, qty: null, grain: false });
    const parts = [];
    const n = 1 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      parts.push({ name: 'T' + i, w: Math.round(50 + rnd() * 1500), h: Math.round(30 + rnd() * 900),
        qty: 1 + Math.floor(rnd() * 6), grain: false, dir: ['egal', 'laengs', 'quer'][Math.floor(rnd() * 3)] });
    }
    const kerf = [0, 2.5, 3, 4][Math.floor(rnd() * 4)], trim = rnd() < 0.3 ? 8 : 0;
    const input = { stocks, parts };
    const r = Packer2D.solve(input, { kerf, trim, timeLimitMs: 15, seed: t + 1 });
    check2D(r, input, kerf, trim);
  }
});

test('Optimierung ist besser als naive Abschätzung (viele kleine Teile)', () => {
  const input = { stocks: [{ name: 'P', w: 2800, h: 2070, qty: null }], parts: [{ name: 'A', w: 400, h: 300, qty: 40 }] };
  const r = Packer2D.solve(input, { kerf: 3, timeLimitMs: 300 });
  check2D(r, input, 3, 0);
  // 40 × 0,12 m² = 4,8 m² ; eine Platte = 5,8 m² -> muss auf 1 Platte passen (6×6=36 + Rest)
  console.log(`       -> ${r.sheets.length} Platte(n), Ausnutzung ${(r.stats.utilization * 100).toFixed(1)} %, ${r.stats.runs} Varianten in ${r.stats.timeMs} ms`);
  assert(r.sheets.length <= 2);
});

console.log('\nLängenzuschnitt (1D)');

function check1D(res, input, kerf, trim) {
  const total = input.parts.reduce((a, p) => a + p.qty, 0);
  const placed = res.bars.reduce((a, b) => a + b.pieces.length, 0);
  assert.strictEqual(placed + res.unplaced.length + res.tooBig.length, total, 'Anzahl stimmt nicht');
  for (const b of res.bars) {
    const sum = b.pieces.reduce((a, p) => a + p.length, 0);
    const need = sum + (b.pieces.length - 1) * kerf + 2 * trim;
    assert(need <= b.stock.length + 1e-6, `Stange überfüllt: ${need} > ${b.stock.length}`);
    for (let i = 1; i < b.pieces.length; i++) {
      const prev = b.pieces[i - 1];
      assert(b.pieces[i].start >= prev.start + prev.length + kerf - 1e-6, 'Schnittbreite nicht eingehalten');
    }
  }
}

test('Exakte Füllung ohne Schnittbreite am Ende', () => {
  const input = { stocks: [{ name: 'L', length: 2403, qty: null }], parts: [{ name: 'A', length: 1200, qty: 2 }] };
  const r = Packer1D.solve(input, { kerf: 3 });
  assert.strictEqual(r.bars.length, 1);
  check1D(r, input, 3, 0);
});

test('Schnittbreite zwingt zweite Stange', () => {
  const input = { stocks: [{ name: 'L', length: 2402, qty: null }], parts: [{ name: 'A', length: 1200, qty: 2 }] };
  const r = Packer1D.solve(input, { kerf: 3 });
  assert.strictEqual(r.bars.length, 2);
});

test('Optimal bei klassischer Aufgabe', () => {
  // 3000er Stangen: 4×900, 4×1500, 4×700, 2×1100. Pro Stange passt nur ein 1500er -> 6 Stangen sind optimal
  const input = { stocks: [{ name: 'K', length: 3000, qty: null }], parts: [
    { name: 'P', length: 900, qty: 4 }, { name: 'L', length: 1500, qty: 4 },
    { name: 'Q', length: 700, qty: 4 }, { name: 'S', length: 1100, qty: 2 }] };
  const r = Packer1D.solve(input, { kerf: 3, trim: 10 });
  check1D(r, input, 3, 10);
  console.log(`       -> ${r.bars.length} Stangen, Ausnutzung ${(r.stats.utilization * 100).toFixed(1)} %`);
  assert.strictEqual(r.bars.length, 6);
});

test('Dezimalwerte (Schnittbreite 2,5 mm)', () => {
  const input = { stocks: [{ name: 'L', length: 1000, qty: null }], parts: [{ name: 'A', length: 330.5, qty: 3 }] };
  const r = Packer1D.solve(input, { kerf: 2.5 });
  check1D(r, input, 2.5, 0);
  assert.strictEqual(r.bars.length, 1);
});

test('Zu lange Stücke und knappes Material werden gemeldet', () => {
  const input = { stocks: [{ name: 'L', length: 1000, qty: 1 }], parts: [{ name: 'A', length: 1200, qty: 1 }, { name: 'B', length: 600, qty: 2 }] };
  const r = Packer1D.solve(input, { kerf: 3 });
  assert.strictEqual(r.tooBig.length, 1);
  assert.strictEqual(r.unplaced.length, 1);
});

test('Mehrere Stangenlängen, zufällig (200 Durchläufe)', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let t = 0; t < 200; t++) {
    const stocks = [{ name: 'A', length: 2400, qty: null }, { name: 'B', length: 3000, qty: rnd() < 0.5 ? 2 : null }];
    const parts = [];
    for (let i = 0; i < 1 + Math.floor(rnd() * 6); i++) parts.push({ name: 'T' + i, length: Math.round(100 + rnd() * 2500), qty: 1 + Math.floor(rnd() * 5) });
    const input = { stocks, parts };
    const kerf = [0, 3, 4][Math.floor(rnd() * 3)], trim = rnd() < 0.3 ? 10 : 0;
    check1D(Packer1D.solve(input, { kerf, trim }), input, kerf, trim);
  }
});

console.log('\nInstallierbare App');

test('Offline-Funktion: Dateien vorhanden und VERSION aktuell', () => {
  const fs = require('fs'), path = require('path');
  const root = path.join(__dirname, '..');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const assets = [...sw.match(/ASSETS = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => (m[1] === './' ? 'index.html' : m[1]));
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const [, f] of html.matchAll(/(?:src|href)="((?:css|js|icons)\/[^"]+)"/g)) assert(assets.includes(f), f + ' fehlt in der Liste ASSETS in sw.js');
  const hash = require('crypto').createHash('sha256');
  for (const f of assets) {
    const data = fs.readFileSync(path.join(root, f));
    hash.update(f).update(f.endsWith('.png') ? data : data.toString('utf8').replace(/\r\n/g, '\n'));
  }
  const soll = hash.digest('hex').slice(0, 12);
  assert.strictEqual(sw.match(/VERSION = '([^']*)'/)[1], soll, `App wurde geändert: in sw.js VERSION = '${soll}' eintragen`);
});

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
