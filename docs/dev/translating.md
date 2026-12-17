# Translating EEM

Simple version: [Translate EEM](../user/translating.md).

!!! abstract "In short"
    EEM ships English and French. A new language is one JSON file, plus one line in `i18n/languages.json` if it is
    not declared. Generators carry it to the Eden panel, the native app and the server console. No code to read.

<a id="add-a-language-in-five-steps"></a>

## How do I add a language?

Declare it, create its file, translate, check, then generate. German (`de`) is the example.

1. Find your language in `i18n/languages.json`. If it is missing, add one line (see [the fields](#which-files-hold-the-translations)).
2. Run `node tools/i18n_new.cjs de`. It writes `i18n/<code>.json` (here de.json) with every key, in English order.
3. Translate: replace `["Connect"]` (brackets mean not translated yet) with `"Verbinden"`. Keep `%1` and `{name}`.
4. Keep labels of the Eden panel (keys `eden.*` and `dock.*`) about as short as the English: the panel has a fixed width.
5. Run `node tools/i18n_check.cjs de`. It prints the percentage translated, the keys left, and every error.
6. Run `node tools/gen_i18n.cjs`, `node tools/gen_dock.cjs`, `node tools/gen_console.cjs`, then `node tools/i18n.test.mjs`.
7. Open the pull request with your file and the generated files.

Most languages Arma 3 reads are already declared: German, Italian, Spanish, Portuguese, Czech, Polish, Russian,
Turkish, Japanese, Korean, Simplified Chinese, Hungarian, Ukrainian, and a few the game itself cannot run in.

`i18n_check` errors: a placeholder that differs from English, a key English lacks, a panel label too long for its
control (named by its key). `node tools/i18n_check.cjs de --all` lists every key left.

<a id="the-translators-sheet"></a>

## Is there a sheet for translators who do not use Git?

Yes. Double-click `tools\i18n_sheet.bat`, or run `node tools/i18n_sheet.cjs`.

- It writes `build/i18n/EEM-translations.xlsx` and the same rows as `.csv`, rebuilt from the i18n data each time.
- One row per text: its key, where it is shown, English, French, every language that has a file, an empty column to fill, and what to keep (placeholders, short panel labels).
- Send the file to the translator. It opens in Excel, LibreOffice and Google Sheets, and has a "Read me" sheet with the rules.
- The site publishes the latest one at every build: [EEM-translations.xlsx](https://edeneditor-multiplayer.netlify.app/docs/downloads/EEM-translations.xlsx).
- Putting the returned column into `i18n/<code>.json` is done by hand; then run `node tools/i18n_check.cjs <code>`.

## What do I do when the English text changes?

Run `node tools/i18n_new.cjs de` again. Your translations stay, new keys arrive in brackets, removed keys go.

A key whose English text changed keeps its old translation. See what moved with `git log -p i18n/strings.json`.

<a id="the-files"></a>

## Which files hold the translations?

Three kinds of file under `i18n/`. English is the reference.

| File | What it holds |
|---|---|
| `i18n/languages.json` | the languages EEM knows, one line each: code, own name, English name, Arma stringtable column, plural rule, script |
| `i18n/strings.json` | English (the reference) and French |
| `i18n/<code>.json` | one more language, one file: `"key": "text"` |

- A key a translation lacks shows the English text, the same way on every surface.
- A translation keeps the placeholders of the English text (`%1` to `%9`, `{name}`), in any order.
- The generators refuse a file that drops or adds a placeholder.
- `node tools/gen_i18n.cjs --check` writes nothing and fails when a committed output is stale: the quickest way to find a forgotten generator.

??? info "The fields of a `languages.json` line (as `tools/lib/langs.cjs` checks them)"
    | Field | Rule |
    |---|---|
    | `code` | 2 or 3 lowercase letters. It ends up as an SQF class name and a Rust constant, hence the strictness |
    | `native` | the name in the language itself, shown in every picker; never translated |
    | `english` | the English name, for tools and docs |
    | `arma` | one of the 24 stringtable columns of Arma 3 (`ARMA_TAGS`); anything else is refused, and two codes may not share one |
    | `game` | true when the game itself can run in that language, so `language` can return it |
    | `plural` | `one` (singular for 1), `fr` (singular for 0 and 1) or `none` |
    | `script` | ISO 15924. Anything but Latn, Cyrl or Grek needs a system font in the native app |
    | `required` | true for English and French: a gap there is an error, not English |

<a id="how-a-text-reaches-the-screen"></a>

## How does a text reach the screen?

Through generated files: one source, five outputs. The key's prefix decides where it goes.

```mermaid
flowchart LR
  L[i18n/languages.json] --> X[tools/lib/langs.cjs<br/>load, check, fill gaps]
  S[i18n/strings.json<br/>en, fr] --> X
  F[i18n/&lt;code&gt;.json] --> X
  X --> G[tools/gen_i18n.cjs]
  X --> D[tools/gen_dock.cjs]
  G --> T[fn_tr.sqf + fn_langList.sqf<br/>panel, chat, main-menu screen]
  G --> R[app-native/src/gen/i18n.rs<br/>native app]
  G --> C[console/i18n.js<br/>server console]
  D --> B[addon/stringtable.xml<br/>Eden menus, first paint]
```

| Keys | Generated into | Read by |
|---|---|---|
| everything except `app.*`, `console.*` (a `panel.*` key only when SQF or `config.cpp` uses it) | `addon/functions/fn_tr.sqf` | `EEM_fnc_tr` and `EEM_fnc_trPlural` in the game |
| the language list: code, own name, game language, plural rule, percent | `addon/functions/fn_langList.sqf` | every language picker in the game, `EEM_fnc_langResolve` |
| `app.*` | `app-native/src/gen/i18n.rs` | the native app, compiled in |
| `console.*` | `console/i18n.js`, inlined into the page by `tools/gen_console.cjs` | the server console |
| `eden.*` | `addon/stringtable.xml` (written by `gen_dock`, not `gen_i18n`) | the engine: Eden's menu entries, tooltips, the first paint of the panel |

<a id="fallback"></a>

### What shows when a key is missing?

The English text, never the raw key name. English fills a gap twice:

1. At generation, `langs.cjs` fills every key a `<code>.json` lacks (or holds in brackets) with the English text. Every output has every key in every shipped language.
2. At run time, `EEM_fnc_tr` looks up `<lang>.<key>`, then `en.<key>`, then returns the key itself. That last step only happens for a key in no table at all, which `tools/i18n.test.mjs` fails on.

Placeholders are compared as sets: `%1`..`%9` and `{name}`, in any order, none added, none dropped. A mismatch stops
every generator, not just the check.

<a id="which-language-the-game-uses"></a>

### Which language does the game use?

`EEM_fnc_langResolve` picks the first that applies, at each world start and each language change:

1. the `lang` of the launch intent, when the app started the game with its **Language in Eden** setting. Applied once and stored as the preference, so a later in-game change is not undone at the next start;
2. the profile preference set by the language button, the EEM menu or `lang <code>` in the command line;
3. the game language, matched through the `arma` column;
4. English.

The RPT logs the result and its source: `[EEM] lang: EEM_lang=de (from preference; preference=de game=English intent=)`.

<a id="partial-languages"></a>

## What happens to a partly translated language?

Under 80% translated, it does not ship: the build leaves it out and `gen_i18n` says so. A panel where one label in
three is English is worse than the English panel.

From 80% it ships, and every picker gets its percentage (`complete` in the generated lists) to show it as partial,
for example `Deutsch (85%)`.

To try a draft below 80% on your own machine, run `EEM_I18N_DRAFT=1 node tools/gen_i18n.cjs`, then the same for
`gen_dock`. Do not commit what that produces.

<a id="trying-it-in-arma-and-in-the-app"></a>

## How do I try a translation in Arma and in the app?

Build with `python tools/pack_pbo.py`, then pick your language in the language menu of the EEM panel. The RPT then
shows `[EEM] lang: EEM_lang=de`. By default EEM follows the game language.

| Where | What to expect |
|---|---|
| EEM pickers in Arma (EEM menu, language button in Settings and on the main-menu screen, first-start screen) | all built from `fn_langList`, so a new language appears in each; a partial one shows its percentage |
| Eden's own menus and the EEM tooltips in them | follow the game language only: they come from `addon/stringtable.xml`, which the engine reads once |
| The dock | sized from English and French only. A longer label does not widen it: `i18n_check` reports it and `gen_i18n` refuses it |
| Native app | lists every shipped language in its own language setting and in **Language in Eden**. Compiled in: a new language shows after the app is rebuilt |
| Server console | its language switch reads its generated list, inlined: a new language shows after the page is regenerated |

## How do I test the layout without a translator?

Make a pseudo-locale:

```bash
node tools/i18n_new.cjs qps --pseudo --out tests/fixtures/i18n/qps.json
```

It writes every string accented, in brackets and about 40% longer, placeholders kept. `tools/i18n.test.mjs` runs
every generator with it on a copy of the tree, never in `i18n/`.

<a id="scripts-and-fonts"></a>

## Which scripts and fonts are covered?

No font ships with a language. Each surface uses the fonts it already has.

| Surface | Covered | Not covered |
|---|---|---|
| Arma (every UI font of the game falls back to Noto Sans CJK, then Roboto Condensed) | Latin, Cyrillic, Chinese, Japanese, Korean | right-to-left scripts, Thai, Indic scripts |
| Native app (Segoe UI on Windows, egui's own fonts elsewhere) | Latin, Cyrillic, Greek; Japanese, Korean and Simplified Chinese when the system has a face for them | any script with no system face: its characters show as boxes |
| Server console (browser fonts) | everything the system has | nothing in practice |

For a Japanese, Korean or Simplified Chinese app language, the app looks for a system face once, on a thread, and adds
it as the last fallback: Yu Gothic, Meiryo, MS Gothic (Japanese); Malgun Gothic (Korean); Microsoft YaHei, SimSun
(Chinese); Noto Sans CJK for all three.

One Noto Sans CJK face weighs about 16 MB per weight, too much to make every player download for a language they do
not use.

<a id="glossary"></a>

## Glossary: which word for which concept?

One term per concept, the same on every surface. A label that names one of these concepts uses this term.

| Concept | EN | FR | Note |
|---|---|---|---|
| A user's own working line of the mission | copy | copie | "branch" only in the command line and server errors |
| The line everyone edits | the shared mission | la mission commune | "main" only in the command line |
| A saved point on the server you can go back to | version | version | never "snapshot" or "rev" |
| A version kept for everyone, with a name | shared version | version partagée |  |
| A local copy EEM keeps before it replaces the mission | safety copy | copie de sécurité |  |
| The Eden mission saved on this PC | save on this PC | enregistrer ici | FR verb: enregistrer, never sauver |
| People editing together on one server | session | session |  |
| The program the sessions run on | server | serveur |  |
| Start a session from this PC | host a session | héberger une session |  |
| The line a host sends to friends | invite | invitation |  |
| Eden's map | terrain | terrain | never "map" / "carte" for the Eden terrain |
| Rebuild the mission from the server | repair from the server | réparer depuis le serveur | never "resync" |
| Compare this PC with the server | check sync | vérifier la synchro |  |
| Init fields and scripts travelling between PCs | code sync | synchro du code |  |
| Files of the mission folder | mission files | fichiers de mission |  |
| A mod's description for EEM | compatibility sheet | fiche de compatibilité |  |
| The zip of logs to send | problem report | rapport de problème | entry: "Create a problem report…" / « Créer un rapport de problème… » |
| One line of versions for a quick question | diagnostic info | infos de diagnostic |  |
| Crash files written by Windows | crash dumps | fichiers de vidage |  |
| Changes the others do not get | not shared | non partagé |  |
| Join the server | connect | se connecter | button: verb; "Connexion" only as a section name |

## How is a label written?

Verb first, sentence case, no internal words.

- An action label starts with its verb and says what happens.
- "…" (one character, not three dots) ends a label that opens a dialog or a view.
- Sentence case.
- An error says what happened and what to do next. A confirmation names the consequence.
- No internal words (RPT, resync, digest, op) on a label.
- French is written as French: a no-break space before : ; ? ! and inside « », and no English word where a usual French word exists.

<a id="what-is-not-translated"></a>

## What is never translated?

Logs, server answers, the website and docs beyond English and French, and some plural forms.

| Text | Language |
|---|---|
| Server log lines and the server's answers to the command line | English |
| The activity text the server writes (`text` of an activity row: "Al moved 2 objects") | English. The `verb` and `count` fields next to it can be translated by a client; none does yet |
| RPT lines (`diag_log`) and autotest lines | English on purpose, so logs can be searched and pasted into a bug report anyone can read |
| The website and the documentation | English and French only, written by hand |
| The installers | their own texts, English and French |

Plurals:

- In the game, `EEM_fnc_trPlural` knows three rules (one, fr, none). Russian, Ukrainian, Polish and Czech counts use the English rule until it learns theirs.
- The console uses the full rules of `Intl.PluralRules` (a category English lacks reads `.other`).
- The native app picks no plural form.
