'use strict';
// The JS twin of addon/functions/fn_dockFlow.sqf (plus the "vis" rule of fn_dockRefresh and its
// section defaults), shared by tools/dock_preview.cjs (drawing) and tools/dock_geometry.cjs
// (the overlap check). Keep it in step with the SQF: same rows, same gaps, same folding.
//
//   visOk(node, flags)                       -> shown by the "vis" table
//   openSections(state)                      -> the sections fn_dockRefresh opens for a state
//   flow(page, gh, flags, textOf, open, G)   -> [{ node, x, y, w, h }] for one page of height gh

/** Visible when every flag of the node holds ("!f" = f does not). */
const visOk = (node, flags) => !node.vis || node.vis.every((f) => (f[0] === '!' ? !flags[f.slice(1)] : !!flags[f]));

/** fn_dockRefresh: not connected -> session; hosting -> hosting + share; member -> session + sync. */
function openSections(st) {
  const o = st.host ? ['hosting', 'share'] : st.inS ? ['session', 'sync'] : ['session'];
  if (st.inS && st.mch) o.push('mission');
  return o;
}

function flow(page, gh, flags, textOf, open, G) {
  const rows = page.rows;
  const gap = G.GAP, pre = G.LBL_PRE || 0, gut = G.G_SIDE, rw = G.CW, half = (rw - gap) / 2;
  const shown = rows.map((r) => r.kind !== 'label' && r.nodes.some((n) => visOk(n, flags) && !(r.kind === 'text' && textOf(n) === '')));
  rows.forEach((r, i) => {
    if (r.kind !== 'label') return;
    let any = false;
    for (let j = i + 1; j < rows.length && rows[j].kind !== 'label'; j++) any = any || shown[j];
    shown[i] = any;
  });
  // closed sections fold their rows; the header stays
  let fold = false;
  rows.forEach((r, i) => {
    if (r.kind === 'label') fold = !!r.sec && !(open || []).includes(r.sec);
    else if (fold) shown[i] = false;
  });
  let used = 1, fills = 0, n = 0;
  rows.forEach((r, i) => {
    if (!shown[i]) return;
    if (r.kind === 'label' && n > 0) used += pre;
    n++;
    if (r.kind === 'fill') { fills++; used += gap; } else used += r.h + (r.kind === 'label' ? 0.5 : gap);
  });
  const fillH = fills ? (gh - used) / fills : 0;
  const out = [];
  let y = 1, placed = 0;
  rows.forEach((r, i) => {
    if (!shown[i]) return;
    if (r.kind === 'label' && placed > 0) y += pre;
    placed++;
    const h = r.kind === 'fill' ? Math.max(r.h, fillH) : r.h;
    if (r.kind === 'pair' || r.kind === 'cmd') {
      const [a, b] = r.nodes;
      const va = visOk(a, flags), vb = visOk(b, flags);
      if (va && vb) {
        if (r.kind === 'pair') { out.push({ node: a, x: gut, y, w: half, h }); out.push({ node: b, x: gut + half + gap, y, w: half, h }); }
        else { out.push({ node: a, x: gut, y, w: rw - 12 - gap, h }); out.push({ node: b, x: gut + rw - 12, y, w: 12, h }); }
      } else out.push({ node: va ? a : b, x: gut, y, w: rw, h });
    } else out.push({ node: r.nodes[0], x: gut, y, w: rw, h });
    y += h + (r.kind === 'label' ? 0.5 : gap);
  });
  return out;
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

module.exports = { visOk, openSections, flow, overlaps };
