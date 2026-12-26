# Firewall, addresses and servers

<!-- ui-extra: Allow access | Change settings | Allow another app... | Browse... | Network types... | Allow another app… | Network types… | Private | Public | Add | OK -->

Most failed joins are the Windows firewall or a wrong address. Test the address first.

<a id="test-an-address"></a>

## How do I test an address?

On the PC that cannot connect, open the address in a browser, as a web address ending in `/v1/health`:

| Invite address | Open in the browser |
|---|---|
| `ws://192.168.1.20:8090` | `http://192.168.1.20:8090/v1/health` |
| `wss://words.trycloudflare.com` | `https://words.trycloudflare.com/v1/health` |

Text starting with `{"ok":true`: the network is fine; check the invite or password. Nothing loads: the firewall, port forward or provider blocks it. The app's **Address check** runs the same test.

<a id="ws-or-wss"></a>

## ws:// or wss://?

- `ws://` comes from this PC, the local network, a VPN or a port forward, and always has a port, such as `:8090`.
- `wss://` comes from the tunnel or a server behind a TLS proxy, and has no port.

`localhost` and `127.0.0.1` work only on the host's own PC.

<a id="windows-firewall"></a>

## Windows asks to allow the server. What do I click?

**Allow access**. The prompt often hides behind the game: Alt+Tab. EEM adds no firewall rule itself. The tunnel needs none.

## I closed the firewall prompt. How do I allow the server?

Windows never asks twice: only your own PC can connect.

1. Close Arma and the EEM app.
2. Press the Windows key, type `wf.msc`, press Enter. Under Inbound Rules, delete the blocked rules named eem-server or EEM.
3. Open "Allow an app through Windows Firewall" from the Start menu.
4. Click **Change settings**, then **Allow another app…** and **Browse…**.
5. Pick `eem-server.exe`, next to `EEM.exe` or in its `bin` folder.
6. Click **Network types…**, tick **Private**, then **Add** and **OK**.

On the app's **Server** page, **Check the connection** checks the rule and **Open firewall settings** opens the Windows page.

## Still blocked after that?

- On a standard Windows account, an administrator must allow it.
- Windows calls your network Public: switch it to Private, or tick **Public** at step 6.
- An antivirus with its own firewall: allow `eem-server.exe` there.

## Why is my port not 8090?

Another program held 8090, so the server took the next free port, up to 8100. The invite carries the real port: forward that one.

<a id="dedicated-or-linux-server"></a>

## How do I run a server that stays on?

Run `eem-server` on a PC or VPS that stays on, Windows or Linux, nothing else to install.

- Linux: `./install.sh --user` in the release's `linux` folder, then `eem-server`, no sudo.
- Docker: a token in `docker/.env` (copy `docker/.env.example`), then `docker compose -f docker/docker-compose.yml up -d --build` in the release folder.
- Open to the network, it refuses to start without an admin token in `EEM_ADMIN_TOKEN`.
- For players on the internet, put it behind a TLS reverse proxy and share a `wss://` address.

## How do I manage sessions from a browser?

Open the web console: **Web console** on the Help page in Eden, or **Open the admin console** on the app's **Server** page.

1. Sign in with the **Admin token**, or with a **Join code** to look at one session read-only.
2. Open a session: **Members**, **Versions**, **Branches**, **Activity**, **Files** and **Settings**, where strict locks live.

With the admin token you also get:

- on the **Overview**, the server's **Health** (connections, refusals) and the **Data folder** against the **Data cap**;
- the **Trash**: a closed session, or the old content of a session replaced by an import, waits there 7 days. **Restore** brings it back with its whole history;
- under a session's **Members**, **Kept out**: who was removed, until when and by whom. **Let back in** lifts it early, and shows the new join code to send them. **People** shows it too, for every session;
- in **Settings**, the server's limits (password required, sessions, members per session, data cap), changed at once without a restart, **Reset** back to the start values, and **New admin key**;
- **People**: everyone the server has seen, with the names they used, a note, and the mark **protected** when nobody else can pass for them. The mark **not protected yet** ends the next time their game joins, if it is up to date.

On the server machine, `eem status`, `eem sessions`, `eem save` and `eem help` do the same in a terminal.

## How do I let a friend manage my session?

Give them a host pass, not the admin key. In your session (you must be its host or an admin), ask for a console pass
in the game or the app: you get a link. Send it to your friend. It opens the web console on your session only: they can
change roles, remove someone and let them back in, rename the session, change its visibility, password and required
mods, and see its versions. Nothing else on the server.

The pass ends by itself after 12 hours, when the session closes, when you leave, or as soon as your role changes (handing
host to someone else too). It does not come back if you get the role back: ask for a new one. Asking for a new one ends
the old one. If the browser was already signed in to the console with a key, it asks before switching to the pass, and
the key stays saved.

## How do I give someone an admin account?

On the server's web console, signed in with the admin key, open **Accounts**, then **New account**. Give a name and a
role:

- **Moderator**: members and names on the whole server, as a session admin does in the game. No mission data, no
  server settings.
- **Admin**: everything except accounts, a new admin key and the reset of settings.

You get an invite link, shown once and valid 48 hours: send it to that person only. When they open it, the console
signs them in and shows them their own key, once; they keep it. **Disable**, **New invite** and **Delete** stop their key
at once. **Audit**, on the same page, shows what each one did.

## Who can do what in the console?

| | Host pass | Moderator | Admin | Admin key (owner) |
|---|---|---|---|---|
| Remove, ban and let back in members | one session, as in the game | yes, not the host or a session admin; lets back in only those they removed | yes, the host too | yes, the host too |
| Change roles | one session, as in the game | up to editor | yes | yes |
| Name, visibility, password, required mods | one session | yes | yes | yes |
| Scripts allowed, shared code, strict locks, size | no | no | yes | yes |
| See members and the versions list | one session | yes | yes | yes |
| See every session, history, activity | no | yes | yes | yes |
| Notes on people | its own, for its session | yes | yes | yes |
| Export, versions saved or restored, branches, import, close, trash | no | no | yes | yes |
| Server limits | no | see them | change them | and reset them |
| Accounts and a new admin key | no | no | no | yes |

In the game, the host and the session's admins rename their session from the EEM panel as before. A join code still
opens its one session to read, as before. Details:
[The server](../dev/server.md#who-can-do-what).

## Can I stop the server from filling the disk?

Yes, with a data cap, off by default: `maxDataMb` in the settings file, `--max-data-mb` or `EEM_MAX_DATA_MB`. Once the sessions take that much room, new sessions and new edits are refused; open ones can still be joined, read and exported, and making room (closing a session) lifts it. The trash does not count; it empties itself after 7 days.

In full: [The server](../dev/server.md).
