# Hosting and joining

<!-- ui-extra: OK -->

**Start hosting** in Eden is enough for friends on your network. For friends anywhere else, add the internet tunnel.

## Which setup do I need?

| I want to... | Use | Needs |
|---|---|---|
| Edit with friends on my network | **This PC (LAN)** | Nothing |
| Edit with friends elsewhere tonight | **This PC + internet tunnel** | Nothing on the router |
| Edit over a VPN we already share | **This PC (LAN)**, with the VPN address | Tailscale, ZeroTier or Radmin VPN on every PC |
| Keep the session up when I log off | **Another server** | A PC or VPS that stays on, Windows, Linux or Docker: [run a server](network.md#how-do-i-run-a-server-that-stays-on) |

## How do I host from this PC?

1. Open your mission in Eden. It becomes the session mission.
2. In the **Session** tab, open **Host a session** and pick a setup.
3. Pick **Public** (listed on this server) or **Private** (only people with your invite, and the server's admins). EEM remembers the choice.
4. Press **Start hosting**. The invite is copied.
5. Paste it to your friends.

While the session runs, the **Invite** card says which kind it is, and the host can switch it with **Make it private** or **Make it public**. The **Addresses and code** card copies one thing at a time: the code, **Same PC**, **LAN**, **Internet** or **IP:port**.

In the EEM app: **Play**, **Host**, pick the **Network**, then **Host and start Arma**.

Up to 8 members. Closing Arma ends the session; everyone keeps the mission on their PC.

## How do my friends join?

1. Open Eden on the session's terrain.
2. In the **Session** tab, open **Join a session**.
3. Press **Paste an invite…**, paste the line, then **OK**.

In the EEM app: **Play**, **Join**, paste into **Invite**, then **Join and start Arma**.

A player on another terrain is refused with the terrain's name, and its mod when it comes from one.

## My friends are on another network. Which fix?

| Fix | How | Works on Starlink or 4G |
|---|---|---|
| Internet tunnel | **This PC + internet tunnel** in Eden, or **Local + internet** in the app | Yes |
| VPN | Everyone joins one VPN network; share the host's VPN address | Yes |
| Port forward | Forward the server's TCP port to this PC. In the app, fill **Public address of this PC**, then pick **Open port** | No |

Starlink, most 4G and 5G boxes and many student homes cannot open a port.

## How does the tunnel work?

It is Cloudflare's free quick tunnel: a `wss://` address that works anywhere and changes at each start, so send a fresh invite each evening.

The app downloads and checks `cloudflared` the first time; the Eden panel cannot. If the panel says the tunnel is not installed, host once from the app with **Local + internet**.

## How do I use a shared server?

- In Eden: **Host a session**, **Another server**, **Server address…**, then **Start hosting**.
- In the app: **Settings**, **Network**, **Shared server**, then pick **Shared server** as the **Network** on **Play**.

Paste the address as you have it: `wss://name`, `https://name/` and `https://name/v1/health` are the same server. In Eden you type it once: the server card, the public list, joining and hosting all use the server you are connected to, and choosing an address connects to it.

<a id="password"></a>

## Should my session have a password?

Yes, whenever the server can be reached from the internet. The session code gets passed around; it is not a password.

| Session | Who finds it | Init and code |
|---|---|---|
| Public (the default) | Everyone on the server, in the list | Off by default |
| Private (**Private** in the Host card, or `host <title> private`) | Only people with the invite, and the server's admins | On by default |

A private session's invite holds its code, so a member who joined with it can pass it on. Removing someone changes the code: their old invite stops working, they are kept out for 24 hours, and everyone still in the session gets the new code ([People tab](panel.md#people-tab)).

Code from one member runs on every PC: see [Code sync](mission-files.md#code-sync).

In full: [The server](../dev/server.md).
