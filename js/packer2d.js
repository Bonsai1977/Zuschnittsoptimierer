/*
 * Packer2D – Plattenzuschnitt-Optimierung
 * ---------------------------------------
 * Verteilt rechteckige Teile auf rechteckige Rohplatten so, dass möglichst
 * wenig Material verbraucht wird.
 *
 * Wichtige Eigenschaften (so arbeitet man auch in der Werkstatt):
 *  - Guillotine-Schnitte: Jeder Schnitt geht immer komplett von einer Kante
 *    des aktuellen Stücks bis zur gegenüberliegenden Kante. So kann man den
 *    Plan mit jeder Kreissäge / Plattensäge tatsächlich umsetzen.
 *  - Schnittbreite (Schnittfuge): Das Sägeblatt "frisst" bei jedem Schnitt
 *    ein paar Millimeter Material weg. Das wird berücksichtigt.
 *  - Randbesäumung: Optional wird ringsum ein Rand abgezogen.
 *  - Maserung: Teile mit "Maserung beachten" werden auf Platten mit Maserung
 *    nicht gedreht (Länge des Teils läuft entlang der Plattenlänge).
 *  - Richtung (dir): 'laengs' = Länge des Teils liegt entlang der Plattenlänge,
 *    'quer' = Länge des Teils liegt entlang der Plattenbreite, sonst frei drehbar.
 *
 * Koordinaten: x = entlang der Plattenlänge, y = entlang der Plattenbreite.
 * Alle Maße in Millimetern.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Packer2D = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EPS = 1e-6;

  // Wie wird ein freier Bereich für ein Teil ausgewählt?
  const FIT_RULES = ['baf', 'bssf', 'blsf', 'tl'];
  // Wie wird der Rest nach dem Einsetzen geteilt (welcher Schnitt zuerst)?
  const SPLIT_RULES = ['sla', 'lla', 'minas', 'maxas', 'sa', 'la'];
  // In welcher Reihenfolge werden die Teile probiert?
  const SORTS = {
    flaeche: (a, b) => b.w * b.h - a.w * a.h,
    laengsteSeite: (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
    umfang: (a, b) => b.w + b.h - (a.w + a.h),
    laenge: (a, b) => b.w - a.w || b.h - a.h,
    breite: (a, b) => b.h - a.h || b.w - a.w,
    kuerzesteSeite: (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || b.w * b.h - a.w * a.h,
  };

  /* ---------- Hilfsfunktionen ---------- */

  function lexLess(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i] - EPS) return true;
      if (a[i] > b[i] + EPS) return false;
    }
    return false;
  }

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function now() {
    return (typeof performance !== 'undefined' ? performance : Date).now();
  }

  /** Teile mit Anzahl > 1 in einzelne Instanzen auflösen. */
  function expand(parts) {
    const out = [];
    parts.forEach((p, pi) => {
      for (let i = 0; i < p.qty; i++) {
        out.push({ uid: out.length, pid: pi, name: p.name, w: p.w, h: p.h, grain: !!p.grain, dir: p.dir || 'egal', copy: i + 1 });
      }
    });
    return out;
  }

  /** Erlaubte Lagen eines Teils auf einer bestimmten Plattenart. */
  function orientations(item, stock) {
    const straight = { w: item.w, h: item.h, rot: false };
    const turned = { w: item.h, h: item.w, rot: true };
    if (item.dir === 'laengs' || (item.grain && stock.grain)) return [straight];
    if (item.dir === 'quer') return [turned];
    return Math.abs(item.w - item.h) > EPS ? [straight, turned] : [straight];
  }

  function usable(stock, trim) {
    return { w: stock.w - 2 * trim, h: stock.h - 2 * trim };
  }

  function fitsStock(item, stock, trim) {
    const u = usable(stock, trim);
    return orientations(item, stock).some((o) => o.w <= u.w + EPS && o.h <= u.h + EPS);
  }

  function fitScore(rule, fr, w, h) {
    const lw = fr.w - w, lh = fr.h - h;
    switch (rule) {
      case 'baf': return [fr.w * fr.h - w * h, Math.min(lw, lh)];
      case 'bssf': return [Math.min(lw, lh), Math.max(lw, lh)];
      case 'blsf': return [Math.max(lw, lh), Math.min(lw, lh)];
      case 'tl': return [fr.y, fr.x]; // oben links zuerst
      default: return [0, 0];
    }
  }

  /** true = erst den durchgehenden Längsschnitt (horizontale Linie), sonst erst Querschnitt. */
  function splitHorizontal(rule, fr, w, h) {
    const lw = fr.w - w, lh = fr.h - h;
    switch (rule) {
      case 'sla': return lw <= lh;
      case 'lla': return lw > lh;
      case 'minas': return w * lh > lw * h;
      case 'maxas': return w * lh <= lw * h;
      case 'sa': return fr.w <= fr.h;
      case 'la': return fr.w > fr.h;
      default: return true;
    }
  }

  /* ---------- Eine Platte füllen ---------- */

  /**
   * Füllt eine einzelne Platte mit Teilen aus `items` (in dieser Reihenfolge probiert).
   * Gibt die Platzierungen, die Schnitte und die übrig gebliebenen Freiflächen zurück.
   */
  function packSheet(stock, items, kerf, trim, fitRule, splitRule) {
    const u = usable(stock, trim);
    const free = [{ x: trim, y: trim, w: u.w, h: u.h, depth: 0 }];
    const placements = [];
    const cuts = [];
    const placedIdx = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let best = null;
      const ors = orientations(item, stock);
      for (let fi = 0; fi < free.length; fi++) {
        const fr = free[fi];
        for (const o of ors) {
          if (o.w <= fr.w + EPS && o.h <= fr.h + EPS) {
            const s = fitScore(fitRule, fr, o.w, o.h);
            if (!best || lexLess(s, best.s)) best = { fi, o, s };
          }
        }
      }
      if (!best) continue;

      const fr = free[best.fi];
      free.splice(best.fi, 1);
      const { w, h, rot } = best.o;
      placements.push({
        x: fr.x, y: fr.y, w, h, rot,
        uid: item.uid, pid: item.pid, name: item.name, copy: item.copy, grain: item.grain, dir: item.dir,
      });
      placedIdx.push(i);

      const lw = fr.w - w, lh = fr.h - h;
      const d = fr.depth;
      const kerfW = (rest) => Math.min(kerf, rest);

      if (splitHorizontal(splitRule, fr, w, h)) {
        // 1) Längsschnitt über die ganze Breite des Stücks, 2) Querschnitt im oberen Streifen
        if (lh > EPS) {
          cuts.push({ dir: 'h', x1: fr.x, x2: fr.x + fr.w, y: fr.y + h, t: kerfW(lh), depth: d,
            piece: { x: fr.x, y: fr.y, w: fr.w, h: fr.h }, offset: h });
          if (lh - kerf > EPS) free.push({ x: fr.x, y: fr.y + h + kerf, w: fr.w, h: lh - kerf, depth: d + 1 });
        }
        if (lw > EPS) {
          cuts.push({ dir: 'v', y1: fr.y, y2: fr.y + h, x: fr.x + w, t: kerfW(lw), depth: d + (lh > EPS ? 1 : 0),
            piece: { x: fr.x, y: fr.y, w: fr.w, h }, offset: w });
          if (lw - kerf > EPS) free.push({ x: fr.x + w + kerf, y: fr.y, w: lw - kerf, h, depth: d + 2 });
        }
      } else {
        // 1) Querschnitt über die ganze Höhe des Stücks, 2) Längsschnitt im linken Streifen
        if (lw > EPS) {
          cuts.push({ dir: 'v', y1: fr.y, y2: fr.y + fr.h, x: fr.x + w, t: kerfW(lw), depth: d,
            piece: { x: fr.x, y: fr.y, w: fr.w, h: fr.h }, offset: w });
          if (lw - kerf > EPS) free.push({ x: fr.x + w + kerf, y: fr.y, w: lw - kerf, h: fr.h, depth: d + 1 });
        }
        if (lh > EPS) {
          cuts.push({ dir: 'h', x1: fr.x, x2: fr.x + w, y: fr.y + h, t: kerfW(lh), depth: d + (lw > EPS ? 1 : 0),
            piece: { x: fr.x, y: fr.y, w, h: fr.h }, offset: h });
          if (lh - kerf > EPS) free.push({ x: fr.x, y: fr.y + h + kerf, w, h: lh - kerf, depth: d + 2 });
        }
      }
    }

    return { placements, cuts, free, placedIdx };
  }

  /* ---------- Mehrere Platten ---------- */

  function runGreedy(order, stocks, kerf, trim, fitRule, splitRule) {
    let remaining = order.slice();
    const avail = stocks.map((s) => (s.qty == null ? Infinity : s.qty));
    const sheets = [];

    while (remaining.length) {
      let best = null;
      for (let si = 0; si < stocks.length; si++) {
        if (avail[si] <= 0) continue;
        const st = stocks[si];
        const res = packSheet(st, remaining, kerf, trim, fitRule, splitRule);
        if (!res.placements.length) continue;
        const placedArea = res.placements.reduce((a, p) => a + p.w * p.h, 0);
        const util = placedArea / (st.w * st.h);
        // Wenn alles Übrige auf diese Platte passt, kleinste Platte bevorzugen.
        const all = res.placedIdx.length === remaining.length;
        const key = [all ? 0 : 1, all ? st.w * st.h : -util, -placedArea];
        if (!best || lexLess(key, best.key)) best = { key, si, res, placedArea };
      }
      if (!best) break;
      avail[best.si]--;
      const set = new Set(best.res.placedIdx);
      remaining = remaining.filter((_, i) => !set.has(i));
      sheets.push({ stockIndex: best.si, stock: stocks[best.si], ...best.res, placedArea: best.placedArea });
    }
    return { sheets, unplaced: remaining };
  }

  function evaluate(run) {
    const unplacedArea = run.unplaced.reduce((a, p) => a + p.w * p.h, 0);
    const stockArea = run.sheets.reduce((a, s) => a + s.stock.w * s.stock.h, 0);
    // Große zusammenhängende Reststücke sind wertvoller als viele kleine Streifen.
    let restQuality = 0;
    for (const s of run.sheets) for (const f of s.free) restQuality += (f.w * f.h) * (f.w * f.h);
    const cutCount = run.sheets.reduce((a, s) => a + s.cuts.length, 0);
    return [unplacedArea, stockArea, run.sheets.length, -restQuality / 1e12, cutCount];
  }

  /** Die beiden Stücke, die nach einem Schnitt übrig sind (links/oben, rechts/unten). */
  function cutResult(c) {
    const P = c.piece, k = c.offset + c.t;
    return c.dir === 'h'
      ? [{ x: P.x, y: P.y, w: P.w, h: c.offset }, { x: P.x, y: P.y + k, w: P.w, h: P.h - k }]
      : [{ x: P.x, y: P.y, w: c.offset, h: P.h }, { x: P.x + k, y: P.y, w: P.w - k, h: P.h }];
  }

  const sameRect = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 1e-3);

  /**
   * Schnitte in Werkstatt-Reihenfolge bringen: Ein abgesägtes Stück wird erst fertig zerlegt,
   * bevor es mit dem Rest weitergeht. nr = laufende Schnittnummer; step = Arbeitsschritt
   * (mehrere gleiche Schnitte direkt nacheinander am selben Stück bilden einen Schritt).
   */
  function orderCuts(cuts, root) {
    const open = cuts.slice(), out = [], todo = [root];
    let step = 0;
    while (todo.length) {
      const piece = todo.pop();
      const i = open.findIndex((c) => sameRect(c.piece, piece));
      if (i < 0) continue;
      const c = open.splice(i, 1)[0];
      const [first, rest] = cutResult(c);
      const prev = out[out.length - 1];
      const repeat = prev && prev.dir === c.dir && Math.abs(prev.offset - c.offset) < EPS && sameRect(cutResult(prev)[1], piece);
      if (!repeat) step++;
      out.push({ ...c, nr: out.length + 1, step });
      todo.push(rest, first);
    }
    return out;
  }

  /**
   * Hauptfunktion.
   * @param {object} input  { stocks: [{name,w,h,qty|null,grain}], parts: [{name,w,h,qty,grain}] }
   * @param {object} opts   { kerf=3, trim=0, timeLimitMs=1000, seed=1 }
   */
  function solve(input, opts = {}) {
    const kerf = Math.max(0, +opts.kerf || 0);
    const trim = Math.max(0, +opts.trim || 0);
    const timeLimit = opts.timeLimitMs == null ? 1000 : opts.timeLimitMs;
    const rnd = mulberry32(opts.seed || 1);
    const stocks = input.stocks.map((s, i) => ({ ...s, index: i }));
    const all = expand(input.parts);

    const tooBig = all.filter((it) => !stocks.some((s) => fitsStock(it, s, trim)));
    const items = all.filter((it) => !tooBig.includes(it));

    let best = null, bestScore = null, bestOrder = null, runs = 0;
    const consider = (order, fit, split) => {
      const run = runGreedy(order, stocks, kerf, trim, fit, split);
      runs++;
      const sc = evaluate(run);
      if (!best || lexLess(sc, bestScore)) {
        best = run; bestScore = sc; bestOrder = { order, fit, split };
      }
    };

    const start = now();
    // 1) Alle festen Kombinationen ausprobieren
    for (const key of Object.keys(SORTS)) {
      const order = items.slice().sort(SORTS[key]);
      for (const fit of FIT_RULES) for (const split of SPLIT_RULES) consider(order, fit, split);
      if (now() - start > timeLimit * 3) break; // Notbremse bei riesigen Listen
    }
    // 2) Zufällige Verbesserungen bis zum Zeitlimit
    if (items.length > 1) {
      while (now() - start < timeLimit) {
        const order = bestOrder.order.slice();
        const swaps = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < swaps; k++) {
          const a = Math.floor(rnd() * order.length), b = Math.floor(rnd() * order.length);
          [order[a], order[b]] = [order[b], order[a]];
        }
        const fit = rnd() < 0.7 ? bestOrder.fit : FIT_RULES[Math.floor(rnd() * FIT_RULES.length)];
        const split = rnd() < 0.7 ? bestOrder.split : SPLIT_RULES[Math.floor(rnd() * SPLIT_RULES.length)];
        consider(order, fit, split);
      }
    }

    if (!best) best = { sheets: [], unplaced: [] };

    const sheets = best.sheets.map((s) => {
      const sheetArea = s.stock.w * s.stock.h;
      return {
        stock: s.stock,
        placements: s.placements,
        cuts: orderCuts(s.cuts, { x: trim, y: trim, ...usable(s.stock, trim) }),
        free: s.free.map(({ x, y, w, h }) => ({ x, y, w, h })),
        partsArea: s.placedArea,
        sheetArea,
        utilization: s.placedArea / sheetArea,
      };
    });

    const partsArea = sheets.reduce((a, s) => a + s.partsArea, 0);
    const stockArea = sheets.reduce((a, s) => a + s.sheetArea, 0);
    return {
      sheets,
      unplaced: best.unplaced,          // passt grundsätzlich, aber Material reicht nicht
      tooBig,                           // passt auf keine Plattenart
      stats: {
        sheetCount: sheets.length,
        partsArea, stockArea,
        wasteArea: stockArea - partsArea,
        utilization: stockArea ? partsArea / stockArea : 0,
        cutCount: sheets.reduce((a, s) => a + s.cuts.length, 0),
        runs,
        timeMs: Math.round(now() - start),
      },
      settings: { kerf, trim },
    };
  }

  return { solve, cutResult, packSheet, expand, _internals: { FIT_RULES, SPLIT_RULES, SORTS } };
});
