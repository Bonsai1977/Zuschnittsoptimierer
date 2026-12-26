/*
 * Packer1D – Längenzuschnitt (Leisten, Latten, Kanthölzer, Rohre …)
 * -----------------------------------------------------------------
 * Hier zählt nur die Länge. Die App verteilt die benötigten Stücke so auf
 * die vorhandenen Stangen, dass möglichst wenige Stangen gebraucht werden.
 *
 * Vorgehen: Stange für Stange wird die Kombination von Stücken gesucht, die
 * die Stange am besten ausfüllt (exakte "Rucksack"-Berechnung). Das liefert
 * in der Praxis sehr gute Ergebnisse.
 *
 * Schnittbreite: Zwischen zwei Stücken geht jeweils eine Sägeblattbreite
 * verloren. Endet das letzte Stück genau am Stangenende, braucht es dort
 * keinen Schnitt mehr.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Packer1D = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isInt(v) { return Math.abs(v - Math.round(v)) < 1e-9; }

  /**
   * Beste Teilmenge suchen: maximale Summe <= cap.
   * groups: [{len, count}] (len bereits inkl. Schnittbreite, ganzzahlig)
   * Rückgabe: Array mit Anzahl pro Gruppe.
   */
  function bestSubset(groups, cap) {
    // Binäre Aufteilung: Anzahl n -> Pakete 1,2,4,…  (schneller als Einzelstücke)
    const items = [];
    groups.forEach((g, gi) => {
      let n = g.count, k = 1;
      while (n > 0) {
        const take = Math.min(k, n);
        items.push({ gi, mult: take, w: g.len * take });
        n -= take; k *= 2;
      }
    });
    const parent = new Int32Array(cap + 1).fill(-1); // welches Paket hat diese Summe erreicht
    const reach = new Uint8Array(cap + 1);
    reach[0] = 1;
    let bestSum = 0;
    for (let i = 0; i < items.length && bestSum < cap; i++) {
      const w = items[i].w;
      if (w > cap) continue;
      for (let c = cap; c >= w; c--) {
        if (!reach[c] && reach[c - w]) {
          reach[c] = 1; parent[c] = i;
          if (c > bestSum) bestSum = c;
        }
      }
    }
    const counts = groups.map(() => 0);
    let c = bestSum;
    while (c > 0) {
      const it = items[parent[c]];
      counts[it.gi] += it.mult;
      c -= it.w;
    }
    return counts;
  }

  /**
   * @param {object} input { stocks: [{name,length,qty|null}], parts: [{name,length,qty}] }
   * @param {object} opts  { kerf=3, trim=0 }  trim = Abschnitt an JEDEM Stangenende
   */
  function solve(input, opts = {}) {
    const t0 = Date.now();
    const kerf = Math.max(0, +opts.kerf || 0);
    const trim = Math.max(0, +opts.trim || 0);

    const values = [kerf, trim, ...input.stocks.map((s) => s.length), ...input.parts.map((p) => p.length)];
    const scale = values.every(isInt) ? 1 : 10;
    const S = (v) => Math.round(v * scale);

    const stocks = input.stocks.map((s, i) => ({ ...s, index: i, usable: S(s.length) - 2 * S(trim) }));
    const maxUsable = Math.max(0, ...stocks.map((s) => s.usable));

    // Teile gruppieren (gleiche Teilnummer = gleiche Länge)
    const groups = input.parts.map((p, pi) => ({ pid: pi, name: p.name, length: p.length, len: S(p.length), count: p.qty }));
    const tooBig = [];
    groups.forEach((g) => {
      if (g.len > maxUsable) {
        for (let i = 0; i < g.count; i++) tooBig.push({ pid: g.pid, name: g.name, length: g.length });
        g.count = 0;
      }
    });

    const avail = stocks.map((s) => (s.qty == null ? Infinity : s.qty));
    const bars = [];
    const k = S(kerf);

    while (groups.some((g) => g.count > 0)) {
      let best = null;
      for (let si = 0; si < stocks.length; si++) {
        if (avail[si] <= 0) continue;
        const st = stocks[si];
        if (st.usable <= 0) continue;
        const cap = st.usable + k;
        const gs = groups.map((g) => ({ len: g.len + k, count: g.len <= st.usable ? g.count : 0 }));
        const counts = bestSubset(gs, cap);
        const n = counts.reduce((a, b) => a + b, 0);
        if (!n) continue;
        const used = groups.reduce((a, g, i) => a + g.len * counts[i], 0);
        const remainingTotal = groups.reduce((a, g) => a + g.count, 0);
        const all = n === remainingTotal;
        const key = [all ? 0 : 1, all ? st.usable : -(used / (st.usable + 2 * S(trim))), -used];
        if (!best || lexLess(key, best.key)) best = { key, si, counts };
      }
      if (!best) break;
      avail[best.si]--;
      const st = stocks[best.si];
      // Stücke auf der Stange anordnen (längste zuerst)
      const pieces = [];
      groups.forEach((g, i) => {
        for (let c = 0; c < best.counts[i]; c++) pieces.push({ pid: g.pid, name: g.name, length: g.length, len: g.len });
        g.count -= best.counts[i];
      });
      pieces.sort((a, b) => b.len - a.len);
      let pos = S(trim);
      const end = S(st.length) - S(trim);
      const placed = [];
      const cuts = [];
      pieces.forEach((p) => {
        placed.push({ pid: p.pid, name: p.name, length: p.length, start: pos / scale });
        pos += p.len;
        if (pos < end) {
          const t = Math.min(k, end - pos);
          cuts.push({ at: pos / scale, t: t / scale });
          pos += t;
        }
      });
      const partsLen = pieces.reduce((a, p) => a + p.length, 0);
      bars.push({
        stock: input.stocks[best.si],
        pieces: placed,
        cuts,
        offcut: Math.max(0, (S(st.length) - pos) / scale), // inkl. abgezogenem Ende
        offcutStart: pos / scale,
        partsLength: partsLen,
        utilization: partsLen / st.length,
      });
    }

    const unplaced = [];
    groups.forEach((g) => { for (let i = 0; i < g.count; i++) unplaced.push({ pid: g.pid, name: g.name, length: g.length }); });

    const stockLength = bars.reduce((a, b) => a + b.stock.length, 0);
    const partsLength = bars.reduce((a, b) => a + b.partsLength, 0);
    return {
      bars,
      unplaced,
      tooBig,
      stats: {
        barCount: bars.length,
        stockLength, partsLength,
        wasteLength: stockLength - partsLength,
        utilization: stockLength ? partsLength / stockLength : 0,
        cutCount: bars.reduce((a, b) => a + b.cuts.length, 0),
        timeMs: Date.now() - t0,
      },
      settings: { kerf, trim },
    };
  }

  function lexLess(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return true;
      if (a[i] > b[i]) return false;
    }
    return false;
  }

  return { solve, _bestSubset: bestSubset };
});
