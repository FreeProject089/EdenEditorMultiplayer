# Problem reports and logs

<!-- ui-extra: OK -->

A problem report is one zip with what a helper needs. Nothing is uploaded: you send it yourself.

## How do I make a report in Eden?

1. Click the ? button at the top of the EEM panel.
2. Under **Tools**, press **Create a problem report…**.
3. Tick any extra you want.
4. Press **Create the report**.
5. Press **Open folder**, or **Copy path** to paste its location.

After a crash, Eden offers a report at the next start. Press **OK**: crash dumps are already ticked.

![The problem report view](../images/dock-report-en.png)

## Arma will not start. Can I still make one?

Yes, from the EEM app: **Help** > **Create a problem report…**, tick the extras, check the file list, **Create the report**.

## Which extras should I tick?

| Extra | Tick it when |
|---|---|
| **Include crash dumps** | Arma crashed. Large, and not masked |
| **Include the mission folder** | The problem is about that mission. Text files only, masked like the logs |
| **Record 30 s of performance** | Eden feels slow. Keep editing while it records |

## What does the zip hold, and what is masked?

It holds your versions, loaded mods, trimmed Arma logs, EEM's logs and recent errors, and your hosting settings.

Passwords, tokens, invite codes, your Windows user name, IP addresses and Steam IDs are masked. A report from Eden also masks player names. `REDACTION.txt` in the zip lists what was masked.

## Where do I send it?

1. [Discord](https://discord.gg/9nv24TgwMu), the fastest. **Copy the Discord link** copies the invite.
2. The [Steam bug discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/).
3. A [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) otherwise.

Add two sentences: what you did, and what you expected. "I pasted 40 trees and my friend got 39" beats any log.

## I only have a quick question

Press **Copy diagnostic** at the top of the report view. It copies your versions, server and session on one line.

## The panel says no report can be made

The extension is not loaded: see ["EEM extension not loaded"](troubleshooting.md#eem-extension-not-loaded). Send the newest Arma log instead.

## Where are the logs?

| What | Where |
|---|---|
| Arma's logs (EEM lines start with `[EEM]`) | `%LOCALAPPDATA%\Arma 3`, newest `.rpt` |
| Problem reports, 10 newest | `%LOCALAPPDATA%\EEM\reports` |
| EEM's network log | `%TEMP%\EEM_traffic.log` |
| The app | **Help** > **Open the data folder** |

Paste a path into a Windows Explorer address bar and press Enter.

In full: [Diagnostics](../dev/diagnostics.md).
