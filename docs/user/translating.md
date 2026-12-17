# Translate EEM

You fill in one text file, check it with one command, and send it. No programming.

## What do I need?

- The EEM source from [GitHub](https://github.com/FreeProject089/EdenEditorMultiplayer) (Code > Download ZIP works).
- Node.js 22.18 or later, from nodejs.org.
- A text editor that saves UTF-8.

Type every command in a terminal opened in the EEM folder.

## Can I translate in a spreadsheet instead?

Yes. Download [EEM-translations.xlsx](https://edeneditor-multiplayer.netlify.app/docs/downloads/EEM-translations.xlsx): it always holds the latest texts.

- Fill the yellow column, keep the key column as it is, and read the "Read me" sheet first.
- Send the file back on Discord or GitHub (see [How do I send it?](#how-do-i-send-it)). The maintainer puts it into EEM.
- You need nothing else: no source, no Node.js. The rest of this page is for the text-file way.

## How do I start my language file?

Type `node tools/i18n_new.cjs de`, with your language code instead of `de`. A file named after the code appears in the `i18n` folder, with every text in English:

```text
"eden.EEM_SessConnect": ["Connect"],
```

## How do I translate a line?

Replace the brackets and the English with your text in plain quotes:

```text
"eden.EEM_SessConnect": "Verbinden",
```

- Never touch the name on the left.
- Keep `%1`, `%2` and `{name}`; you may move them.
- Keep `eden.` and `dock.` texts about as short as the English: the panel is narrow.
- Unsure? Leave the brackets: it shows in English.
- Use the [glossary](../dev/translating.md#glossary) words.

## How do I check my work?

Type `node tools/i18n_check.cjs de`. It shows the percentage done, lists texts left (`--all` for all), and flags missing `%1`, unknown names and labels too long. Fix until it reports 0 errors.

## When does my language ship?

At 80 % translated. From then on, the language menus show the percentage, such as "Deutsch (85%)".

## How do I see it in the game?

Optional; needs Python too.

1. Type `node tools/gen_i18n.cjs`, then `node tools/gen_dock.cjs`.
2. Type `python tools/pack_pbo.py --unsigned`. A test mod appears in `build/@EEM`.
3. Start Arma with that folder as a local mod.
4. In the panel's **Settings**, click the language button until yours shows.

Under 80 %, set `EEM_I18N_DRAFT=1` in the terminal before step 1 (PowerShell: `$env:EEM_I18N_DRAFT=1`). Send only your language file, never what this builds.

## How do I send it?

A GitHub pull request with your file, or attach it to a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues), or ask on [Discord](https://discord.gg/9nv24TgwMu).

When EEM gains texts, run `node tools/i18n_new.cjs de` again: your work stays, new texts arrive in brackets.

In full: [Translating EEM](../dev/translating.md).
