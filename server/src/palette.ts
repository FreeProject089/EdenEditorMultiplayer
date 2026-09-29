// GENERATED FILE - do not edit.
// Source: theme/tokens.json (picker.hues / picker.tones / picker.saturation)
// Regenerate: node tools/gen_theme.cjs
//
// The colours a client is allowed to claim for its marker. Closed on purpose:
// a marker is drawn over somebody else's terrain, so an unvalidated value
// would let one client paint the map, and would let it send a 4KB array where
// a colour belongs. tools/theme.test.mjs fails if this drifts from the tokens.
'use strict';

const PEER_PALETTE = ["#290f0b","#521f17","#7a2e22","#a33d2e","#cc4d39","#29250b","#524b17","#7a7022","#a3952e","#ccbb39","#16290b","#2c5217","#437a22","#59a32e","#6fcc39","#0b2917","#17522d","#227a44","#2ea35b","#39cc71","#0b2529","#174a52","#226f7a","#2e94a3","#39b8cc","#0b0f29","#171e52","#222d7a","#2e3ba3","#394acc","#1e0b29","#3c1752","#5a227a","#782ea3","#9639cc","#290b1e","#52173b","#7a2259","#a32e76","#cc3994"];

/** "#a3bf35" -> [0.639, 0.749, 0.208] (alpha is added by the caller). */
function hexToRgb(h: string): number[] | null {
  const s = String(h).replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return [0, 2, 4].map((i) => Number((parseInt(s.slice(i, i + 2), 16) / 255).toFixed(3)));
}

/** The 40 allowed colours, as [r,g,b] triples. */
function peerPalette(): number[][] {
  return PEER_PALETTE.map((h) => hexToRgb(h)).filter((c): c is number[] => c !== null);
}

module.exports = { PEER_PALETTE, peerPalette, hexToRgb };
