# EEM Privacy Policy

> **TEMPLATE, NOT LEGAL ADVICE.** Written by the developers, not reviewed by a lawyer. It
> describes what the software does. If you run a server for other people, you may have your
> own legal duties (for example under the GDPR) and should have this text reviewed.
> Version 0.3.0, last updated 2026-12-10.

## 1. Short version

- **No telemetry. No analytics. No advertising. No account with the developers.** EEM never sends anything to the developers.
- EEM talks only to the **server you choose** (a server operator's address) and, on your own PC, to its own launcher page (`127.0.0.1`).
- What other members and the session host can see is listed in section 3.
- Everything EEM keeps on your PC is listed in section 4, with how to delete it.

## 2. Who is responsible

There is no central EEM service. Two parties handle data:

1. **You**, on your PC (the launcher, the mod, local files).
2. **The server operator** of each server you connect to. They run the server software on their own machine and are the "controller" of whatever is stored there. The developers of EEM have **no access** to any server, session or log.

## 3. What is sent when you join a session

To the server you connect to (over HTTP/WebSocket, not encrypted unless the operator puts
TLS or a tunnel in front of it):

| Data | Why | Who can see it |
|---|---|---|
| Display name and colour | show who is who | all members of the session, the operator |
| Your **IP address** (seen by the network connection, not sent as a field) | any connection reveals it | the server operator, and anyone who can read the server logs; a session host sees members through the operator tools |
| Edits you make in Eden (objects, positions, attributes, mission attributes, scripts in init fields) | the purpose of EEM | all members, the operator, and stored in the session history |
| Presence: camera position and view, selection, cursor/drag while you move things | live "ghosts" of other editors | all members (relayed, not stored) |
| Session name, password check, join code | access control | operator; members for the name |
| Map/world name, mission name, list of mods (when used for compatibility checks) | consistency | members, operator |

Operators and hosts can therefore **see member names and IP addresses**. Do not join
servers you do not trust, and use a VPN or a tunnel if you do not want to expose your IP.
The server keeps sessions and their operation history in its data folder (and may write a
log file); how long is the operator's choice. Ask the operator to delete your data.

## 4. What is stored on your PC

| Where | What | How to delete |
|---|---|---|
| `%LOCALAPPDATA%\EEM\admin.token` | the admin token the server made for **you** (only if you ran a server). **A secret: do not share it.** | delete the file; a new one is made at next server start |
| `%LOCALAPPDATA%\EEM\.env` | optional settings you wrote yourself | delete the file |
| `%LOCALAPPDATA%\EEM\intents\<profile>.json` | what the launcher asked Arma to do (role, server address) | delete the folder |
| `%LOCALAPPDATA%\EEM\app-profile\` | the browser profile used for the app window (Edge or Chrome in app mode) | delete the folder |
| `%LOCALAPPDATA%\EEM\` (settings, logs, `lan-server\` data, `tools\cloudflared.exe` if you downloaded it) | launcher settings, logs, data of a session you host, the tunnel client | delete the folder |
| `<Arma 3>\@EEM` | the mod | the uninstaller, or delete the folder |
| Arma's own `.rpt` log files | EEM writes `[EEM]` lines (it can include the server address and your name) | delete as you like |

EEM does not read your Steam login, saved passwords or personal files. It reads Arma's own
mod list (Steam Workshop / Arma launcher export files) to help you manage mods, locally.

## 5. Network connections EEM makes

- Your chosen EEM server (TCP 8090 by default).
- `127.0.0.1:8181`, the launcher page on your own PC, never exposed outside.
- If you choose it (Settings > Network > Start tunnel): a Cloudflare quick tunnel through `cloudflared`, which exposes your server to the internet. Traffic to your server then passes through Cloudflare, a third-party service with its own policy; the address changes at every start. It only makes outbound connections.
- `github.com` (and the GitHub hosts it redirects to), only when you click *Download cloudflared* in the launcher, or tick it in the installer: the official release is downloaded and checked against a SHA-256 pinned in EEM. Nothing is downloaded before you ask, and the launcher tells you the source and size first.
- `api.github.com`, only when you click *Check for updates* in the EEM app (Help > Updates): one request for the latest EEM release. It sends nothing but the request itself, no account and nothing about your PC; GitHub sees your IP address, as with any connection. If you then click to update the mod, the zip is downloaded from `github.com` (and the GitHub hosts it redirects to) and checked against its SHA-256 before anything is replaced. EEM never checks for updates on its own.

## 6. Children

EEM is not directed at children and collects nothing for the developers.

## 7. Your rights

Because the developers hold no data, requests (access, deletion) go to the **server
operator**. For data on your PC, you can delete it yourself (section 4).

## 8. Changes

A new EEM version may change this policy; the installer shows the version that ships with
it.
