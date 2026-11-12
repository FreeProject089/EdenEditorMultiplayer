# EEM redesign plan (ACETATE identity kept)

Keep the ACETATE identity: amber on charcoal, cream cards, the logo, the topographic texture, and the stencil/mono type pairing. This plan changes structure and feedback, not the look.

Three work packages with disjoint files. WP1 owns the launch path, the intent and the server's join answer. WP2 owns the launcher UI. WP3 owns the in-game panel UI. WP2 and WP3 only consume the new contracts WP1 defines, so they can start in parallel against mocks.

Finding refs: J = journey audit, P = panel audit, L = launcher audit.

## Shared contracts (agree on these first; WP1 implements)

1. `POST /v1/join` and `POST /v1/session` replies add `world`, `requiredMods` and `hostPresent`. This is additive, so protocol `v:1` is unaffected.
2. The launcher exposes `GET /api/launch/state`, returning one of `spawned | intent-read | eden-open | joined | failed(reason)`, plus a `since` timestamp. WP2 renders it.
3. The intent file keeps its current fields and gains `role` (`join|host|solo`). The old fields stay, because unknown fields are ignored.
4. The panel reads the same join progress through the existing bridge.

## WP1. Critical journey: Eden opens, the join lands, every step has feedback and a way back

Files: `launcher/src/index.ts` (play(), intent, spawn flags, launch state), `addon/functions/fn_intent*.sqf`, `fn_welcomePlan.sqf`, `fn_mainButton.sqf`, `fn_edenLeave.sqf`, `fn_joinMsg.sqf`, `server/src/lobby.ts` (join reply), `extension/` (`readIntent`), `docs/TESTERS.md`, `README_FIRST.txt`, `tests/`.

| # | What | Why | Acceptance |
|---|---|---|---|
| 1.1 | Intent lifetime. Remove the 120 s launcher timer, or raise it to 15 min to match the extension's mtime window. Do not delete the intent on launcher exit. Delete it only when Arma consumes it. | J1 (critical) | Test: with a fake spawn, the intent file still exists after 3 min and after the launcher process exits. It disappears once the extension marks it read. |
| 1.2 | Terrain on every launch path. Return `world` and `requiredMods` from the HTTP join reply and use them in play(). Host defaults to a concrete terrain. The launcher refuses to spawn a join with no terrain and says why. | J2 (critical) | Test: joining a private Altis session by code writes `world:"Altis"` and argv `-world=Altis`. Host with no terrain chosen is blocked with a message. |
| 1.3 | Launch flags. Pass `-noPause` by default for Play. Copy: "Click the Arma window and leave it alone until Eden is open (1-2 min)". | J4 | Test: the recorded argv contains `-noPause`. The UI string is present. |
| 1.4 | Solo and no-intent launches. Write a minimal intent (`role:solo, autoEden`) so the Welcome/Editor automation runs. When autoEden is off, say "Arma will open on the main menu". | J5 | Test: solo Play writes an intent with `role:solo`. Fresh-profile behaviour is checked in a manual run, since Arma cannot be launched here. |
| 1.5 | Host is a real host. Write `role:host` with title, visibility and maxPlayers, or document and handle Create-then-Join. Add "Close this session" if the host never connects. Keep passwords out of `default.json` by using a one-shot token. | J7 | Test: the intent contains no cleartext password. The launcher can delete an empty host session. |
| 1.6 | Terrain plan results are reported back. `ask`, `giveup` and `missing` do not silently consume the intent. `ask` keeps the intent pending. All outcomes go to the launcher state as `failed(reason)` and to the RPT. | J6 | SQF test case or lint of the plan table. Launch state shows a reason string for each outcome. |
| 1.7 | Launch state endpoint, driven by the server (the player appears in the session) with a 3 min timeout reading "not joined yet, check Eden". | J3 | Test: a scripted peer joins and the state goes `spawned -> joined`. With no join, `failed(timeout)` appears after the timeout. |
| 1.8 | Recovery path. A launcher "Retry join" button re-writes the intent. The Eden panel's "Join this session" works from an already-open Eden without an admin token. Remove "start another Arma anyway". | J11, J3 | Test: the "Arma already running" case offers "Join from open Eden" and no second spawn. |
| 1.9 | Validate the game URL with the addon's `fn_urlValid` rules before spawning. Distinguish a certificate rejection from "unreachable". | J12 | Test: a URL containing `+` or an IDN host is refused by the launcher with a clear message. |
| 1.10 | Guide and package. TESTERS gets a 5-step "what you should see" list with timings. It says to keep the launcher open, to click the Arma window, and what to do if Eden is open but you are not in the session. Ship one `@EEM` folder. | J15, J1 | Doc review. The zip contains a single `@EEM`. |

## WP2. Simpler launcher: pick server -> Host or Join -> play

Files: `launcher/src/ui/index.html`, `launcher.js`, `launcher.css`, i18n strings, the launcher's Settings/Console/Sessions views. It does not touch `launcher/src`, except for read-only use of the WP1 endpoints.

**Target structure.** Rail goes from 8 items to 4 primary plus a footer group.

- Primary: **Play, Sessions, Mods, Settings**.
- Footer "Help": Logs, Docs, About, Console (shown only when an admin token exists).

| # | What | Why | Acceptance |
|---|---|---|---|
| 2.1 | Server chip in the ticker and on Play. It shows scope and address, for example `LOCAL 127.0.0.1:8090` or `Ops FR (wss://...)`, uses a different colour per scope, and links to Settings. | L1 | Screenshot of Play and Sessions shows the chip. A test that selects a saved server sees its name or address in the ticker immediately. |
| 2.2 | One "Server" selector replaces the mode switch, the remote URL box and the saved list. Radio rows: This PC, Hosted on my PC, each saved server. Each row shows status, latency or a short reason, and an active marker. A single "Add server" field accepts http(s) or ws(s) and shows the normalized result. Probe before switching and warn if unreachable. | L4, J9 | Test: entering `host:8090` shows "will connect to ...". Selecting an unreachable server asks for confirmation. The old `#netUrl` and `#srvUrl` are gone. |
| 2.3 | Play has one state-aware primary button. If the mod or extension is missing, it reads "Install, then play" and installs first. Otherwise its label follows the mode. "Play anyway" is secondary. | L2, L6 | Test: with the mod missing, a click triggers install, not a spawn. |
| 2.4 | Play flow is pick server -> Host / Join -> go. Drop the 3-way Mode control that only navigates away. Host and Join are two cards on Play (or one split view). Recent sessions give a one-click rejoin. | L6, J14 | Screenshot: the Play page shows server, Host, Join and the primary action. No signpost-only button. |
| 2.5 | Launch progress UI. Render the WP1 states `spawned / intent read / Eden open / joined / failed`, with "keep this window open", a Retry button and the failure reason. Replace "Arma démarré" with "Launch sent". | J3, J1, L2 | Screenshot per state, driven by a mocked state endpoint. |
| 2.6 | Checks card shows only problems, with one "Prêt à jouer" line when all is green. Merge mod and extension into one "EEM installed" row. Drop the BattlEye row and the vacuous "mods 0" row. The stamp reads "Prêt" or "À corriger". | L3 | Screenshot: the green state is one line and the red state lists only failures. |
| 2.7 | First-run step "Where is the server?". Suppress the ECONNREFUSED toast while the default local server is in use. Auto-save a suggested name and a random palette colour. | J8, J13 | Fresh scratch dir: no red toast on load, and the first-run card appears. The intent has a non-empty `name` and `color`. |
| 2.8 | Settings split into Profile, Game and install, Network, Advanced. Admin and the two-PC test go under Advanced and are hidden without a token. | L8, L7 | Screenshot at 1440x900: no card is cut at the fold in the default tab. |
| 2.9 | Human errors in one language, with "Détails" for the raw code. Toasts get a close button and are capped at 2, and old ones clear when a new action starts. Say "session" everywhere. Fix the missing accents and the "0 terrain(s)" placeholders. Show join warnings (missing mods) next to the Join result. | J10, J14, L10, L11 | Test: string scan finds no `ECONNREFUSED`, no "lobby" and no unaccented "Reseau". |
| 2.10 | Polish. Hide RÉV until joined, and render the sparkline only with at least 5 samples. Add `aria-label` to the three search boxes, a skip link and a visible tooltip on the collapsed rail. Handle the 1024 px layout: stacked forms and wrappable paths. | L9, L12, L13 | Axe-style check passes on labels. No horizontal scroll at 1024x768. |
| 2.11 | In-launcher Docs shows only user guides, in the UI language. | L14 | The doc list excludes protocol, architecture and the API audit. |

## WP3. In-game panel: presence and activity first, history reachable but secondary

Files: `addon/ui-src/app.js`, `panel.css`, `addon/ui/panel.html` and its build output, the preview mock, panel i18n, `tests/e2e` panel specs. It does not touch the SQF bridge, except to read the WP1 join progress.

**Target structure.** Ten tabs become 4 plus a footer.

- **Now** (landing): the collaborator list with an activity line and a Go to button, the last 3-5 feed rows with "See all", branch, revision and last snapshot age, and an Invite block.
- **Sessions**: browse, join and host. When already in a session it shows only "Your session" plus Invite, and a "Switch session" disclosure.
- **History**: one timeline of changes with snapshots as pinned markers, inline Diff and Restore, a branch dropdown, and "New branch from here" and "Merge..." as secondary actions.
- **Content**: shown only when the missing count is above 0, with a badge.
- Footer menu: You, Help (user docs only), About.

| # | What | Why | Acceptance |
|---|---|---|---|
| 3.1 | Persistent header with an avatar/colour stack (4 plus "+n"), branch chip, revision and status pill. Clicking an avatar means Go to. Version and address move to Diagnostics. | P3 | Screenshot of every tab shows the stack. A click on an avatar triggers the Go to call. |
| 3.2 | Now tab as above. Client id, Arma, Terrain, Addon, Profile and Server version go into a collapsed Diagnostics block with Copy diagnostics. People merges into it. | P1, P2, P12 | Screenshot at 1728x972 and 1411x590 shows people and recent changes without scrolling. Alone, it shows "Invite: copy join code". |
| 3.3 | History tab merges Activity, Snapshots and Branches. Show the branch on snapshot rows. Hide the digest in a tooltip. Add "Save snapshot" as the single amber primary. Render the diff in a drawer or scroll it into view. Add "Load older". | P4, P10, P16, P17 | Screenshot: one tab lets you save a snapshot, diff, restore and switch branch. The old `git`, `snapshots` and `activity` rail items are absent. |
| 3.4 | Destructive actions behind confirmation. Restore, Delete branch, Leave and Disconnect need a confirm naming the target and its effect on everyone, for example "Restore r60 for all 3 people on main?". They live in an overflow menu, and disabled buttons carry a reason. | P5, P19 | Test: a click on Restore fires no request until the confirm is accepted. |
| 3.5 | Rows are actionable. Show class and display name instead of `ent_xxxx`. A row click selects and focuses the object. A conflict row opens the diff. Merge the Feed and History lists with a Live toggle. | P11 | Test: a feed row click calls the select/focus bridge with that entity id. |
| 3.6 | Offline and empty states. Lead with "Open the EEM launcher and press Host". The developer command goes under "Developers". Add "retrying, last attempt 3 s ago". Empty states are derived from the same source as the counters, with the copy "No changes in this session yet". | P6, P10 | Screenshots of offline and empty states match the new copy. A mock with 128 ops never shows "No operation yet". |
| 3.7 | Content as an exception. Hide the tab at 0. Show a badge and a banner on Now when above 0. Add Copy list and "who has it" per mod. | P9 | Screenshot with 15 objects missing shows the rail badge and the banner. No tab with 0. |
| 3.8 | Keyboard and accessibility. Use the WAI-ARIA tab pattern with arrow keys and roving tabindex. Enter submits forms. `/` focuses search. Esc blurs a focused input before closing. Add a role tooltip and a read-only badge for viewers. Add an initial or shape beside each author colour, check chip contrast, and expose the size control in You. | P7, P13, P22 | Test: ArrowRight moves tab focus. Esc in a focused input does not close the panel. Contrast check passes. |
| 3.9 | Density. Tighter rhythm, a sticky thin title, a scroll cue, long help behind "What is this?", and a sticky action bar for the primary action. | P15 | Screenshot at 1411x590: no content hidden under the fade mask. |
| 3.10 | Copy and visual consistency. One name per object: "session" instead of lobby, and "People" for the lists. Remove the Mode row, fix the path string escaping, and verify the version sources (addon 0.3.0 vs the 0.0.0 shown). Dedupe the About tagline. Share launcher nav conventions: sentence case, and amber reserved for the single primary action and for "you". Docs show user help only, in the UI language. | P8, P18, P20 | String scan: no "lobby" and no "No operation yet". Panel and launcher show the same version. |
| 3.11 | Busy and error feedback. Spinner on refresh and on buttons awaiting server confirmation, and a persistent inline error under the action that failed. | P21 | Test: a mocked refused action leaves an inline error visible after the toast fades. |

## Order and risks

1. **Week 1:** WP1 items 1.1-1.3 and 1.7 ship first. They are small and fix the silent loss of the join. In parallel, WP2 and WP3 build against mocked endpoints.
2. **Week 2:** WP1 1.4-1.9. WP2 and WP3 finish the structural moves (2.1-2.5, 3.1-3.4).
3. **Week 3:** polish and docs (2.6-2.11, 3.5-3.11, 1.10), then a real two-PC run.
4. **Risks.** Real engine behaviour (Welcome screen, terrain switch, focus) cannot be verified headless, and AGENTS 6/6b/4.24 already list it as unverified. Keep those items labelled "unverified until a real Arma run". The panel items marked [mock?] in the panel audit (versions, the dropped-backslash path, the empty feed) must be checked against the real bridge before being treated as bugs.