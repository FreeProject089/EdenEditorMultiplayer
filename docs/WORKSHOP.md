# Steam Workshop — EEM

Everything needed to publish EEM on the Arma 3 Workshop, and the one hard
blocker that must be dealt with before any of it matters.

## The blocker: mods on the Workshop must be signed

Arma 3 **only accepts digitally signed mods from the Workshop.** A PBO without
a matching `.bikey` is rejected at load with "Missing signature" / "wrong
signature". There is no unsigned-Workshop path for a normal (non-private)
upload, and the game does not fall back to the local `@EEM` folder for a
subscribed item.

This repository currently ships **no keys** (no `*.bikey`, no `*.pem`), so the
mod is, today, local-install only. Everything below is what remains.

To get a keypair you need the **Arma 3 Tools** (BI's official PBO Manager):

1. Install Arma 3 Tools from the Steam library.
2. Open **PBO Manager → Tools → Generate Private Key Pair**.
3. It produces two files. Keep the private key **out of git**:
   - `<name>.pem` — private key, **secret**. Never commit, never ship.
   - `<name>.bikey` — the public key. This one goes into the mod folder.
4. Sign the PBO: **PBO Manager → Sign PBO**, or from a shell:
   ```powershell
   # the Arma 3 Tools bin folder must be on PATH (KeySign.exe / signPbos)
   KeySign.exe "C:\path\to\keys\mykey.bikey" ".\build\@EEM\addons\eem.pbo"
   ```
   The result is `build\@EEM\addons\eem.key` — the signature, generated next to
   the PBO.
5. **Commit the `.bikey` and the `.key`; never the `.pem`.** Add this to
   `.gitignore` and verify it:
   ```bash
   git check-ignore -v mykey.pem   # must match
   ```

Add the key path to `.gitignore` before you start, or you will eventually leak
the private key:

```gitignore
*.pem
```

## What is already Workshop-ready

| Requirement | Status |
|---|---|
| `$PBOPREFIX$` in the PBO | yes — `tools/pack_pbo.py` sets it from the mod folder name (`eem`) |
| `mod.cpp` with name + author | yes — `tools/mod.cpp`; the installer copies it to `@EEM/mod.cpp` |
| `CfgPatches` `name` / `author` | yes |
| `CfgPatches` `versionStr` | **added this session** — `0.2.0`, must equal the server's `EEM_VERSION` |
| `requiredAddons[] = {"3DEN"}` | yes — required for a 3DEN mod to load after the 3DEN addon |
| `is3DENmod = 1` | yes — marks missions saved with the mod |
| `requiredVersion = 2.22` | yes — the minimum Arma build this was verified against |
| Signed PBO | **NO — blocker above** |
| Workshop description/preview | **NO** — see below |

`versionStr` matters more than it looks: `EEM_fnc_netConnect` now reports it as
`eemVersion` in the join handshake, and the server rejects a mismatched **major**
with `incompatible-eem` (`docs/COMPAT.md`). Bumping the server's `EEM_VERSION`
without bumping `versionStr` locks every player out. `tests/install.test.ts`
asserts the two strings are equal, so the suite catches a drift.

## Still missing for a public upload

Steam requires these in the **Workshop item**, not in the repo:

- **Preview image** (256x256 minimum) and **description text**.
- A **change note** for the initial version.
- Decide the **item title/visibility** and the branch (stable vs experimental).
- Content: nothing to declare for EEM — it is a scripting/UI mod with no
  third-party assets. If you add a transport DLL later, that is a separate
  consideration (Workshop mods may not ship arbitrary unsigned binaries; the
  extension is loaded from the game root and must be distributed separately).

## Distribution shape, and who needs what

```
PLAYER (subscribes on Workshop)
  └── @EEM from the Workshop  ──►  only needs a server URL
        no Node, no Python, nothing installed

HOST (runs the session server)
  └── EEM launcher  ──►  installs @EEM locally + initialises the server data dir
        needs Node >= 22.18
```

This split is deliberate: the Workshop audience are players and must not be
asked to run a Node server. Only hosts run `launcher/src/index.ts`, whose
Install panel does the local mod install and prepares the data directory
(`docs/LAUNCHER.md`).

One consequence: the extension DLL (`EEM_x64.dll`, `extension/eem_extension.cpp`)
cannot ride along in the signed PBO. Until it is packaged for distribution, a
Workshop player needs the DLL beside `arma3_x64.exe`. That is a **known gap**,
listed here rather than glossed over.

## Release checklist

```bash
# 1. bump BOTH versions in lockstep
#    server/src/protocol.ts : EEM_VERSION = '0.2.0'
#    addon/config.cpp       : versionStr  = "0.2.0"
# 2. repack + reinstall into a real Arma, run the autotest, paste the RPT
py tools/pack_pbo.py
py tools/pack_pbo.py --force-autotest
#    install via the launcher, or:
#      copy build/@EEM -> "Arma 3/@EEM"
# 3. sign
KeySign.exe mykey.bikey build/@EEM/addons/eem.pbo
# 4. confirm the .key sits next to the PBO
ls build/@EEM/addons/
# 5. run the protocol suite
node tests/run.ts
# 6. upload build/@EEM as the Workshop item content
```

Never claim a Workshop build works without the RPT lines from a real Eden run
(`docs/3DEN_API_AUDIT.md` §11 for the current state: three engine checks are
still failing).

## Workshop folder, bundled app and server (added 2026-10-20)

`BUILD_RELEASE.bat` (or `node tools/workshop.cjs`) assembles two ready-to-upload folders. Nothing is signed, no
key is created, nothing is uploaded.

| Folder | Content | Size | Use |
|---|---|---|---|
| `build/@EEM-workshop` | `mod.cpp`, logos, `addons/eem.pbo`, `EEM_x64.dll` | ~2.5 MB | **Recommended public upload.** Joining a session needs nothing else. |
| `build/@EEM-workshop-full` | the same + `bin/EEM.exe` (~92 MB, launcher + dashboard + server in one file) | ~94 MB | Friends/private distribution, or a Workshop item whose owner accepts an unsigned exe. |

How the mod uses the bundled programs (all through `EEM_x64.dll`, fixed paths only):

- `server.start [port]` / `server.stop` / `server.status` / `server.token` / `server.addrs`: runs
  `bin\eem-server.exe`, else `bin\EEM.exe --eem-server`, else the installed `EEM.exe`, as a hidden child
  (LAN, TCP 8090 by default). Data and log in `%LOCALAPPDATA%\EEM\local-server`; the admin token is generated
  once into `%LOCALAPPDATA%\EEM\local-server.token`, passed through the child's environment, never on a
  command line and never sent to SQF. The child lives in a Job Object (`KILL_ON_JOB_CLOSE`): it dies with
  the game, even if the game crashes.
- `app.open`: starts `bin\EEM.exe`, else the installed one (registry `HKLM\Software\EEM\InstallDir`,
  `%LOCALAPPDATA%\Programs\EEM`), else opens the GitHub releases page (constant `kEemDownloadUrl` in
  `extension/eem_extension.cpp`).
- SQF: `EEM_fnc_localServer` (`[createHashMapFromArray [["op","start"]]]`, op start|stop|status) and `EEM_fnc_openApp`.

### Upload with the Arma 3 Publisher

1. Install **Arma 3 Tools** from Steam and open **Publisher**.
2. Create a new item, choose the folder `build/@EEM-workshop` (or `-full`), add a preview image and a description.
3. Publish. A Workshop item cannot run an installer, so anything the mod needs must already be inside the folder.

### Honest caveats

- **Signing / BattlEye.** `EEM_x64.dll` is an unsigned native DLL, so Arma must be started **without BattlEye**,
  and a public Workshop item still needs the signed-PBO setup described at the top of this file (not done here).
- **Antivirus / SmartScreen.** `EEM.exe` is a Node single executable, unsigned: heuristics may flag it. That is the
  main reason the public folder is lean. Code signing would fix it and is out of scope.
- **Size.** ~92 MB for the exe; every update re-uploads it. The lean folder avoids that.
- **Firewall.** Since 0.4.5 EEM adds no firewall rule. The first time the server listens for other PCs, Windows shows its own "Allow access" dialog, naming the program that listens (`node.exe` when the app runs the server, the standalone exe itself otherwise). A cloudflared tunnel needs no firewall permission. Not yet verified against a real Windows dialog.
- **Reaching the host.** Other players must reach the host's TCP port: same LAN, a router port forward
  (8090 TCP), a VPN (Tailscale, ZeroTier) or a tunnel (cloudflared, then use the `wss://` address). `server.addrs`
  only lists LAN addresses.
