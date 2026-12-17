'use strict';
// The app's French reads as French: no "Signaler un probleme", "deja connectee", "Rapport pret".
// Scope: the native app's keys (app.*, what EEM.exe shows). The 0.6 launcher's launcher.* keys went with it. The addon's keys (eden.*, dock.*, msg.*, ...) are checked elsewhere.
// Only words whose unaccented spelling is NEVER correct French are listed: "copie", "ferme", "modifie" and the
// like are valid verb forms and would give false alarms. Code, URLs and placeholders are ignored.
// Module boundary: without an import statement tsc treats this file as a global script and its
// `const fs` collides with the other script-scope files (tests/run.ts does the same).
import type { Stats } from 'fs';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const UNACCENTED = new RegExp('(^|[^\\p{L}])(' + [
  'problemes?', 'deja', 'creer', 'cree[es]?', 'creees', 'dernieres?', 'prete?s?', 'memes?',
  'fenetres?', 'parametres?', 'reseaux?', 'demarr\\p{L}*', 'arret(?:e|er|ez|es|ee|ees)?', 'telecharg\\p{L}*',
  'reessa[yi]\\p{L}*', 'echecs?', 'echou\\p{L}*', 'securite', 'acces', 'systemes?', 'etats?', 'ecrans?', 'etapes?',
  'ete', 'etre', 'apres', 'tres', 'detect\\p{L}*', 'envoye[es]?', 'envoyees', 'connectees?', 'deconnect\\p{L}*', 'verifi\\p{L}*',
  'selectionn\\p{L}*', 'regles?', 'reglages?', 'donnees', 'cles?', 'evenements?', 'precedente?s?', 'integree?s?',
  'requetes?', 'reponses?', 'repond\\p{L}*', 'a propos', 'a jour', 'a nouveau', 'a masquer', 'a temps'
].join('|') + ')(?=$|[^\\p{L}])', 'iu');

/** The first unaccented word of a French string, or '' (code spans, URLs, placeholders and markup ignored). */
function firstUnaccented(v: string): string {
  const text = v.replace(/`[^`]*`|https?:\/\/\S+|wss?:\/\/\S*|%\d|<[^>]+>|\{[^}]*\}/g, ' ');
  const m = UNACCENTED.exec(text);
  return m ? m[2] : '';
}

async function test(): Promise<string> {
  // The detector fires on the reported strings and stays quiet on their fixed forms.
  for (const bad of ['Signaler un probleme', 'Ouvre la console, deja connectee', 'Rapport pret : %1', 'impossibles a masquer', 'Impossible de creer le rapport']) {
    assert.ok(firstUnaccented(bad), 'the check must fire on: ' + bad);
  }
  for (const good of ['Signaler un problème', 'Ouvre la console, déjà connectée', 'Rapport prêt : %1', 'impossibles à masquer', 'Chemin copié', 'La copie est prête', 'Ferme la fenêtre', 'il a été modifié', '`node tools/creer.cjs`', 'Saira Stencil One']) {
    assert.strictEqual(firstUnaccented(good), '', 'the check must stay quiet on: ' + good);
  }
  const s = require('../tools/lib/langs.cjs').readTables() as { fr: Record<string, unknown> };
  const bad: string[] = [];
  let n = 0;
  for (const [k, v] of Object.entries(s.fr)) {
    if (!k.startsWith('app.') || typeof v !== 'string') continue;
    n += 1;
    const w = firstUnaccented(v);
    if (w) bad.push(k + ' ("' + w + '")');
  }
  // Zero keys would pass the check below with flying colours and prove nothing.
  assert.ok(n > 100, 'only ' + n + ' French app.* strings found: did the prefix change?');
  assert.deepStrictEqual(bad, [], 'French app strings without their accents: ' + bad.join(', '));
  return 'app i18n fr: ' + n + ' French app strings, none missing its accents; the check fires on the reported cases';
}

module.exports = { test };
