'use strict';
// The JS twin of addon/functions/fn_dockFlow.sqf (plus the "vis" rule and the card defaults of
// fn_dockRefresh), shared by tools/gen_dock.cjs (first paint, Compact width), tools/dock_preview.cjs
// (drawing) and tools/dock_geometry.cjs (overlap and no-scroll checks). Keep it in step with the
// SQF: same rows, same gaps, same folding.
//
//   visOk(node, flags)                         -> shown by the "vis" table
//   defaultOpen(pageIdx, st)                   -> the card fn_dockRefresh opens for a state ("" = none)
//   flow(page, gh, flags, textOf, open, G, W)  -> [{ node, x, y, w, h }] for one page
//   flowAll(page, W, G)                        -> every row shown, every card open (first paint)
//   layout(page, gh, isShown, stateShown, G, W) -> the placement under flow and flowAll
//   overlaps(items, eps)                       -> pairs of placed boxes that overlap
//   need(label, font, pad)                     -> label width estimate (grid units)
//   dynText(spec, strings, lang, langs)        -> a run-time label of fn_dockRefresh in one language

/** Visible when every flag of the node holds ("!f" = f does not). */
const visOk = (node, flags) => !node.vis || node.vis.every((f) => (f[0] === '!' ? !flags[f.slice(1)] : !!flags[f]));

/** fn_dockRefresh: which card a page opens by default. Session: Host while not in a session;
 *  Work: Merge conflicts while a merge is blocked, else Versions; the other pages have no default. */
function defaultOpen(pageIdx, st) {
  if (pageIdx === 0) return st.inS ? '' : 'host';
  if (pageIdx === 2) return st.pend ? 'merge' : (st.inS ? 'versions' : '');
  return '';
}

/** Estimated width of a label (Eden's Roboto Condensed: 0.52 x font per character, ALL CAPS 0.62). */
const CHAR = 0.52, CAPS = 0.62;
function need(label, font, pad) {
  let w = 0;
  const caps = label === label.toUpperCase();
  for (const ch of label) w += font * (/[A-Z]/.test(ch) && caps ? CAPS : CHAR);
  return w + (pad || 0);
}

/** One run-time label in one language: "key" or "key:arg" (arg is a key of the same language or a literal). */
function dynText(spec, strings, lang, langs) {
  const i = spec.indexOf(':');
  const k = i < 0 ? spec : spec.slice(0, i);
  const arg = i < 0 ? undefined : spec.slice(i + 1);
  let t = strings[lang][k];
  if (typeof t !== 'string') return null;
  if (arg !== undefined) {
    let v = strings[lang][arg];
    if (typeof v !== 'string') v = arg;
    // lang.auto wraps the longest language name: "Auto (Français)".
    if (arg === 'lang.auto') v = v.replace('%1', (langs || []).map((l) => strings['lang.' + l] || l).sort((x, y) => y.length - x.length)[0] || '');
    t = t.replace('%1', v);
  }
  return t;
}

/**
 * Lays one page out. shown(row) decides what is visible; text rows with an empty text and card
 * states with an empty text take no room; the rows of a card ("in") show only while it is open
 * (and its title shows); fill rows share the height left.
 */
function layout(page, gh, isShown, stateShown, G, W) {
  const rows = page.rows;
  const gap = G.GAP, pre = G.LBL_PRE, gut = G.G_SIDE, rw = W - 2 * gut;
  const shown = rows.map((r) => isShown(r));
  // a section label shows only when a row of its section (up to the next label or card) shows
  rows.forEach((r, i) => {
    if (r.kind !== 'label') return;
    let any = false;
    for (let j = i + 1; j < rows.length && rows[j].kind !== 'label' && rows[j].kind !== 'card'; j++) any = any || shown[j];
    shown[i] = any;
  });
  // a card hidden by its own rule hides its section
  let cardOn = true;
  rows.forEach((r, i) => {
    if (r.kind === 'card') cardOn = shown[i];
    else if (r.kind === 'label') cardOn = true;
    else if (r.in && !cardOn) shown[i] = false;
  });
  const hOf = (r) => (r.kind === 'card' ? G.CT + (stateShown(r) ? G.CS : 0) : r.h);
  let used = 1, fills = 0, n = 0;
  rows.forEach((r, i) => {
    if (!shown[i]) return;
    if (r.kind === 'label' && n > 0) used += pre;
    if (r.kind === 'card' && n > 0) used += G.CARD_PRE;
    n++;
    if (r.kind === 'fill') { fills++; used += gap; } else used += hOf(r) + (r.kind === 'label' || r.kind === 'card' ? 0.5 : gap);
  });
  const fillH = fills ? (gh - used) / fills : 0;
  const out = [];
  let y = 1, placed = 0;
  rows.forEach((r, i) => {
    if (!shown[i]) return;
    if (r.kind === 'label' && placed > 0) y += pre;
    if (r.kind === 'card' && placed > 0) y += G.CARD_PRE;
    placed++;
    const ind = r.in ? G.IND : 0;
    const x0 = gut + ind, w0 = rw - ind;
    if (r.kind === 'card') {
      out.push({ node: r.nodes[0], x: gut, y, w: rw, h: G.CT, row: r });
      if (stateShown(r)) out.push({ node: r.nodes[1], x: gut + G.IND, y: y + G.CT, w: rw - G.IND, h: G.CS, row: r });
      y += hOf(r) + 0.5;
      return;
    }
    const h = r.kind === 'fill' ? Math.max(r.h, fillH) : r.h;
    const vis = r.nodes.map((k) => k._on !== false);
    if (r.kind === 'pair' || r.kind === 'tri' || r.kind === 'cmd' || r.kind === 'sw') {
      const on = r.nodes.filter((k, j) => vis[j]);
      if (r.kind === 'sw' && on.length === 2) {
        out.push({ node: r.nodes[0], x: x0, y, w: h, h, row: r });
        out.push({ node: r.nodes[1], x: x0 + h + gap, y, w: w0 - h - gap, h, row: r });
      } else if (r.kind === 'cmd' && on.length === 2) {
        out.push({ node: r.nodes[0], x: x0, y, w: w0 - G.RUN_W - gap, h, row: r });
        out.push({ node: r.nodes[1], x: x0 + w0 - G.RUN_W, y, w: G.RUN_W, h, row: r });
      } else {
        const c = (w0 - (on.length - 1) * gap) / on.length;
        on.forEach((k, j) => out.push({ node: k, x: x0 + j * (c + gap), y, w: c, h, row: r }));
      }
    } else out.push({ node: r.nodes[0], x: x0, y, w: w0, h, row: r });
    y += h + (r.kind === 'label' ? 0.5 : gap);
  });
  out.natural = y;
  out.fillMinNatural = used + rows.reduce((s, r, i) => s + (shown[i] && r.kind === 'fill' ? r.h : 0), 0);
  return out;
}

/** fn_dockFlow for a state: flags (vis), textOf(node) (empty text rows fold), open (card keys). */
function flow(page, gh, flags, textOf, open, G, W) {
  for (const r of page.rows) for (const k of r.nodes) k._on = visOk(k, flags) && !(r.kind === 'text' && textOf(k) === '');
  const isShown = (r) => {
    if (r.kind === 'label') return false;
    if (r.kind === 'card') return r.nodes[0]._on;
    if (r.in && !(open || []).includes(r.in)) return false;
    return r.nodes.some((k) => k._on);
  };
  const stateShown = (r) => visOk(r.nodes[1], flags) && textOf(r.nodes[1]) !== '';
  const out = layout(page, gh, isShown, stateShown, G, W);
  for (const r of page.rows) for (const k of r.nodes) delete k._on;
  return out;
}

/** Every row shown, every card open, every text filled: the first paint and the label measure. */
function flowAll(page, W, G) {
  return layout(page, 0, (r) => r.kind !== 'label' || true, () => true, G, W);
}

/** Pairs of boxes that overlap (more than eps units both ways). */
function overlaps(items, eps) {
  const e = eps === undefined ? 0.01 : eps;
  const out = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > e && oy > e) out.push([a, b]);
    }
  }
  return out;
}

module.exports = { visOk, defaultOpen, flow, flowAll, layout, overlaps, need, dynText };
