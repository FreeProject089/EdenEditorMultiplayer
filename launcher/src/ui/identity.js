/* "You": the name and the pencil colour this person draws with. Persisted by the
 * launcher (POST /api/identity) and sent along with every join as the default
 * identity, so the same person is the same colour in the Eden panel, the server
 * console and here. Colours are '#rrggbb' or '#rrggbbaa' everywhere.
 *
 * The picker is the shared component (components/colorpicker.js); this file only
 * owns the form around it. */
import { t } from './i18n.js';
import { createColorPicker, parseHex, toHex } from './components/colorpicker.js';
import { $, api, post, busy, setStatus, errText, peerColors } from './kit.js';

const me = { name: '', color: '', saved: { name: '', color: '' }, picker: null };

/** The picker hands back '#RRGGBBAA'; the stored form is '#rrggbb' unless the
 *  colour is really translucent. */
function normalise(hex) {
  const c = parseHex(hex);
  return c ? toHex(c, c.a < 1).toLowerCase() : '';
}

/** The eight default pencil colours, read from the theme rather than repeated. */
function presets() {
  const cs = getComputedStyle(document.documentElement);
  const out = [];
  for (let i = 0; i < 8; i++) {
    const v = cs.getPropertyValue('--peer-' + i).trim();
    if (parseHex(v)) out.push(v);
  }
  return out;
}

function paintPreview() {
  const name = $('#idName').value.trim();
  const c = me.color;
  $('#idDot').style.setProperty('--au', c || 'var(--pp-3)');
  $('#idPrevName').textContent = name || t('launcher.you.noName');
  $('#idHex').textContent = c || '—';
  const dirty = normalise(c) !== me.saved.color || name !== me.saved.name;
  $('#idSave').disabled = !name || !c || !dirty;
  $('#idSave').title = !name ? t('launcher.you.needName') : (dirty ? '' : t('launcher.you.upToDate'));
}

async function save() {
  const name = $('#idName').value.trim();
  const st = $('#idStatus');
  if (!name) { setStatus(st, 'err', t('launcher.you.needName')); $('#idName').focus(); return; }
  await busy($('#idSave'), async () => {
    setStatus(st, 'busy', t('launcher.working'));
    try {
      const r = await post('/api/identity', { name, color: me.color });
      me.saved = { name: r.name, color: r.color };
      me.color = r.color;
      peerColors.set(r.name, r.color);
      setStatus(st, 'ok', t('launcher.you.saved', r.name));
    } catch (e) {
      setStatus(st, 'err', t('launcher.you.failed', errText(e)));
    }
  });
  paintPreview();
}

/** Who I am now, for the other views. */
export function identity() {
  return { name: me.saved.name, color: me.saved.color };
}

export async function initIdentity() {
  let cur = { name: '', color: '', suggested: '' };
  let auto = false;
  try { cur = await api('/api/identity'); } catch (e) { setStatus($('#idStatus'), 'err', t('launcher.you.failed', errText(e))); }
  // First run: nobody should have to fill a form before they can play. A name
  // (the PC user's, when the launcher knows it) and a colour from the palette are
  // picked and saved now; the Profile tab changes them whenever the person wants.
  if (!cur.name) {
    const pre = presets();
    const name = cur.suggested || (t('launcher.you.defaultName') + ' ' + (100 + Math.floor(Math.random() * 900)));
    const color = pre.length ? pre[Math.floor(Math.random() * pre.length)] : '#e8c547';
    try {
      const r = await post('/api/identity', { name, color: normalise(color) || color });
      cur = Object.assign({}, cur, { name: r.name, color: r.color });
      auto = true;
    } catch (_) { /* the form is still there to fill by hand */ }
  }
  me.saved = { name: cur.name || '', color: cur.color || '' };
  const firstColor = presets()[0] || '#e8c547';
  me.color = cur.color || firstColor;
  me.name = cur.name || '';
  $('#idName').value = cur.name || '';
  if (!cur.name && cur.suggested) $('#idName').placeholder = cur.suggested;
  if (auto) setStatus($('#idStatus'), 'ok', t('launcher.you.auto', cur.name));
  if (cur.name && cur.color) peerColors.set(cur.name, cur.color);

  me.picker = createColorPicker($('#idPicker'), {
    value: me.color,
    presets: presets(),
    labels: {
      hex: t('launcher.you.hex'), opacity: t('launcher.you.opacity'), invalid: t('launcher.you.invalid'),
      hue: t('launcher.you.hue'), alpha: t('launcher.you.opacity'), preset: t('launcher.you.preset')
    },
    onChange(v) { me.color = normalise(v); paintPreview(); },
    onCommit(v) { me.color = normalise(v); paintPreview(); }
  });
  me.color = normalise(me.picker.get());
  $('#idName').addEventListener('input', paintPreview);
  $('#idName').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('#idSave').disabled) save(); });
  $('#idSave').addEventListener('click', save);
  paintPreview();
}
