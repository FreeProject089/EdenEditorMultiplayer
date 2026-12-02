# Release and Steam Workshop

How a release is checked, built, signed and published to the Arma 3 Workshop. Building each part is
in [BUILD.md](BUILD.md).

## Release checklist

A script never signs, tags or publishes: the maintainer does.

1. **Version.** Edit `version.json`, then `node tools/gen_version.cjs` and `node tools/version.test.mjs`. The release folder and zip are named after the addon version (`EEM-<addon>`). Write `docs/releases/vX.Y.Z.md` and `vX.Y.Z.fr.md` (`node tools/new_release_notes.cjs X.Y.Z` makes the skeleton).
2. **Checks.** `node tests/run.ts`, `(cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json)`, `node tools/module_shape.cjs`, `node tools/check_encoding.cjs`, `node tools/version.test.mjs`, `node security/gate.test.mjs`. All must pass.
3. **Autotest in Eden.** `python tools/pack_pbo.py --force-autotest`, open Eden with `@EEM-TEST` (`tools\test_game.bat`), expect `DONE ... fail=0` with no RPT error ([TESTING.md](TESTING.md)).
4. **Duo test on two PCs.** One host, one joiner. One PC cannot run two Arma instances reliably (`AGENTS.md` 4.24).
5. **Build.** `node tools/release.cjs` (runs `tools/pack_pbo.py`; `--no-pack` reuses `build/`) writes `dist/EEM-<version>/`, `dist/EEM-<version>.zip` and `.zip.sha256`. `BUILD_RELEASE.bat` (`tools/build_release.cjs`) builds the app, every distributable ([BUILD.md](BUILD.md)) and the Workshop folders.
6. **Verify the zip.** `node tools/release_verify.cjs` lists the files with sizes, refuses secrets and data, checks `SHA256SUMS`, extracts to a temp folder, starts the server from it on a free port and asks `/v1/health` and `/v1/info`. It must end with `VERIFY OK`.
7. **Docker.** `tools\docker_up.bat` (or `tools/docker_up.sh`), then `curl http://127.0.0.1:8090/v1/health` returns `ok:true`; `docker compose -f deploy/docker-compose.yml down`.
8. **Sign and assemble the Workshop folder** (below), then publish.
9. **Hand over.** Publish `dist/EEM-<version>.zip.sha256` next to the zip; the `SHA256SUMS` inside covers every file. Never hand out an `admin.token`.

### What is in the zip

`@EEM/` (PBO, `EEM_x64.dll`, `mod.cpp`, logos), `launcher/src`, `server/src` (runtime files, no tests,
no `node_modules`), `build/@EEM` (the copy the app installs from), `docs/*.md`,
`Start EEM Launcher.bat`, `Start EEM Server.bat`, `eem-server.example.json`, `README_FIRST.txt`
(FR and EN), `SHA256SUMS`. Node 22.18+ is enough to run it.

Never in it: `admin.token`, `eem-server.json`, `.env`, `data/`, logs, keys, `.bikey` / `.bisign`.
`tools/release.cjs` refuses to build if one is present.

### CI

`.github/workflows/release.yml` builds the same zip on a `v*` tag push and uploads it as a workflow
artifact. It does not sign, create a GitHub release or publish. The DLL is a committed binary
(`build/dll/EEM_x64.dll`); CI does not rebuild it.

## Signing

A server that checks signatures loads a mod only when each PBO has a matching `.bisign` and the server
has the matching `.bikey`. EEM is signed with the BI tools:

| File | Where | Shipped |
|---|---|---|
| `EEM.biprivatekey` | outside the repository (for example `%USERPROFILE%\keys\`) | never |
| `EEM.bikey` | `build/@EEM/keys/` and `<workshop folder>/keys/` | yes (public key) |
| `eem.pbo.EEM.bisign` | next to `eem.pbo` in `addons/` | yes (signature) |

Tools: Arma 3 Tools from the Steam library, folder `Arma 3 Tools\DSSignFile\` (`DSSignFile.exe`,
`DSCheckSignatures.exe`, `DSCreateKey.exe`). `tools/sign_pbo.cjs` finds it through `EEM_DSSIGN_DIR`,
then the registry (`HKCU\Software\Bohemia Interactive\arma 3 tools`, value `path`), then the default
Steam folder.

### Where the private key is read from

The first one set wins. Only the file name or the source is printed, never the path or the content.

1. `EEM_SIGN_KEY`: full path of the `.biprivatekey`;
2. `tools/signing.local.json`: `{ "privateKey": "C:\\...\\EEM.biprivatekey" }` (ignored by git);
3. `%LOCALAPPDATA%\EEM\signing.json`, same shape.

The key must exist, end in `.biprivatekey` and lie outside the repository; otherwise the tool refuses.
With no key, signing stops with a clear message and exit code 1.

```powershell
# sign build/@EEM: removes old .bisign, DSSignFile on each PBO, copies EEM.bikey to keys/, then verifies
$env:EEM_SIGN_KEY = "C:\Users\you\keys\EEM.biprivatekey"
node tools/sign_pbo.cjs

# verify only (no key): .bisign present, not older than its PBO, a matching .bikey in keys/,
# no private key in keys/, then DSCheckSignatures -deep
node tools/sign_pbo.cjs --check

# another mod folder
node tools/sign_pbo.cjs build\@EEM-workshop --check
```

`python tools/pack_pbo.py` re-signs `build/@EEM` after every repack when a key is configured
(`--after-pack`); with no key it only warns, and the next Workshop build refuses the stale signature.

`DSCheckSignatures` exits 0 on a valid signature, 1 with "No signature found" on an unsigned PBO, and
2 with "Signature ... is wrong" (`-deep`) on a PBO edited in the middle. Bytes appended at the end of a
PBO are not detected by `DSCheckSignatures`; the mtime check catches a repack.

### What blocks a Workshop build

`node tools/workshop.cjs` signs the assembled folder when a key is configured, and otherwise keeps the
existing signature only if it verifies. It refuses (exit 1, "Workshop build refused, the PBO is not
validly signed") when:

- a PBO has no `.bisign`;
- a `.bisign` is older than its PBO;
- no `.bikey` in `keys/` matches the signature's key name;
- `DSCheckSignatures -deep` rejects a file;
- a `.biprivatekey` sits in `keys/`.

`--allow-unsigned` turns the refusal into a warning, for a private test upload only.

### First key (once, by the owner)

`Arma 3 Tools\DSSignFile\DSCreateKey.exe EEM` in a folder outside the repository writes
`EEM.biprivatekey` (secret, back it up) and `EEM.bikey` (public). Copy only the `.bikey` into
`build/@EEM/keys/`. Keep the same key for every release: a new key makes every server that trusts the
old `.bikey` refuse the mod.

## Mod metadata

| Requirement | Where |
|---|---|
| `$PBOPREFIX$` | written by `tools/pack_pbo.py` (`eem`) |
| `mod.cpp` with name, author, logos | `tools/mod.cpp`, copied next to `addons/` |
| `CfgPatches` `name`, `author`, `versionStr` | `addon/config.cpp` |
| `requiredAddons[] = {"3DEN"}` | loads after the 3DEN addon |
| `is3DENmod = 1` | marks missions saved with the mod |
| `requiredVersion = 2.22` | minimum Arma build |

`versionStr` is reported as `eemVersion` in the join handshake (`EEM_fnc_netConnect`), and the server
rejects a different major with `incompatible-eem` ([PROTOCOL.md](PROTOCOL.md)). Both come from
`version.json` through `tools/gen_version.cjs`; `tests/install.test.ts` asserts they are equal.

## Workshop folders

`BUILD_RELEASE.bat` (or `node tools/workshop.cjs`) assembles two ready-to-upload folders. It signs them
when a key is configured and refuses an unsigned or stale signature otherwise. No key is created and
nothing is uploaded.

| Folder | Content | Use |
|---|---|---|
| `build/@EEM-workshop` | `mod.cpp`, logos, `addons/eem.pbo`, `EEM_x64.dll`, `keys/EEM.bikey`, and `bin/` = the complete EEM app (about 112 MB) | the public upload |
| `build/@EEM-workshop-full` | the same contents (the name is kept for older scripts) | same |

`bin/` is the portable app tree from `tools/build_tauri.cjs` (`dist/tauri`): `EEM.exe`,
`eem-launcher.js`, `version.json`, `runtime/node.exe`, `launcher/`, `setup/`, `docs/` and `build/@EEM`.
`EEM.exe` refuses to start without `runtime/node.exe` and `eem-launcher.js` next to it, so
`tools/workshop.cjs` refuses to assemble from an incomplete `dist/tauri`. `bin/build/@EEM` carries no
PBO (the Publisher refuses PBOs outside the root `addons/`); the app run from `bin/` uses the PBO at
the item root (`bin/../addons/eem.pbo`) as the Workshop copy. No separate server exe is shipped:
`EEM.exe --eem-server` runs the session server through the bundled `runtime/node.exe`.

The extension DLL is not inside the signed PBO: it sits at the root of the mod folder, where Arma
loads extensions of a `-mod=` folder from. The PBO signature does not cover it.

How the mod uses the bundled programs (all through `EEM_x64.dll`, fixed paths only):

- `server.start [port]` / `server.stop` / `server.status` / `server.token` / `server.addrs`: runs `bin\EEM.exe --eem-server`, else the installed `EEM.exe`, as a hidden child (LAN, TCP 8090 by default). Data and log in `%LOCALAPPDATA%\EEM\local-server`; the admin token is generated once into `%LOCALAPPDATA%\EEM\local-server.token`, passed through the child's environment, never on a command line and never sent to SQF. The child lives in a Job Object (`KILL_ON_JOB_CLOSE`): it dies with the game, even on a crash.
- `app.open`: starts `bin\EEM.exe`, else the installed one (registry `HKLM\Software\EEM\InstallDir`, `%LOCALAPPDATA%\Programs\EEM`), else opens the GitHub releases page (constant `kEemDownloadUrl` in `extension/eem_extension.cpp`).
- SQF: `EEM_fnc_localServer` (`[createHashMapFromArray [["op","start"]]]`, op `start` | `stop` | `status`) and `EEM_fnc_openApp`.

## The Workshop item

Item **3848662766**: <https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766>.

- The id lives in one place: `launcher/src/steam.ts`, constant `WORKSHOP_ID`. `tools/workshop.cjs` reads it for the steamcmd file; the app reads it to find the subscribed copy (`steamapps\workshop\content\107410\3848662766`) and to open the Workshop page from the Play page.
- Every upload updates this item. Never use "Create new" in the Publisher, and never empty the constant.

### Publish

By the owner, logged in to Steam with the account that owns the item.

**A. Arma 3 Publisher.**

1. Arma 3 Tools > Publisher.
2. Open item 3848662766 (never Create new).
3. Content folder: `build\@EEM-workshop`. Preview: `build\workshop-preview.png` (512x512 or more).
4. Change note `EEM <version>`. Title and visibility stay as they are.
5. Publish; accept the Steam Workshop agreement if Steam asks (once per account).

**B. steamcmd.** `node tools/workshop.cjs --vdf` writes `build\workshop_item.vdf`: `appid` 107410,
`publishedfileid` "3848662766", `contentfolder`, `previewfile` when `build\workshop-preview.png`
exists, `title`, `changenote`. There is no `visibility` line: an update keeps the item's visibility.

```powershell
steamcmd +login <steam user> +workshop_build_item "C:\full\path\to\EEM\build\workshop_item.vdf" +quit
```

steamcmd asks for the password and the Steam Guard code itself; never put them in a file.

### Owner-only steps

- Keep the private key and point `EEM_SIGN_KEY` (or `tools/signing.local.json`) at it.
- Log in to Steam or steamcmd and publish; accept the Workshop agreement once.
- Change the item's visibility or description on the Workshop page.

## How the app uses the Workshop copy

The app ([LAUNCHER.md](LAUNCHER.md)) finds Steam (registry and `libraryfolders.vdf`) and loads
`steamapps\workshop\content\107410\3848662766` first when it is subscribed and complete; else the
copy bundled with the app, installed into `<Arma>\@EEM`; else a local `@EEM` already in the game
folder. The Play page says which copy is used and why, warns
when two copies carry different versions, and shows "Get it on the Steam Workshop" while the
subscribed copy is not the one in use. Play starts Arma through Steam
(`steam.exe -applaunch 107410 -noLauncher ...`) when Steam is found, directly otherwise.

## Constraints

- **BattlEye.** `EEM_x64.dll` is a native DLL that BattlEye does not whitelist, so Arma must run without BattlEye. The app never passes `-useBE`; through Steam it passes `-noLauncher`, which starts the game without BattlEye. The PBO signature does not make the DLL BattlEye-safe.
- **Antivirus and SmartScreen.** `EEM.exe` and the bundled programs are unsigned, so heuristics may flag them. `runtime/node.exe` is the official Node build, signed by the OpenJS Foundation.
- **Size.** About 109 MB for `bin/`; every update re-uploads it. The folder is self-contained so a player never downloads the app separately.
- **Firewall.** EEM adds no firewall rule. The first time the server listens for other PCs, Windows may show its own "Allow access" dialog for the program that listens (it depends on what started the server: Host session in Eden, the app, or a standalone server). A cloudflared tunnel needs no firewall permission.
- **Reaching the host.** Other players must reach the host's TCP port: same LAN, a router port forward (8090 TCP), a VPN (Tailscale, ZeroTier) or a tunnel (cloudflared, then the `wss://` address). `server.addrs` lists LAN addresses only. See [HOSTING.md](HOSTING.md).
