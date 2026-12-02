// EEM transport extension v1 — Windows 64-bit, zero dependencies.
// Implements extension/EEM_EXTENSION_SPEC.md (array-args callExtension):
//   connect(url, sessionId, clientId, name) -> "ok"   (url: ws://host[:port][/path] raw TCP,
//                                              or wss://host[:port][/path] via WinHTTP, TLS cert validated)
//   parseUrl(url)                           -> "<ws|wss>|host|port|path" or "bad" (debug)
//   poll(timeoutMs)                         -> JSON array of inbound frames ("[]" empty).
//                                              Never truncates: frames that fit are packed
//                                              whole; one that does not fit the output buffer
//                                              is delivered as {"kind":"ext.chunk",...} parts
//                                              (reassembled by fn_fragFeed) and popped only
//                                              after its LAST part was handed out.
//   send(jsonFrame)                         -> "ok" (queued, non-blocking)
//   resume(token)                           -> "ok" (token joins the replayed session.join on reconnect)
//   openConsole(view)                       -> "launcher" | "server" | "error:<reason>"
//                                              (opens the browser; URL built from the connect address only)
//   server.start([port])                    -> "starting|port|pid" | "already|port|pid" | "attached|port|pid|app|game|other"
//                                              | "error:<reason>" (no-free-port, ...); port = the port actually bound
//                                              runs bin\eem-server.exe as a child (Job Object, killed with the game);
//                                              one server per PC: see hosting.* and EEM_EXTENSION_SPEC.md "Hosting"
//   server.stop()                           -> "ok" | "not-running" | "error:not-owner|<owner>" (attached: detaches only)
//   server.status()                         -> "stopped|0|0|no" | "running|port|pid|healthy|starting[|attached:<owner>]" | "exited|port|pid|no|code"
//   server.token()                          -> the admin token of the server in use (own: %LOCALAPPDATA%\EEM\local-server.token;
//                                              attached: the owner's token file named in hosting.json)
//   tunnel.start() / tunnel.stop() / tunnel.status()   cloudflared quick tunnel to this game's server (pinned SHA-256)
//   hosting.read() / hosting.invite() / hosting.mode(mode,url) / hosting.session(id,code,title)   %LOCALAPPDATA%\EEM\hosting.json
//   server.addrs()                          -> "ip,ip": LAN IPv4 addresses to share
//   app.open()                              -> "app" | "download" | "error:rate-limited"
//   app.find()                              -> "app" | "none"   (read-only, launches nothing)
//                                              starts the NEWEST EEM.exe found (mod bin\\, Arma 3\\!Workshop\\*\\bin\\,
//                                              registry InstallDir, %LOCALAPPDATA%\\Programs\\EEM; the mod's own on a tie),
//                                              outside the game's process tree and job (startDetached: Steam
//                                              must not see it as part of Arma 3), or opens the download page
//                                              (one constant, kEemDownloadUrl)
//   export.start(sessionId)                 -> "ok|started" | "error:<reason>"   history archive -> %LOCALAPPDATA%\EEM\exports
//   export.status()                         -> "idle" | "running" | "done|<json>|<bytes>|<md>" | "error:<reason>"
//   export.open() / export.dir()            -> opens / returns that folder
//   report.bundle(dumps, settings, armaBuild, mods, versions) -> "ok|started" | "error:<reason>"
//                                              "Report a problem": a redacted zip of the Arma reports and EEM
//                                              logs in %LOCALAPPDATA%\EEM\reports (see the block "Report a problem")
//   report.status()                         -> "idle" | "running" | "done|<zip>|<bytes>|<entries>" | "error:<reason>"
//   report.open() / report.dir()            -> Explorer on the zip / the folder
//   report.redact(text)                     -> the text with secrets masked (test hook)
//   crash.pending() / crash.ack()           -> text of the "last session did not end cleanly" note / delete it
//   disconnect()                            -> "ok"
//   state()                                 -> "<up|down|stopped>|<queued frames>|<last reason>"
//                                              (truth about the SOCKET: connect() only starts the
//                                              worker and answers "ok" whether or not a server exists)
//   instance()                              -> "ent_<16 hex>", unique per game PROCESS (two Arma
//                                              instances on one PC must never share a clientId)
//   intent([profileName])                   -> the launch order for this Arma profile
//                                              (%LOCALAPPDATA%\EEM\intents\<profile>.json, default.json,
//                                              then legacy eem_launch.json; <=4096 bytes, a JSON object,
//                                              younger than 15 min) and DELETES it; "" if none
// Wire: RFC6455 WebSocket text frames (server speaks docs/PROTOCOL.md JSON).
// Traffic log: %TEMP%\EEM_traffic.log (SEND/RECV/INFO lines) for verification.
//
// Build (VS2022 x64 Native Tools prompt):
//   cl /nologo /LD /EHsc /O2 /std:c++17 eem_extension.cpp ws2_32.lib winhttp.lib /FeEEM_x64.dll
// Deploy: copy EEM_x64.dll next to arma3_x64.exe (game root, NOT inside @mod).

#define _WINSOCK_DEPRECATED_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <winsock2.h>
#include <ws2tcpip.h>
#include <winhttp.h>
#include <bcrypt.h>
#include <shlobj.h>
#include <knownfolders.h>
#include <exdisp.h>
#include <shldisp.h>
#include <shlguid.h>
#include <servprov.h>
#include <oleauto.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <functional>
#include <map>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
#pragma comment(lib, "uuid.lib")
#pragma comment(lib, "version.lib")
#pragma comment(lib, "user32.lib")

namespace eem {

// ---------------- SHA1 (B-sized public-domain style implementation) --------
static uint32_t rol(uint32_t v, int n) { return (v << n) | (v >> (32 - n)); }

static void sha1(const uint8_t *data, size_t len, uint8_t out[20]) {
    uint32_t h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE,
             h3 = 0x10325476, h4 = 0xC3D2E1F0;
    uint64_t bitlen = (uint64_t)len * 8;
    size_t newlen = len + 1;
    while (newlen % 64 != 56) newlen++;
    std::vector<uint8_t> msg(newlen + 8, 0);
    memcpy(msg.data(), data, len);
    msg[len] = 0x80;
    for (int i = 0; i < 8; i++) msg[newlen + i] = (uint8_t)(bitlen >> (56 - 8 * i));
    for (size_t off = 0; off < msg.size(); off += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; i++)
            w[i] = ((uint32_t)msg[off + 4 * i] << 24) |
                   ((uint32_t)msg[off + 4 * i + 1] << 16) |
                   ((uint32_t)msg[off + 4 * i + 2] << 8) |
                   ((uint32_t)msg[off + 4 * i + 3]);
        for (int i = 16; i < 80; i++) w[i] = rol(w[i-3] ^ w[i-8] ^ w[i-14] ^ w[i-16], 1);
        uint32_t a=h0,b=h1,c=h2,d=h3,e=h4;
        for (int i = 0; i < 80; i++) {
            uint32_t f, k;
            if (i < 20)      { f = (b & c) | ((~b) & d); k = 0x5A827999; }
            else if (i < 40) { f = b ^ c ^ d;            k = 0x6ED9EBA1; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; }
            else             { f = b ^ c ^ d;            k = 0xCA62C1D6; }
            uint32_t t = rol(a,5) + f + e + k + w[i];
            e=d; d=c; c=rol(b,30); b=a; a=t;
        }
        h0+=a; h1+=b; h2+=c; h3+=d; h4+=e;
    }
    uint32_t hs[5] = {h0,h1,h2,h3,h4};
    for (int i = 0; i < 5; i++) {
        out[4*i] = (uint8_t)(hs[i] >> 24); out[4*i+1] = (uint8_t)(hs[i] >> 16);
        out[4*i+2] = (uint8_t)(hs[i] >> 8); out[4*i+3] = (uint8_t)hs[i];
    }
}

static std::string base64(const uint8_t *data, size_t len) {
    static const char *AB = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string s;
    for (size_t i = 0; i < len; i += 3) {
        uint32_t n = (uint32_t)data[i] << 16;
        if (i + 1 < len) n |= (uint32_t)data[i+1] << 8;
        if (i + 2 < len) n |= data[i+2];
        s += AB[(n >> 18) & 63]; s += AB[(n >> 12) & 63];
        s += (i + 1 < len) ? AB[(n >> 6) & 63] : '=';
        s += (i + 2 < len) ? AB[n & 63] : '=';
    }
    return s;
}

// ---------------- tiny helpers ----------------------------------------------
static uint32_t xrnd() {
    static uint32_t s = 0;
    if (!s) s = GetTickCount() ^ (GetCurrentThreadId() * 2654435761u);
    s ^= s << 13; s ^= s >> 17; s ^= s << 5;
    return s;
}

static std::string jsonEscape(const std::string &in) {
    std::string o;
    for (char ch : in) {
        if (ch == '"') o += "\\\"";
        else if (ch == '\\') o += "\\\\";
        else if (ch == '\n') o += "\\n";
        else if (ch == '\r') o += "\\r";
        else if (ch == '\t') o += "\\t";
        else if ((unsigned char)ch < 0x20) { char b[8]; sprintf_s(b, "\\u%04x", (unsigned char)ch); o += b; }
        else o += ch;
    }
    return o;
}

// Frames carry the session password, the admin token, the resume token and join codes; the traffic
// log keeps the frame but never those values (EEM-S22).
static void logRedact(std::string &s) {
    static const char *keys[] = { "password", "adminToken", "resumeToken", "token", "code", "ticket" };
    const bool errorFrame = s.find("\"kind\":\"error\"") != std::string::npos;
    for (const char *k : keys) {
        if (errorFrame && strcmp(k, "code") == 0) continue;   // an error code is not a secret
        const std::string pat = std::string("\"") + k + "\"";
        size_t at = 0;
        while ((at = s.find(pat, at)) != std::string::npos) {
            size_t v = at + pat.size();
            while (v < s.size() && s[v] == ' ') v++;
            if (v >= s.size() || s[v] != ':') { at = v; continue; }
            v++;
            while (v < s.size() && s[v] == ' ') v++;
            if (v >= s.size() || s[v] != '"') { at = v; continue; }
            v++;
            size_t e = v;
            while (e < s.size() && s[e] != '"') { if (s[e] == '\\' && e + 1 < s.size()) e++; e++; }
            if (e > v) s.replace(v, e - v, "***");
            at = v + 3;
        }
    }
}
static FILE *g_log = nullptr;
static std::mutex g_logMu;
static const long LOG_ROTATE_BYTES = 10L * 1024 * 1024;
static void logLine(const char *kind, const std::string &msg) {
    std::lock_guard<std::mutex> lk(g_logMu);
    char tmp[MAX_PATH] = {0};
    GetTempPathA(MAX_PATH, tmp);
    const std::string p = std::string(tmp) + "EEM_traffic.log";
    if (!g_log) {
        g_log = fopen(p.c_str(), "a");
        if (!g_log) return;
    }
    // Bounded: one line per inbound frame, so a chatty server could otherwise fill the disk.
    if (ftell(g_log) > LOG_ROTATE_BYTES) {
        fclose(g_log);
        const std::string old = p + ".1";
        MoveFileExA(p.c_str(), old.c_str(), MOVEFILE_REPLACE_EXISTING);
        g_log = fopen(p.c_str(), "a");
        if (!g_log) return;
    }
    // One line per frame: strip CR/LF from payload.
    std::string one;
    for (char c : msg) { if (c != '\r' && c != '\n') one += c; }
    logRedact(one);
    if (one.size() > 2000) one = one.substr(0, 2000) + "...[truncated]";
    fprintf(g_log, "%s %s\n", kind, one.c_str());
    fflush(g_log);
}

// ---------------- global session state ---------------------------------------
struct Config {
    std::string host, port = "80", path = "/";
    bool tls = false;
    std::string sessionId, clientId, name;
};

static std::mutex g_mu;
static Config g_cfg;
static std::deque<std::string> g_inbox;   // server -> SQF (JSON object strings)
static std::deque<std::string> g_outbox;  // SQF -> server
// Enqueue time of each g_outbox entry (same order): a ui.open frame that sat
// there for more than 5 s (server down) is stale - the person has long since
// closed the panel - and is dropped at flush instead of opening lobbies late.
static std::deque<std::chrono::steady_clock::time_point> g_outboxT;
// Per-client secret the server issued (session.state.you.resumeToken). SQF hands
// it down with "resume"; it is spliced into the replayed join on RECONNECT,
// because the join SQF sent first predates the token and the server refuses a
// rejoin of a known clientId without it. Cleared by connect().
static std::string g_resumeToken;
static size_t g_inboxBytes = 0;           // bytes held in g_inbox (bounded)
// The last session.join / session.list SQF sent: replayed on every RECONNECT so
// the server gets the same identity (clientId, caps, code, since) it got the
// first time. The worker no longer invents a join of its own with an empty
// sessionId - in listen mode that made the server answer unknown-session.
static std::string g_joinFrame;
// Chunked delivery of ONE oversized inbound frame (front of g_inbox).
static std::vector<size_t> g_ckEnds;      // end offset of every chunk of the front frame
static size_t g_ckIdx = 0;                // next chunk to hand out
static unsigned g_ckSeq = 0;              // id of the frame being chunked
static const size_t kMaxInboxBytes = 32u * 1024u * 1024u;
static std::atomic<bool> g_run{false};
static std::atomic<bool> g_workerAlive{false};
// Generation of the current worker: connect() bumps it, so a worker that outlived
// the 2 s join (blocked in a slow TCP connect) retires itself instead of running
// beside its replacement.
static std::atomic<unsigned> g_gen{0};
static std::atomic<bool> g_wsUp{false};
static std::string g_lastErr;  // guarded by g_mu
static std::atomic<bool> g_wsa{false};

static void pushInbox(const std::string &s) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (g_inbox.size() < 2000 && g_inboxBytes + s.size() <= kMaxInboxBytes) {
        g_inbox.push_back(s);
        g_inboxBytes += s.size();
    } else {
        // Never a silent drop: the traffic log is the offline evidence.
        logLine("DROP", "inbox full, inbound frame dropped bytes=" + std::to_string(s.size()));
    }
}
static bool isJoinFrame(const std::string &f) {
    if (f.size() > 8192) return false;
    return f.find("\"kind\":\"session.join\"") != std::string::npos ||
           f.find("\"kind\":\"session.list\"") != std::string::npos;
}
// "kind" of a JSON frame, for the DROP lines (never the frame itself: it may hold a password).
static std::string frameKind(const std::string &f) {
    size_t a = f.find("\"kind\":\"");
    if (a == std::string::npos) return "?";
    a += 8;
    size_t b = f.find('"', a);
    if (b == std::string::npos || b - a > 40) return "?";
    return f.substr(a, b - a);
}
static bool pushOutbox(const std::string &s) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (isJoinFrame(s)) g_joinFrame = s;
    if (g_outbox.size() < 1000) {
        g_outbox.push_back(s);
        g_outboxT.push_back(std::chrono::steady_clock::now());
        return true;
    }
    logLine("DROP", "outbox full (1000), frame kind=" + frameKind(s) + " bytes=" + std::to_string(s.size()) + " dropped");
    return false;
}
// A request that sat in the outbox while the server was unreachable is stale: its caller gave up
// long ago, and replaying it created a session minutes after the click (AGENTS.md 4.21).
// ui.open/ui.query: 5 s; session.create/session.join: 10 s.
static bool isStaleUiOpen(const std::string &f, std::chrono::steady_clock::time_point t) {
    if (f.size() > 8192) return false;
    auto age = std::chrono::steady_clock::now() - t;
    if (f.find("\"kind\":\"ui.open\"") != std::string::npos || f.find("\"kind\":\"ui.query\"") != std::string::npos)
        return age > std::chrono::seconds(5);
    if (f.find("\"kind\":\"session.create\"") != std::string::npos || f.find("\"kind\":\"session.join\"") != std::string::npos)
        return age > std::chrono::seconds(10);
    return false;
}
static void setErr(const std::string &e) { std::lock_guard<std::mutex> lk(g_mu); g_lastErr = e; }
// The join to replay, with the resume token spliced in when the frame has none.
static std::string withResumeToken(const std::string &frame, const std::string &tok) {
    if (tok.empty() || frame.empty() || frame[0] != '{') return frame;
    if (frame.find("\"resumeToken\"") != std::string::npos) return frame;
    if (frame.find("\"kind\":\"session.join\"") == std::string::npos) return frame;
    return "{\"resumeToken\":\"" + jsonEscape(tok) + "\"," + frame.substr(1);
}

static std::string trimQ(const std::string &s) {
    size_t a = 0, b = s.size();
    while (a < b && (s[a] == ' ' || s[a] == '\t' || s[a] == '"' || s[a] == '\'')) a++;
    while (b > a && (s[b-1] == ' ' || s[b-1] == '\t' || s[b-1] == '"' || s[b-1] == '\'')) b--;
    return s.substr(a, b - a);
}

static bool parseUrl(const std::string &urlIn, Config &c) {
    // ws:// or wss://host[:port][/path]. Wrapping quotes and whitespace are trimmed: Arma passes
    // array arguments decorated.
    std::string url = trimQ(urlIn);
    const std::string pre = "ws://", pres = "wss://";
    std::string rest;
    c.tls = false;
    if (url.compare(0, pres.size(), pres) == 0) { c.tls = true; rest = url.substr(pres.size()); }
    else if (url.compare(0, pre.size(), pre) == 0) rest = url.substr(pre.size());
    else return false;
    size_t slash = rest.find('/');
    std::string hp = (slash == std::string::npos) ? rest : rest.substr(0, slash);
    c.path = (slash == std::string::npos) ? "/" : rest.substr(slash);
    std::string defPort = c.tls ? "443" : "80";
    size_t colon = hp.find(':');
    if (colon == std::string::npos) { c.host = hp; c.port = defPort; }
    else { c.host = hp.substr(0, colon); c.port = hp.substr(colon + 1); }
    for (char ch : c.port) if (ch < '0' || ch > '9') return false;
    if (c.port.size() > 5 || (!c.port.empty() && atoi(c.port.c_str()) > 65535)) return false;
    for (char ch : c.host) if ((unsigned char)ch <= 32 || ch == '"' || ch == '\\') return false;
    return !c.host.empty() && !c.port.empty();
}

// ---------------- socket helpers ---------------------------------------------
static bool sendAll(SOCKET s, const char *buf, int len) {
    int sent = 0;
    while (sent < len) {
        int n = send(s, buf + sent, len - sent, 0);
        if (n <= 0) return false;
        sent += n;
    }
    return true;
}

// recv exactly len bytes; false on error, or as soon as runFlag (g_run: true = keep running) clears.
static bool recvAll(SOCKET s, char *buf, int len, const std::atomic<bool> &runFlag) {
    int got = 0;
    while (got < len) {
        if (!runFlag.load()) return false;
        fd_set rf; FD_ZERO(&rf); FD_SET(s, &rf);
        timeval tv{0, 250000};
        int r = select(0, &rf, nullptr, nullptr, &tv);
        if (r < 0) { char b[64]; sprintf_s(b, "recvAll: select failed wsa=%d", WSAGetLastError()); logLine("DBG", b); return false; }
        if (r == 0) continue;
        int n = recv(s, buf + got, len - got, 0);
        if (n <= 0) { char b[64]; sprintf_s(b, "recvAll: recv=%d wsa=%d", n, WSAGetLastError()); logLine("DBG", b); return false; }
        got += n;
    }
    return true;
}

static bool wsSendText(SOCKET s, const std::string &payload) {
    uint32_t mask = xrnd();
    uint64_t len = payload.size();
    std::string hdr;
    hdr += (char)0x81;
    if (len < 126) hdr += (char)(0x80 | len);
    else if (len < 65536) {
        hdr += (char)(0x80 | 126);
        hdr += (char)((len >> 8) & 0xFF); hdr += (char)(len & 0xFF);
    } else {
        hdr += (char)(0x80 | 127);
        for (int i = 7; i >= 0; i--) hdr += (char)((len >> (8 * i)) & 0xFF);
    }
    hdr += (char)(mask & 0xFF); hdr += (char)((mask >> 8) & 0xFF);
    hdr += (char)((mask >> 16) & 0xFF); hdr += (char)((mask >> 24) & 0xFF);
    if (!sendAll(s, hdr.data(), (int)hdr.size())) return false;
    std::string masked = payload;
    for (size_t i = 0; i < masked.size(); i++)
        masked[i] ^= ((char*)&mask)[i % 4];
    return sendAll(s, masked.data(), (int)masked.size());
}

// Receive one logical TEXT message (handles fragmentation + ping/pong).
// Returns false on close/error/stop.
static bool wsRecvText(SOCKET s, std::string &out, const std::atomic<bool> &runFlag) {
    out.clear();
    for (;;) {
        uint8_t h[2];
        if (!recvAll(s, (char*)h, 2, runFlag)) return false;
        uint8_t opcode = h[0] & 0x0F;
        bool masked = (h[1] & 0x80) != 0;
        uint64_t len = h[1] & 0x7F;
        if (len == 126) {
            uint8_t e[2];
            if (!recvAll(s, (char*)e, 2, runFlag)) return false;
            len = ((uint64_t)e[0] << 8) | e[1];
        } else if (len == 127) {
            uint8_t e[8];
            if (!recvAll(s, (char*)e, 8, runFlag)) return false;
            len = 0;
            for (int i = 0; i < 8; i++) len = (len << 8) | e[i];
        }
        if (len > 8 * 1024 * 1024) return false;
        // RFC 6455 5.5: control frames are final and carry <= 125 bytes.
        if ((opcode & 0x8) && (len > 125 || !(h[0] & 0x80))) return false;
        // The 8 MiB cap is on the whole message, not per frame: a server sending endless
        // non-final fragments would otherwise grow `out` until bad_alloc aborts the game (EEM-S20).
        if ((opcode == 0x1 || opcode == 0x0) && out.size() + (size_t)len > 8u * 1024 * 1024) return false;
        uint8_t mask[4] = {0,0,0,0};
        if (masked && !recvAll(s, (char*)mask, 4, runFlag)) return false;
        std::string chunk;
        chunk.resize((size_t)len);
        if (len && !recvAll(s, chunk.data(), (int)len, runFlag)) return false;
        if (masked) for (size_t i = 0; i < chunk.size(); i++) chunk[i] ^= mask[i % 4];
        if (opcode == 0x8) return false;              // close
        if (opcode == 0x9) {                          // ping -> pong (MASKED: RFC6455 §5.3, client frames must mask)
            uint32_t pm = xrnd();
            std::string pong;
            pong += (char)0x8A;
            if (chunk.size() < 126) pong += (char)(0x80 | chunk.size());
            else { pong += (char)(0x80 | 126); pong += (char)((chunk.size() >> 8) & 0xFF); pong += (char)(chunk.size() & 0xFF); }
            pong += (char)(pm & 0xFF); pong += (char)((pm >> 8) & 0xFF);
            pong += (char)((pm >> 16) & 0xFF); pong += (char)((pm >> 24) & 0xFF);
            for (size_t i = 0; i < chunk.size(); i++) chunk[i] ^= ((char*)&pm)[i % 4];
            pong += chunk;
            sendAll(s, pong.data(), (int)pong.size());
            // Return when no data message is half-received: the caller must get back to its
            // outbox flush, or outbound frames wait behind an idle socket.
            if (out.empty()) return true;
            continue;
        }
        if (opcode == 0xA) { if (out.empty()) return true; continue; }   // pong
        if (opcode == 0x1 || opcode == 0x0) {
            out += chunk;
            if (h[0] & 0x80) return true;             // FIN
            continue;
        }
        // binary/unknown: skip
    }
}

// ---------------- wss:// transport (WinHTTP WebSocket, TLS validated) --------
// A reader thread blocks in WinHttpWebSocketReceive and queues whole text
// messages; the worker polls that queue, so the worker loop is transport-neutral.
struct TlsConn {
    HINTERNET hSes = nullptr, hCon = nullptr, hReq = nullptr, hWs = nullptr;
    std::mutex mu;
    std::condition_variable cv;
    std::deque<std::string> q;
    bool closed = false;
    std::thread reader;
};

static std::wstring widen(const std::string &s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
    std::wstring w((size_t)n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), &w[0], n);
    return w;
}

static void tlsReader(TlsConn *c) {
    std::string acc;
    std::vector<char> buf(65536);
    for (;;) {
        DWORD got = 0; WINHTTP_WEB_SOCKET_BUFFER_TYPE bt;
        DWORD rc = WinHttpWebSocketReceive(c->hWs, buf.data(), (DWORD)buf.size(), &got, &bt);
        if (rc != NO_ERROR) break;
        if (bt == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) break;
        if (bt == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE || bt == WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE) {
            acc.append(buf.data(), got);
            if (acc.size() > 8u * 1024 * 1024) break;
            if (bt == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) {
                { std::lock_guard<std::mutex> lk(c->mu); c->q.push_back(std::move(acc)); }
                acc.clear();
                c->cv.notify_all();
            }
        } else {
            acc.clear();   // binary: skipped, like the ws:// path
        }
    }
    { std::lock_guard<std::mutex> lk(c->mu); c->closed = true; }
    c->cv.notify_all();
}

static void tlsClose(TlsConn *c) {
    if (!c) return;
    if (c->hWs) WinHttpWebSocketClose(c->hWs, WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS, nullptr, 0);
    if (c->hWs) { WinHttpCloseHandle(c->hWs); c->hWs = nullptr; }
    if (c->hReq) { WinHttpCloseHandle(c->hReq); c->hReq = nullptr; }
    if (c->hCon) { WinHttpCloseHandle(c->hCon); c->hCon = nullptr; }
    if (c->hSes) { WinHttpCloseHandle(c->hSes); c->hSes = nullptr; }
    if (c->reader.joinable()) c->reader.join();
    delete c;
}

static std::string winErr(const char *what, DWORD e) {
    std::string r = what;
    switch (e) {
        case ERROR_WINHTTP_SECURE_FAILURE: r += ": TLS certificate or handshake rejected"; break;
        case ERROR_WINHTTP_CANNOT_CONNECT: r += ": cannot connect"; break;
        case ERROR_WINHTTP_NAME_NOT_RESOLVED: r += ": host name not found"; break;
        case ERROR_WINHTTP_TIMEOUT: r += ": timed out"; break;
        default: r += ": winhttp error " + std::to_string((unsigned long)e); break;
    }
    return r;
}

// Opens the TLS WebSocket. On failure returns nullptr and fills err.
static TlsConn *tlsOpen(const Config &cfg, std::string &err) {
    TlsConn *c = new TlsConn();
    c->hSes = WinHttpOpen(L"EEM/1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!c->hSes) { err = winErr("wss open", GetLastError()); delete c; return nullptr; }
    WinHttpSetTimeouts(c->hSes, 10000, 10000, 10000, 10000);
    c->hCon = WinHttpConnect(c->hSes, widen(cfg.host).c_str(), (INTERNET_PORT)atoi(cfg.port.c_str()), 0);
    if (!c->hCon) { err = winErr("wss connect", GetLastError()); tlsClose(c); return nullptr; }
    c->hReq = WinHttpOpenRequest(c->hCon, L"GET", widen(cfg.path).c_str(), nullptr, WINHTTP_NO_REFERER,
                                 WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
    if (!c->hReq) { err = winErr("wss request", GetLastError()); tlsClose(c); return nullptr; }
    // Certificate validation stays ON: no SECURITY_FLAG_IGNORE_* is ever set.
    if (!WinHttpSetOption(c->hReq, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0)) {
        err = winErr("wss upgrade option", GetLastError()); tlsClose(c); return nullptr; }
    if (!WinHttpSendRequest(c->hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(c->hReq, nullptr)) {
        err = winErr("wss handshake", GetLastError()); tlsClose(c); return nullptr; }
    DWORD status = 0, sl = sizeof(status);
    WinHttpQueryHeaders(c->hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &sl, WINHTTP_NO_HEADER_INDEX);
    if (status != 101) { err = "wss handshake refused (http " + std::to_string((unsigned long)status) + ")"; tlsClose(c); return nullptr; }
    c->hWs = WinHttpWebSocketCompleteUpgrade(c->hReq, 0);
    if (!c->hWs) { err = winErr("wss complete upgrade", GetLastError()); tlsClose(c); return nullptr; }
    WinHttpCloseHandle(c->hReq); c->hReq = nullptr;
    DWORD ka = 25000;
    WinHttpSetOption(c->hWs, WINHTTP_OPTION_WEB_SOCKET_KEEPALIVE_INTERVAL, &ka, sizeof(ka));
    c->reader = std::thread(tlsReader, c);
    return c;
}

static bool tlsSend(TlsConn *c, const std::string &payload) {
    return WinHttpWebSocketSend(c->hWs, WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
        (PVOID)payload.data(), (DWORD)payload.size()) == NO_ERROR;
}

// 1 = message in out, 0 = timeout, -1 = closed
static int tlsRecv(TlsConn *c, std::string &out, int waitMs) {
    std::unique_lock<std::mutex> lk(c->mu);
    if (c->q.empty() && !c->closed) c->cv.wait_for(lk, std::chrono::milliseconds(waitMs));
    if (!c->q.empty()) { out = std::move(c->q.front()); c->q.pop_front(); return 1; }
    return c->closed ? -1 : 0;
}

static std::mutex g_workerMu;   // held for the whole life of a worker: one socket at a time
// ============================================================================
// Mission files - docs/PROTOCOL.md "Mission files"
// ============================================================================
// The extension is the component that touches the disk: it binds ONE saved mission folder, watches it
// (every 2 s: mtime + size, then SHA-256 once a change has been stable for two scans), uploads local
// changes, writes remote ones atomically, and never destroys local work (a local file that differs from
// the last synced version is copied to <folder>\.eem-backup\<stamp>\ before it is replaced, and a
// remote delete MOVES the file there). mission.sqm (and *.sqm, *.bak, *.biedi) is never read, written or
// sent. SQF only gets short `mfile.note` frames through poll; the transfers never go through SQF.
//
// Threads: the socket worker hands every inbound `mfile.*` frame to mfPushFrame (it never reaches the
// SQF inbox); one mfile thread owns all the state below; RVExtensionArgs only queues commands and reads
// a status string, so a slow hash or a large write can never stall the game thread.

struct Jv {
    enum T { Null, Bool, Num, Str, Arr, Obj } t = Null;
    bool b = false; double n = 0; std::string s;
    std::vector<Jv> a; std::vector<std::pair<std::string, Jv>> o;
    const Jv *get(const char *k) const { if (t != Obj) return nullptr; for (auto &p : o) if (p.first == k) return &p.second; return nullptr; }
    std::string str(const char *k) const { const Jv *v = get(k); return v && v->t == Str ? v->s : std::string(); }
    long long num(const char *k, long long d) const { const Jv *v = get(k); return v && v->t == Num ? (long long)v->n : d; }
    bool flag(const char *k) const { const Jv *v = get(k); return v && v->t == Bool && v->b; }
};
struct JParser {
    const std::string &s; size_t i = 0; int depth = 0; size_t nodes = 0; bool bad = false;
    explicit JParser(const std::string &x) : s(x) {}
    void ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }
    static void utf8(std::string &o, unsigned cp) {
        if (cp < 0x80) o += (char)cp;
        else if (cp < 0x800) { o += (char)(0xC0 | (cp >> 6)); o += (char)(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { o += (char)(0xE0 | (cp >> 12)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
        else { o += (char)(0xF0 | (cp >> 18)); o += (char)(0x80 | ((cp >> 12) & 0x3F)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
    }
    bool hex4(unsigned &v) {
        if (i + 4 > s.size()) return false;
        v = 0;
        for (int k = 0; k < 4; k++) { char c = s[i++]; v <<= 4;
            if (c >= '0' && c <= '9') v |= c - '0'; else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10; else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10; else return false; }
        return true;
    }
    bool string(std::string &o) {
        if (i >= s.size() || s[i] != '"') return false;
        i++;
        while (i < s.size()) {
            char c = s[i++];
            if (c == '"') return true;
            if (c != '\\') { o += c; continue; }
            if (i >= s.size()) return false;
            char e = s[i++];
            switch (e) {
                case '"': o += '"'; break; case '\\': o += '\\'; break; case '/': o += '/'; break;
                case 'b': o += '\b'; break; case 'f': o += '\f'; break; case 'n': o += '\n'; break;
                case 'r': o += '\r'; break; case 't': o += '\t'; break;
                case 'u': { unsigned v; if (!hex4(v)) return false;
                    if (v >= 0xD800 && v < 0xDC00 && i + 6 <= s.size() && s[i] == '\\' && s[i + 1] == 'u') { i += 2; unsigned w; if (!hex4(w)) return false; v = (w >= 0xDC00 && w < 0xE000) ? 0x10000 + ((v - 0xD800) << 10) + (w - 0xDC00) : 0xFFFD; }
                    utf8(o, v); break; }
                default: return false;
            }
        }
        return false;
    }
    bool value(Jv &v) {
        // Depth and node budget: a Jv is ~100 bytes, so an 8 MiB frame of "0," would otherwise
        // become ~400 MB of nodes (EEM-S21). No legitimate mfile frame comes near 200 000 values.
        if (++depth > 32 || ++nodes > 200000) { bad = true; return false; }
        ws();
        bool ok = false;
        if (i >= s.size()) ok = false;
        else if (s[i] == '{') {
            v.t = Jv::Obj; i++; ws();
            if (i < s.size() && s[i] == '}') { i++; ok = true; }
            else for (;;) {
                ws(); std::string k; if (!string(k)) break;
                ws(); if (i >= s.size() || s[i] != ':') break; i++;
                Jv c; if (!value(c)) break;
                v.o.emplace_back(std::move(k), std::move(c));
                ws(); if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == '}') { i++; ok = true; }
                break;
            }
        } else if (s[i] == '[') {
            v.t = Jv::Arr; i++; ws();
            if (i < s.size() && s[i] == ']') { i++; ok = true; }
            else for (;;) {
                Jv c; if (!value(c)) break;
                v.a.push_back(std::move(c));
                ws(); if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == ']') { i++; ok = true; }
                break;
            }
        } else if (s[i] == '"') { v.t = Jv::Str; ok = string(v.s); }
        else if (s.compare(i, 4, "true") == 0) { v.t = Jv::Bool; v.b = true; i += 4; ok = true; }
        else if (s.compare(i, 5, "false") == 0) { v.t = Jv::Bool; i += 5; ok = true; }
        else if (s.compare(i, 4, "null") == 0) { i += 4; ok = true; }
        else {
            size_t st = i;
            while (i < s.size() && (strchr("+-0123456789.eE", s[i]) != nullptr)) i++;
            if (i > st) { v.t = Jv::Num; v.n = atof(s.substr(st, i - st).c_str()); ok = true; }
        }
        depth--;
        return ok;
    }
};
static bool jparse(const std::string &s, Jv &out) { JParser p(s); return p.value(out) && !p.bad; }

static bool b64decode(const std::string &in, std::string &out) {
    static int T[256]; static bool init = false;
    if (!init) { for (int k = 0; k < 256; k++) T[k] = -1; const char *A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; for (int k = 0; k < 64; k++) T[(unsigned char)A[k]] = k; init = true; }
    out.clear(); out.reserve(in.size() * 3 / 4);
    uint32_t acc = 0; int bits = 0;
    for (char c : in) {
        if (c == '=') break;
        int v = T[(unsigned char)c];
        if (v < 0) return false;
        acc = (acc << 6) | (uint32_t)v; bits += 6;
        if (bits >= 8) { bits -= 8; out += (char)((acc >> bits) & 0xFF); }
    }
    return true;
}

// SHA-256 through Windows CNG (bcrypt.lib): no third-party code.
static std::string sha256hex(const std::string &data) {
    static BCRYPT_ALG_HANDLE alg = nullptr;
    static std::mutex m;
    std::lock_guard<std::mutex> lk(m);
    if (!alg && BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) { alg = nullptr; return ""; }
    BCRYPT_HASH_HANDLE h = nullptr;
    if (BCryptCreateHash(alg, &h, nullptr, 0, nullptr, 0, 0) != 0) return "";
    size_t off = 0;
    while (off < data.size()) {
        ULONG n = (ULONG)std::min<size_t>(data.size() - off, 1u << 30);
        BCryptHashData(h, (PUCHAR)data.data() + off, n, 0);
        off += n;
    }
    UCHAR d[32];
    BCryptFinishHash(h, d, 32, 0);
    BCryptDestroyHash(h);
    static const char *H = "0123456789abcdef";
    std::string o;
    for (int k = 0; k < 32; k++) { o += H[d[k] >> 4]; o += H[d[k] & 15]; }
    return o;
}

static std::string narrow(const std::wstring &w) {
    if (w.empty()) return "";
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    std::string s((size_t)n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), &s[0], n, nullptr, nullptr);
    return s;
}
static std::string lowerA(std::string s) { for (auto &c : s) if (c >= 'A' && c <= 'Z') c = (char)(c + 32); return s; }

// The path rules: same order and same error codes as validatePath in server/src/mfiles.ts.
// Vectors: tests/mfile_paths.json (server test + extension/mfile_selftest.py).
static long long epochMsNow() { return (long long)std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
struct MfPath { std::string err, detail, key, ext; bool code = false, mergeable = false; };
static MfPath mfValidatePath(const std::string &p) {
    MfPath r;
    auto bad = [&](const char *e, const char *d) { r.err = e; r.detail = d; return r; };
    if (p.empty()) return bad("mfile-bad-path", "empty");
    if (p.size() > 200) return bad("mfile-bad-path", "longer than 200");
    if (p.find('\\') != std::string::npos) return bad("mfile-bad-path", "backslash");
    if (p[0] == '/') return bad("mfile-bad-path", "absolute");
    std::vector<std::string> segs;
    { size_t a = 0; for (;;) { size_t b = p.find('/', a); segs.push_back(p.substr(a, b == std::string::npos ? std::string::npos : b - a)); if (b == std::string::npos) break; a = b + 1; } }
    if (segs.size() > 8) return bad("mfile-bad-path", "more than 8 segments");
    static const char *RES[] = { "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
                                 "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9" };
    for (const auto &s : segs) {
        if (s.empty()) return bad("mfile-bad-path", "empty segment");
        for (unsigned char c : s) {
            bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == ' ' || c == '_' || c == '.' || c == '-';
            if (!ok) return bad("mfile-bad-path", "character outside [A-Za-z0-9 _.-]");
        }
        if (s[0] == '.' || s[0] == ' ') return bad("mfile-bad-path", "segment starts with . or space");
        if (s.back() == '.' || s.back() == ' ') return bad("mfile-bad-path", "segment ends with . or space");
        std::string stem = lowerA(s.substr(0, s.find('.')));
        for (const char *x : RES) if (stem == x) return bad("mfile-bad-path", "reserved device name");
    }
    const std::string &name = segs.back();
    size_t dot = name.rfind('.');
    if (dot == std::string::npos || dot == 0) return bad("mfile-bad-ext", "no extension");
    std::string ext = lowerA(name.substr(dot + 1));
    // The one .sqm EEM syncs: the reference copy of a complete member's mission.sqm, in a folder Eden
    // never loads; whole-file, never merged (server: REFERENCE_KEY in mfiles.ts).
    if (lowerA(p) == "eem_reference/mission_reference.sqm") { r.key = lowerA(p); r.ext = ext; r.code = false; r.mergeable = false; return r; }
    if (ext == "sqm" || ext == "bak" || ext == "biedi") return bad("mfile-excluded", "never synced (Eden owns it)");
    static const char *CODE[] = { "sqf", "sqs", "fsm", "ext", "hpp", "h", "cpp", "inc", "cfg", "sqfc" };
    static const char *TEXT[] = { "xml", "txt", "csv", "json", "html" };
    static const char *MEDIA[] = { "paa", "jpg", "jpeg", "png", "ogg", "wss", "wav", "rtm" };
    bool code = false, text = false, media = false;
    for (const char *x : CODE) if (ext == x) code = true;
    for (const char *x : TEXT) if (ext == x) text = true;
    for (const char *x : MEDIA) if (ext == x) media = true;
    if (!code && !text && !media) return bad("mfile-bad-ext", "not a mission file type EEM syncs");
    r.key = lowerA(p); r.ext = ext; r.code = code; r.mergeable = (code && ext != "sqfc") || text;
    return r;
}

static const size_t kMfChunk = 128u * 1024u;
static const size_t kMfMaxFile = 8u * 1024u * 1024u;

struct MfRemote { std::string path, sha, by, conflictWith; long long size = 0, rev = 0; bool deleted = false, conflicted = false, code = false; };
struct MfLocal { std::string path, sha; uint64_t mtime = 0, size = 0; int seen = 0; bool present = true; int missing = 0; };
struct MfUp { std::string key, path, sha, base, data; size_t n = 0, next = 0; std::chrono::steady_clock::time_point at; bool del = false; };
struct MfDown { std::string key, path, sha, data; size_t n = 1, next = 0; bool force = false; std::chrono::steady_clock::time_point at; };

static std::mutex g_mfQMu;                      // guards the three queues below and g_mfStatus
static std::deque<std::string> g_mfFrames;      // inbound mfile.* frames (socket worker -> mfile thread)
static size_t g_mfFrameBytes = 0;               // bytes held in g_mfFrames (bounded: EEM-S21)
static std::deque<std::vector<std::string>> g_mfCmds;   // commands (game thread -> mfile thread)
static std::string g_mfStatus = "off|0|0|0|-|-|0|0|-|0";
static std::condition_variable g_mfCv;
static std::atomic<bool> g_mfStarted{false};
static std::atomic<bool> g_mfEnabled{true};

// ---- state owned by the mfile thread ----
static std::wstring m_folder;                   // bound folder, no trailing backslash ('' = unbound)
static std::string m_name, m_world, m_profile, m_rawPath, m_bindDetail;
static bool m_isHost = false;
static bool m_bindAsked = false;
static std::string m_sid, m_branch;             // from the last manifest
static bool m_haveManifest = false, m_allowCode = false, m_missionSet = false;
static std::string m_srvName, m_srvWorld;
static std::string m_sessName;                  // the session's mission name (session.state.missionFile), from mfile.bind
static std::string m_refBy;                     // author of the reference copy (eem_reference/mission_reference.sqm)
static std::string m_refSha;
static long long m_refAt = 0;                   // server time (epoch ms) of the reference copy's version
static std::chrono::steady_clock::time_point m_refSeen;  // when this PC first saw that version
static std::string g_mfRefBy, g_mfRefSha;       // copies of the three above for mfile.refinfo (guarded by g_mfQMu)
static long long g_mfRefAt = 0;
static std::chrono::steady_clock::time_point g_mfRefSeen;
static bool m_missionLocked = false, m_missionSent = false;
static std::map<std::string, MfRemote> m_remote;
static std::map<std::string, std::string> m_idx;   // key -> sha last synced for this folder
static std::string m_idxSid, m_idxBranch;
static std::map<std::string, MfLocal> m_scan;
static std::map<std::string, std::string> m_refused;   // key -> sha refused by the server (no retry until it changes)
static std::deque<std::string> m_upQ;           // keys to upload
static std::deque<std::pair<std::string, bool>> m_downQ;   // (key, force)
static MfUp m_up; static bool m_upBusy = false;
static MfDown m_down; static bool m_downBusy = false;
static int m_written = 0, m_backups = 0;
static std::string m_lastNote;
static std::chrono::steady_clock::time_point m_lastScan;

static void mfNote(const std::string &action, const std::string &path, const std::string &by, const std::string &reason) {
    std::string f = "{\"v\":1,\"kind\":\"mfile.note\",\"action\":\"" + jsonEscape(action) + "\",\"path\":\"" + jsonEscape(path) +
        "\",\"by\":\"" + jsonEscape(by) + "\",\"reason\":\"" + jsonEscape(reason) + "\"}";
    logLine("MFILE", action + " " + path + (by.empty() ? "" : " by " + by) + (reason.empty() ? "" : " (" + reason + ")"));
    m_lastNote = action + " " + path;
    pushInbox(f);
}

static std::wstring mfAbs(const std::string &rel) {
    std::wstring w = m_folder + L"\\" + widen(rel);
    for (auto &c : w) if (c == L'/') c = L'\\';
    return w;
}
static bool isReparse(const std::wstring &p) {
    DWORD a = GetFileAttributesW(p.c_str());
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_REPARSE_POINT);
}
static bool ieqW(const std::wstring &a, const std::wstring &b) { return CompareStringOrdinal(a.c_str(), (int)a.size(), b.c_str(), (int)b.size(), TRUE) == CSTR_EQUAL; }

// Containment: the canonical path must stay under the bound folder, and no existing component may be a
// reparse point (junction / symlink) that would send a write elsewhere.
static bool mfContained(const std::string &rel, std::wstring &abs, std::string &why) {
    MfPath v = mfValidatePath(rel);
    if (!v.err.empty()) { why = v.err; return false; }
    if (m_folder.empty()) { why = "not bound"; return false; }
    abs = mfAbs(rel);
    wchar_t full[1024]; DWORD n = GetFullPathNameW(abs.c_str(), 1024, full, nullptr);
    if (n == 0 || n >= 1024) { why = "path too long"; return false; }
    std::wstring f(full, n);
    if (!ieqW(f, abs) || f.size() <= m_folder.size() + 1 || !ieqW(f.substr(0, m_folder.size() + 1), m_folder + L"\\")) { why = "outside the mission folder"; return false; }
    if (isReparse(m_folder)) { why = "mission folder is a reparse point"; return false; }
    std::wstring cur = m_folder;
    std::string r2 = rel;
    size_t a = 0;
    for (;;) {
        size_t b = r2.find('/', a);
        cur += L"\\" + widen(r2.substr(a, b == std::string::npos ? std::string::npos : b - a));
        if (isReparse(cur)) { why = "reparse point inside the mission folder"; return false; }
        if (b == std::string::npos) break;
        a = b + 1;
    }
    return true;
}

static bool readAll(const std::wstring &p, std::string &out, uint64_t cap) {
    HANDLE h = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER sz; if (!GetFileSizeEx(h, &sz) || (uint64_t)sz.QuadPart > cap) { CloseHandle(h); return false; }
    out.resize((size_t)sz.QuadPart);
    DWORD got = 0; size_t off = 0; bool ok = true;
    while (off < out.size()) { DWORD want = (DWORD)std::min<size_t>(out.size() - off, 1u << 20); if (!ReadFile(h, &out[off], want, &got, nullptr) || got == 0) { ok = false; break; } off += got; }
    CloseHandle(h);
    return ok;
}

static std::string stampNow() {
    SYSTEMTIME t; GetLocalTime(&t);
    char b[32]; sprintf_s(b, "%04d%02d%02d-%02d%02d%02d", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    return b;
}
static bool mkdirsUnder(const std::wstring &dirAbs) {
    // dirAbs is under m_folder; create each missing component, refusing reparse points.
    if (dirAbs.size() <= m_folder.size()) return true;
    std::wstring rest = dirAbs.substr(m_folder.size() + 1), cur = m_folder;
    size_t a = 0;
    for (;;) {
        size_t b = rest.find(L'\\', a);
        cur += L"\\" + rest.substr(a, b == std::wstring::npos ? std::wstring::npos : b - a);
        DWORD at = GetFileAttributesW(cur.c_str());
        if (at == INVALID_FILE_ATTRIBUTES) { if (!CreateDirectoryW(cur.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) return false; }
        else if ((at & FILE_ATTRIBUTE_REPARSE_POINT) || !(at & FILE_ATTRIBUTE_DIRECTORY)) return false;
        if (b == std::wstring::npos) break;
        a = b + 1;
    }
    return true;
}
// Copy (keep=true) or move the local file into .eem-backup\<stamp>\<rel>.
static bool mfBackup(const std::string &rel, bool keep) {
    std::wstring src = mfAbs(rel);
    // One folder per backup (stamp + counter): two backups of one path in the same second must not
    // overwrite each other, or the older local version is lost (EEM-S24).
    static unsigned seq = 0;
    std::wstring dst = m_folder + L"\\.eem-backup\\" + widen(stampNow()) + L"-" + std::to_wstring(++seq) + L"\\" + widen(rel);
    for (auto &c : dst) if (c == L'/') c = L'\\';
    std::wstring dir = dst.substr(0, dst.find_last_of(L'\\'));
    if (!mkdirsUnder(dir)) return false;
    BOOL ok = keep ? CopyFileW(src.c_str(), dst.c_str(), TRUE) : MoveFileExW(src.c_str(), dst.c_str(), MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH);
    if (ok) m_backups++;
    return ok != 0;
}
static bool statW(const std::wstring &p, uint64_t &mtime, uint64_t &size) {
    WIN32_FILE_ATTRIBUTE_DATA d;
    if (!GetFileAttributesExW(p.c_str(), GetFileExInfoStandard, &d) || (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return false;
    mtime = ((uint64_t)d.ftLastWriteTime.dwHighDateTime << 32) | d.ftLastWriteTime.dwLowDateTime;
    size = ((uint64_t)d.nFileSizeHigh << 32) | d.nFileSizeLow;
    return true;
}
// temp file in the same directory + MoveFileEx(REPLACE_EXISTING | WRITE_THROUGH), retried on a sharing violation.
static bool mfAtomicWrite(const std::string &rel, const std::string &data, std::string &why) {
    std::wstring abs;
    if (!mfContained(rel, abs, why)) return false;
    std::wstring dir = abs.substr(0, abs.find_last_of(L'\\'));
    if (!mkdirsUnder(dir)) { why = "cannot create the folder"; return false; }
    std::wstring tmp = dir + L"\\.eem-tmp-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(xrnd());
    HANDLE h = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) { why = "cannot create a temp file"; return false; }
    size_t off = 0; bool ok = true;
    while (off < data.size()) { DWORD w = 0, want = (DWORD)std::min<size_t>(data.size() - off, 1u << 20); if (!WriteFile(h, data.data() + off, want, &w, nullptr) || w == 0) { ok = false; break; } off += w; }
    FlushFileBuffers(h); CloseHandle(h);
    if (!ok) { DeleteFileW(tmp.c_str()); why = "write failed"; return false; }
    for (int k = 0; k < 10; k++) {
        if (MoveFileExW(tmp.c_str(), abs.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return true;
        DWORD e = GetLastError();
        if (e != ERROR_SHARING_VIOLATION && e != ERROR_ACCESS_DENIED && e != ERROR_LOCK_VIOLATION) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
    }
    DeleteFileW(tmp.c_str());
    why = "the file is locked by another program";
    return false;
}

static std::wstring idxFile() {
    wchar_t la[MAX_PATH * 2] = {0};
    DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", la, MAX_PATH * 2);
    if (n == 0 || n >= MAX_PATH * 2 || m_folder.empty()) return L"";
    std::wstring d = std::wstring(la) + L"\\EEM";
    CreateDirectoryW(d.c_str(), nullptr);
    d += L"\\mfiles"; CreateDirectoryW(d.c_str(), nullptr);
    std::wstring low = m_folder; for (auto &c : low) c = towlower(c);
    return d + L"\\" + widen(sha256hex(narrow(low)).substr(0, 24)) + L".idx";
}
static void idxSave() {
    std::wstring f = idxFile(); if (f.empty()) return;
    std::string t = "eem-mfile-index 1\t" + m_idxSid + "\t" + m_idxBranch + "\n";
    for (auto &p : m_idx) t += p.first + "\t" + p.second + "\n";
    std::wstring tmp = f + L".tmp";
    HANDLE h = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return;
    DWORD w = 0; WriteFile(h, t.data(), (DWORD)t.size(), &w, nullptr); CloseHandle(h);
    MoveFileExW(tmp.c_str(), f.c_str(), MOVEFILE_REPLACE_EXISTING);
}
static void idxLoad() {
    m_idx.clear(); m_idxSid.clear(); m_idxBranch.clear();
    std::string t;
    if (!readAll(idxFile(), t, 4u * 1024u * 1024u)) return;
    size_t a = 0; bool first = true;
    while (a < t.size()) {
        size_t b = t.find('\n', a); std::string line = t.substr(a, b == std::string::npos ? std::string::npos : b - a);
        a = b == std::string::npos ? t.size() : b + 1;
        size_t x = line.find('\t'); if (x == std::string::npos) continue;
        if (first) { first = false; size_t y = line.find('\t', x + 1); if (line.compare(0, x, "eem-mfile-index 1") != 0 || y == std::string::npos) return;
            m_idxSid = line.substr(x + 1, y - x - 1); m_idxBranch = line.substr(y + 1); continue; }
        std::string k = line.substr(0, x), v = line.substr(x + 1);
        if (mfValidatePath(k).err.empty() && v.size() == 64) m_idx[k] = v;
    }
}

static void mfSendFrame(const std::string &f) { pushOutbox(f); }

static std::string urlDecodeLower(const std::string &in) {
    std::string o;
    for (size_t k = 0; k < in.size(); k++) {
        if (in[k] == '%' && k + 2 < in.size() && isxdigit((unsigned char)in[k + 1]) && isxdigit((unsigned char)in[k + 2])) { o += (char)strtol(in.substr(k + 1, 2).c_str(), nullptr, 16); k += 2; }
        else o += in[k];
    }
    return lowerA(o);
}
static bool sameMission(const std::string &n1, const std::string &w1, const std::string &n2, const std::string &w2) {
    return urlDecodeLower(n1) == urlDecodeLower(n2) && lowerA(w1) == lowerA(w2);
}
static bool mfActive() {
    return g_mfEnabled.load() && !m_folder.empty() && m_haveManifest && m_missionSet && !m_missionLocked &&
        sameMission(m_srvName, m_srvWorld, m_name, m_world);
}

// Scan the bound folder (depth <= 8, no dot folders, no reparse points). Hashes a file only once its
// mtime and size were the same on two scans in a row.
static void mfScan() {
    if (m_folder.empty()) return;
    for (auto &p : m_scan) p.second.present = false;
    int budget = 4000;
    bool complete = true;
    std::function<void(const std::wstring &, const std::string &, int)> walk = [&](const std::wstring &dir, const std::string &rel, int depth) {
        if (depth > 8) return;
        if (budget <= 0) { complete = false; return; }
        WIN32_FIND_DATAW fd;
        HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &fd);
        if (h == INVALID_HANDLE_VALUE) { complete = false; return; }
        do {
            if (--budget <= 0) { complete = false; break; }
            std::wstring n = fd.cFileName;
            if (n == L"." || n == L".." || n[0] == L'.') continue;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) continue;
            std::string nn = narrow(n);
            std::string r = rel.empty() ? nn : rel + "/" + nn;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { walk(dir + L"\\" + n, r, depth + 1); continue; }
            MfPath v = mfValidatePath(r);
            if (!v.err.empty()) continue;
            uint64_t mt = ((uint64_t)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
            uint64_t sz = ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
            MfLocal &L = m_scan[v.key];
            if (L.path.empty() || L.mtime != mt || L.size != sz) { L.path = r; L.mtime = mt; L.size = sz; L.sha.clear(); L.seen = 0; }
            L.present = true; L.missing = 0;
            L.seen++;
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    };
    walk(m_folder, "", 1);
    for (auto it = m_scan.begin(); it != m_scan.end();) {
        if (!it->second.present) {
            if (!complete) { it->second.present = true; ++it; continue; }   // not seen is not missing
            it->second.missing++;
            if (it->second.missing > 2) { it = m_scan.erase(it); continue; }
        }
        ++it;
    }
}
static bool mfHash(MfLocal &L) {
    if (!L.sha.empty()) return true;
    if (L.size > kMfMaxFile) return false;
    std::string d;
    if (!readAll(mfAbs(L.path), d, kMfMaxFile)) return false;
    L.sha = sha256hex(d);
    return !L.sha.empty();
}
static bool queuedUp(const std::string &k) { if (m_upBusy && m_up.key == k) return true; for (auto &x : m_upQ) if (x == k) return true; return false; }
static bool queuedDown(const std::string &k) { if (m_downBusy && m_down.key == k) return true; for (auto &x : m_downQ) if (x.first == k) return true; return false; }
static void enqUp(const std::string &k) { if (!queuedUp(k)) m_upQ.push_back(k); }
static void enqDown(const std::string &k, bool force) { if (!queuedDown(k)) m_downQ.push_back({k, force}); }

static void mfDeleteLocal(const std::string &key, const std::string &by) {
    auto it = m_scan.find(key);
    if (it == m_scan.end() || !it->second.present) { m_idx.erase(key); return; }
    std::wstring abs; std::string why;
    std::string path = it->second.path;
    if (!mfContained(path, abs, why)) { mfNote("refused", path, by, why); return; }
    if (mfBackup(path, false)) { mfNote("deleted", path, by, "moved to .eem-backup"); m_scan.erase(it); m_idx.erase(key); idxSave(); }
    else mfNote("refused", path, by, "could not move it to .eem-backup (locked?)");
}

// One path, git-like: see docs/PROTOCOL.md. force = branch switch (the folder takes the branch's files).
static void mfReconcile(const std::string &key, bool force) {
    auto ri = m_remote.find(key);
    auto li = m_scan.find(key);
    MfLocal *L = (li != m_scan.end() && li->second.present) ? &li->second : nullptr;
    if (L && !mfHash(*L)) return;          // unreadable or too large: next scan
    auto ii = m_idx.find(key);
    const std::string I = ii == m_idx.end() ? std::string() : ii->second;
    bool code = ri != m_remote.end() ? ri->second.code : (L ? mfValidatePath(L->path).code : false);
    if (code && !m_allowCode) return;      // held: code files need allowInit
    if (ri != m_remote.end() && !ri->second.deleted) {
        const MfRemote &R = ri->second;
        if (L && L->sha == R.sha) { if (I != R.sha) { m_idx[key] = R.sha; idxSave(); } return; }
        if (!L) { if (!force && !I.empty() && I == R.sha) enqUp(key); else enqDown(key, true); return; }
        if (force) { enqDown(key, true); return; }
        if (!I.empty() && L->sha == I) { enqDown(key, false); return; }
        if (!I.empty()) { enqUp(key); return; }
        enqDown(key, true);
        return;
    }
    if (ri != m_remote.end()) {            // tombstone
        if (!L) { if (!I.empty()) { m_idx.erase(key); idxSave(); } return; }
        if (force || (!I.empty() && L->sha == I)) { mfDeleteLocal(key, ri->second.by); return; }
        enqUp(key);                        // modified locally since: the server keeps it, flagged (delete vs modify)
        return;
    }
    if (!L) { if (!I.empty()) { m_idx.erase(key); idxSave(); } return; }
    if (force) { mfDeleteLocal(key, ""); return; }   // not on the branch we switch to
    // Not in the session (not even as a tombstone): sent again, never deleted. A deletion always arrives as a
    // tombstone (mfile.changed deleted:true, or the last 64 of them in the manifest); an entry that is
    // absent may be a session re-created with the same id, or a server whose data was wiped, and treating that
    // as "deleted there" would empty the folder.
    enqUp(key);
}
static void mfReconcileAll(bool force) {
    std::set<std::string> keys;
    for (auto &p : m_remote) keys.insert(p.first);
    for (auto &p : m_scan) if (p.second.present) keys.insert(p.first);
    for (auto &k : keys) mfReconcile(k, force);
}

static void mfStartUpload() {
    while (!m_upBusy && !m_upQ.empty()) {
        std::string key = m_upQ.front(); m_upQ.pop_front();
        auto li = m_scan.find(key);
        auto ri = m_remote.find(key);
        auto ii = m_idx.find(key);
        std::string base = ii == m_idx.end() ? std::string() : ii->second;
        MfUp u; u.key = key; u.at = std::chrono::steady_clock::now();
        if (li == m_scan.end() || !li->second.present) {
            // a local delete of a synced file
            if (base.empty() || ri == m_remote.end() || ri->second.deleted) continue;
            if (ri->second.sha != base) { enqDown(key, false); continue; }   // changed remotely meanwhile: take it
            { uint64_t mt0, sz0; if (statW(mfAbs(ri->second.path), mt0, sz0)) { logLine("MFILE", "delete of " + ri->second.path + " not sent: the file is still on disk"); continue; } }
            u.del = true; u.path = ri->second.path; u.base = base;
            mfSendFrame("{\"v\":1,\"kind\":\"mfile.del\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"path\":\"" + jsonEscape(u.path) + "\",\"baseSha\":\"" + base + "\"}");
            m_up = u; m_upBusy = true;
            logLine("MFILE", "del " + u.path);
            return;
        }
        MfPath v = mfValidatePath(li->second.path);
        if (!v.err.empty()) continue;
        if (v.code && !m_allowCode) continue;
        std::string data;
        if (!readAll(mfAbs(li->second.path), data, kMfMaxFile)) { mfNote("refused", li->second.path, "", "unreadable or larger than 8 MiB"); continue; }
        u.sha = sha256hex(data);
        // u.sha == base is NOT skipped: with no live entry on the server (a re-created session) it must be sent again
        if (u.sha == base && ri != m_remote.end() && !ri->second.deleted) { if (ri->second.sha != base) enqDown(key, false); continue; }   // unchanged here: nothing to send
        if (ri != m_remote.end() && !ri->second.deleted && ri->second.sha == u.sha) { m_idx[key] = u.sha; idxSave(); continue; }
        auto rf = m_refused.find(key);
        if (rf != m_refused.end() && rf->second == u.sha) continue;
        u.path = li->second.path; u.base = base; u.data = std::move(data);
        u.n = u.data.empty() ? 1 : (u.data.size() + kMfChunk - 1) / kMfChunk;
        u.next = 0;
        m_up = std::move(u); m_upBusy = true;
        logLine("MFILE", "put " + m_up.path + " bytes=" + std::to_string(m_up.data.size()) + " chunks=" + std::to_string(m_up.n));
        // first chunk; the next one leaves on the server's ack (pacing: never more than one in flight)
        size_t s = 0, e = std::min<size_t>(m_up.data.size(), kMfChunk);
        mfSendFrame("{\"v\":1,\"kind\":\"mfile.put\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"path\":\"" + jsonEscape(m_up.path) +
            "\",\"sha256\":\"" + m_up.sha + "\",\"size\":" + std::to_string(m_up.data.size()) + ",\"baseSha\":\"" + m_up.base +
            "\",\"enc\":\"base64\",\"i\":0,\"n\":" + std::to_string(m_up.n) + ",\"data\":\"" + base64((const uint8_t *)m_up.data.data() + s, e - s) + "\"}");
        m_up.next = 1;
        return;
    }
}
static void mfSendChunk() {
    size_t s = m_up.next * kMfChunk, e = std::min<size_t>(m_up.data.size(), s + kMfChunk);
    mfSendFrame("{\"v\":1,\"kind\":\"mfile.put\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"path\":\"" + jsonEscape(m_up.path) +
        "\",\"sha256\":\"" + m_up.sha + "\",\"size\":" + std::to_string(m_up.data.size()) + ",\"baseSha\":\"" + m_up.base +
        "\",\"enc\":\"base64\",\"i\":" + std::to_string(m_up.next) + ",\"n\":" + std::to_string(m_up.n) + ",\"data\":\"" + base64((const uint8_t *)m_up.data.data() + s, e - s) + "\"}");
    m_up.next++; m_up.at = std::chrono::steady_clock::now();
}
static void mfRequestChunk() {
    mfSendFrame("{\"v\":1,\"kind\":\"mfile.get\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"path\":\"" + jsonEscape(m_down.path) +
        "\",\"sha256\":\"" + m_down.sha + "\",\"i\":" + std::to_string(m_down.next) + "}");
    m_down.at = std::chrono::steady_clock::now();
}
static void mfStartDownload() {
    while (!m_downBusy && !m_downQ.empty()) {
        auto job = m_downQ.front(); m_downQ.pop_front();
        auto ri = m_remote.find(job.first);
        if (ri == m_remote.end() || ri->second.deleted) continue;
        if (ri->second.code && !m_allowCode) continue;
        MfDown d; d.key = job.first; d.path = ri->second.path; d.sha = ri->second.sha; d.force = job.second; d.next = 0; d.n = 1;
        m_down = d; m_downBusy = true;
        mfRequestChunk();
        return;
    }
}
static void mfFinishDownload() {
    m_downBusy = false;
    if (sha256hex(m_down.data) != m_down.sha) { mfNote("refused", m_down.path, "", "content does not match its sha256"); return; }
    auto ri = m_remote.find(m_down.key);
    const std::string by = ri != m_remote.end() ? ri->second.by : std::string();
    std::wstring abs; std::string why;
    if (!mfContained(m_down.path, abs, why)) { mfNote("refused", m_down.path, by, why); return; }
    // What is on disk NOW (it may have changed since the download was queued).
    uint64_t mt = 0, sz = 0;
    bool exists = statW(abs, mt, sz);
    std::string localSha;
    if (exists) { std::string cur; if (readAll(abs, cur, kMfMaxFile + 1)) localSha = sha256hex(cur); else localSha = "?"; }
    auto ii = m_idx.find(m_down.key);
    std::string I = ii == m_idx.end() ? std::string() : ii->second;
    if (exists && localSha == m_down.sha) { m_idx[m_down.key] = m_down.sha; idxSave(); return; }
    if (exists && !m_down.force && !I.empty() && localSha != I) { enqUp(m_down.key); return; }   // local edits: let the server merge them
    bool backed = false;
    if (exists && localSha != I) {
        if (!mfBackup(m_down.path, true)) { mfNote("refused", m_down.path, by, "could not back up the local version"); return; }
        backed = true;
    }
    if (!mfAtomicWrite(m_down.path, m_down.data, why)) { mfNote("refused", m_down.path, by, why); return; }
    m_idx[m_down.key] = m_down.sha; idxSave();
    MfLocal &L = m_scan[m_down.key];
    L.path = m_down.path; L.sha = m_down.sha; L.present = true; L.missing = 0; L.seen = 2;
    statW(abs, L.mtime, L.size);
    m_written++;
    bool conflicted = ri != m_remote.end() && ri->second.conflicted;
    if (backed) mfNote("backed-up", m_down.path, by, "your version is in .eem-backup");
    mfNote("written", m_down.path, by, conflicted ? (ri->second.code ? "CONFLICT markers in a code file" : "conflict") : "");
}

static void mfApplyEntry(const Jv &e) {
    std::string p = e.str("path");
    MfPath v = mfValidatePath(p);
    if (!v.err.empty()) return;
    MfRemote r;
    r.path = p; r.sha = e.str("sha256"); r.size = e.num("size", 0); r.rev = e.num("rev", 0);
    r.by = e.str("byName"); if (r.by.empty()) r.by = e.str("by");
    r.deleted = e.flag("deleted"); r.conflicted = e.flag("conflicted"); r.code = v.code;
    const Jv *cw = e.get("conflictWith");
    if (cw && cw->t == Jv::Arr) for (auto &x : cw->a) if (x.t == Jv::Str) r.conflictWith += (r.conflictWith.empty() ? "" : ", ") + x.s;
    // The sha is echoed back into outbound JSON unescaped: lowercase hex only.
    if (r.sha.find_first_not_of("0123456789abcdef") != std::string::npos) r.sha.clear();
    if (r.sha.size() != 64 && !r.deleted) return;
    if (v.key == "eem_reference/mission_reference.sqm" && !r.deleted && r.sha != m_refSha) { m_refSha = r.sha; m_refBy = r.by; m_refAt = e.num("at", 0); if (m_refAt <= 0) m_refAt = epochMsNow(); m_refSeen = std::chrono::steady_clock::now(); }
    m_remote[v.key] = r;
}

static void mfStatusUpdate() {
    std::string st;
    std::string conflict, conflictCode = "0";
    int conflicts = 0, synced = 0;
    for (auto &p : m_remote) {
        if (p.second.conflicted && !p.second.deleted) { conflicts++; if (conflict.empty()) { conflict = p.second.path + " (" + p.second.conflictWith + ")"; conflictCode = p.second.code ? "1" : "0"; } }
        auto ii = m_idx.find(p.first);
        if (!p.second.deleted && ii != m_idx.end() && ii->second == p.second.sha) synced++;
    }
    std::string mission = m_srvName.empty() ? "" : m_srvName + "." + m_srvWorld;
    if (!g_mfEnabled.load()) st = "disabled";
    else if (!g_wsUp.load()) st = "off";
    else if (!m_haveManifest) st = m_bindAsked ? "no-server" : "off";
    else if (m_folder.empty()) st = "waiting-save";
    else if (m_missionLocked) st = "locked";
    else if (!m_missionSet) st = "waiting-host";
    else if (!sameMission(m_srvName, m_srvWorld, m_name, m_world)) st = "wrong-mission";
    else if (m_upBusy || m_downBusy || !m_upQ.empty() || !m_downQ.empty()) st = "syncing";
    else st = "synced";
    size_t pending = m_upQ.size() + m_downQ.size() + (m_upBusy ? 1 : 0) + (m_downBusy ? 1 : 0);
    // Never an empty field ("-" instead): SQF splitString drops empty fields.
    auto fld = [](std::string v) { for (auto &c : v) if (c == '|') c = '/'; return v.empty() ? std::string("-") : v; };
    int total = 0;
    for (auto &p : m_remote) if (!p.second.deleted) total++;
    std::string out = st + "|" + std::to_string(synced) + "|" + std::to_string(pending) + "|" + std::to_string(conflicts) + "|" + fld(mission) + "|" + fld(conflict) + "|" + conflictCode + "|" + (m_allowCode ? "1" : "0") + "|" + fld(m_bindDetail) + "|" + std::to_string(total);
    for (auto &c : out) if (c == '"' || c == '\n' || c == '\r') c = ' ';
    std::lock_guard<std::mutex> lk(g_mfQMu);
    g_mfStatus = out;
    g_mfRefBy = m_refBy; g_mfRefSha = m_refSha; g_mfRefAt = m_refAt; g_mfRefSeen = m_refSeen;
}

static void mfResetSession() {
    m_sid.clear(); m_branch.clear(); m_haveManifest = false; m_missionSet = false; m_srvName.clear(); m_srvWorld.clear();
    m_missionLocked = false; m_missionSent = false; m_remote.clear(); m_refused.clear();
    m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; m_up = MfUp(); m_down = MfDown();
}

static void mfMaybeAnnounceMission() {
    if (m_folder.empty() || !m_haveManifest || m_missionSent) return;
    if (m_missionSet && sameMission(m_srvName, m_srvWorld, m_name, m_world)) return;
    // A member other than the host announces only while nothing is announced, and only the session's
    // own name (the server checks the same; file sync never waits for the host to save).
    if (!m_isHost && (m_missionSet || m_sessName.empty() || !sameMission(m_sessName, m_world, m_name, m_world))) return;
    m_missionSent = true;
    mfSendFrame("{\"v\":1,\"kind\":\"mfile.mission\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"name\":\"" + jsonEscape(m_name) + "\",\"world\":\"" + jsonEscape(m_world) + "\"}");
    logLine("MFILE", "announce mission " + m_name + "." + m_world);
}

// The folder index belongs to one session and one branch. Another session: its entries say nothing about
// this one (cleared, so a differing file is backed up before it is replaced). Another branch of the same
// session: the folder must take that branch's files (returns true = forced reconcile).
static bool mfAdoptIndex() {
    if (m_folder.empty() || !m_haveManifest) return false;
    if (m_idxSid != m_sid) { m_idx.clear(); m_idxSid = m_sid; m_idxBranch = m_branch; idxSave(); return false; }
    if (m_idxBranch != m_branch) { m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; m_idxBranch = m_branch; idxSave(); return true; }
    return false;
}
static void mfOnManifest(const Jv &m) {
    std::string sid = m.str("sessionId"), branch = m.str("branch");
    if (sid.empty()) return;
    if (sid != m_sid) { mfResetSession(); m_sid = sid; }
    m_haveManifest = true;
    m_allowCode = m.flag("allowCode");
    const Jv *mi = m.get("mission");
    m_missionSet = mi && mi->t == Jv::Obj;
    m_srvName = m_missionSet ? mi->str("name") : ""; m_srvWorld = m_missionSet ? mi->str("world") : "";
    if (m_missionSet && sameMission(m_srvName, m_srvWorld, m_name, m_world)) m_missionLocked = false;
    m_remote.clear();
    const Jv *fs = m.get("files");
    if (fs && fs->t == Jv::Arr) for (auto &e : fs->a) mfApplyEntry(e);
    m_branch = branch.empty() ? "main" : branch;
    mfMaybeAnnounceMission();
    if (!mfActive()) return;
    bool force = mfAdoptIndex();
    mfScan();
    mfReconcileAll(force);
}

static void mfOnFrame(const std::string &raw) {
    Jv m;
    if (!jparse(raw, m) || m.t != Jv::Obj) return;
    std::string kind = m.str("kind");
    if (kind == "mfile.manifest") { logLine("MFILE", "manifest files=" + std::to_string(m.get("files") && m.get("files")->t == Jv::Arr ? m.get("files")->a.size() : 0)); mfOnManifest(m); return; }
    if (!m_haveManifest || m.str("sessionId") != m_sid) return;
    if (kind == "mfile.changed") {
        if (m.str("branch") != m_branch) return;
        mfApplyEntry(m);
        MfPath v = mfValidatePath(m.str("path"));
        if (!v.err.empty()) return;
        if (m.flag("conflicted") && !m.flag("deleted")) mfNote("conflict", m.str("path"), m.str("byName"), v.code ? "code file: conflict markers break the script until resolved" : "resolve with the EEM menu or edit the file");
        if (mfActive()) { auto li = m_scan.find(v.key); if (li != m_scan.end()) { uint64_t mt, sz; if (!statW(mfAbs(li->second.path), mt, sz) || mt != li->second.mtime || sz != li->second.size) { li->second.sha.clear(); li->second.mtime = mt; li->second.size = sz; } } mfReconcile(v.key, false); }
        return;
    }
    if (kind == "mfile.ack") {
        if (!m_upBusy || lowerA(m.str("path")) != m_up.key) return;
        if (!m.flag("done")) { if (m_up.next < m_up.n && m.num("i", -1) == (long long)m_up.next - 1) mfSendChunk(); return; }
        m_upBusy = false;
        if (m_up.del) { m_idx.erase(m_up.key); m_scan.erase(m_up.key); }
        else m_idx[m_up.key] = m_up.sha;
        idxSave();
        mfNote(m_up.del ? "sent-delete" : "sent", m_up.path, "", m.flag("conflicted") ? "conflict" : (m.flag("merged") ? "merged" : ""));
        m_up = MfUp();
        return;
    }
    if (kind == "mfile.data") {
        if (!m_downBusy || lowerA(m.str("path")) != m_down.key || m.str("sha256") != m_down.sha) return;
        if (m.num("i", -1) != (long long)m_down.next) return;
        std::string part;
        if (!b64decode(m.str("data"), part)) { m_downBusy = false; mfNote("refused", m_down.path, "", "bad data"); return; }
        m_down.data += part;
        m_down.n = (size_t)std::max<long long>(1, m.num("n", 1));
        m_down.next++;
        if (m_down.data.size() > kMfMaxFile) { m_downBusy = false; mfNote("refused", m_down.path, "", "larger than 8 MiB"); return; }
        if (m_down.next < m_down.n) { mfRequestChunk(); return; }
        mfFinishDownload();
        return;
    }
    if (kind == "mfile.refused") {
        std::string code = m.str("code"), p = m.str("path");
        if (code == "mfile-mission-locked") { m_missionLocked = true; mfNote("refused", "", "", m.str("detail")); return; }
        std::string k = lowerA(p);
        if (m_upBusy && k == m_up.key) { if (!m_up.del) m_refused[k] = m_up.sha; m_upBusy = false; m_up = MfUp(); }
        if (m_downBusy && k == m_down.key) { m_downBusy = false; m_down = MfDown(); }
        mfNote("refused", p, "", code + (m.str("detail").empty() ? "" : ": " + m.str("detail")));
        return;
    }
}

// Candidates for the folder of the open Eden mission: getMissionPath first, then the profile folders.
static std::vector<std::wstring> mfCandidates() {
    std::vector<std::wstring> c;
    std::string raw = m_rawPath;
    while (!raw.empty() && (raw.back() == '\\' || raw.back() == '/')) raw.pop_back();
    if (raw.size() > 12 && lowerA(raw.substr(raw.size() - 11)) == "mission.sqm") { raw = raw.substr(0, raw.size() - 11); while (!raw.empty() && (raw.back() == '\\' || raw.back() == '/')) raw.pop_back(); }
    if (!raw.empty()) c.push_back(widen(raw));
    std::wstring docs;
    wchar_t ov[MAX_PATH * 2] = {0};
    DWORD n = GetEnvironmentVariableW(L"EEM_DOCUMENTS", ov, MAX_PATH * 2);   // test hook
    if (n > 0 && n < MAX_PATH * 2) docs = ov;
    else { PWSTR p = nullptr; if (SHGetKnownFolderPath(FOLDERID_Documents, 0, nullptr, &p) == S_OK && p) { docs = p; } if (p) CoTaskMemFree(p); }
    if (docs.empty()) return c;
    auto enc = [](const std::string &s) { std::string o; for (unsigned char ch : s) { if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-' || ch == '.') o += (char)ch; else { char b[4]; sprintf_s(b, "%%%02X", ch); o += b; } } return o; };
    std::vector<std::string> leaves = { m_name + "." + m_world };
    if (enc(m_name) != m_name) leaves.push_back(enc(m_name) + "." + m_world);
    std::vector<std::wstring> roots = { docs + L"\\Arma 3" };
    if (!m_profile.empty()) {
        roots.push_back(docs + L"\\Arma 3 - Other Profiles\\" + widen(m_profile));
        if (enc(m_profile) != m_profile) roots.push_back(docs + L"\\Arma 3 - Other Profiles\\" + widen(enc(m_profile)));
    }
    for (auto &r : roots) for (const wchar_t *sub : { L"\\missions\\", L"\\mpmissions\\" }) for (auto &l : leaves) c.push_back(r + sub + widen(l));
    return c;
}
static void mfBind() {
    m_folder.clear(); m_scan.clear();
    std::vector<std::wstring> cand = mfCandidates();
    std::vector<std::string> leaves = { lowerA(m_name + "." + m_world) };
    int tried = 0;
    if (m_name.empty() || m_world.empty() || lowerA(m_name).rfind("tempmission", 0) == 0) {
        m_bindDetail = "the mission is not saved yet";
        logLine("MFILE", "bind: no saved mission (name='" + m_name + "' world='" + m_world + "')");
        return;
    }
    for (auto &w : cand) {
        tried++;
        DWORD a = GetFileAttributesW(w.c_str());
        std::string why;
        if (a == INVALID_FILE_ATTRIBUTES || !(a & FILE_ATTRIBUTE_DIRECTORY)) why = "missing";
        else if (a & FILE_ATTRIBUTE_REPARSE_POINT) why = "reparse point";
        else {
            std::wstring leaf = w.substr(w.find_last_of(L"\\/") + 1);
            std::string ll = lowerA(narrow(leaf));
            bool leafOk = false;
            for (auto &l : leaves) if (ll == l) leafOk = true;
            // the URL-encoded spelling of the same name is accepted too (unmeasured which one Eden uses)
            if (!leafOk) { std::string dec; for (size_t k = 0; k < ll.size(); k++) { if (ll[k] == '%' && k + 2 < ll.size()) { dec += (char)strtol(ll.substr(k + 1, 2).c_str(), nullptr, 16); k += 2; } else dec += ll[k]; } leafOk = (dec == leaves[0]); }
            uint64_t mt, sz;
            if (!leafOk) why = "folder name is not <mission>.<world>";
            else if (!statW(w + L"\\mission.sqm", mt, sz)) why = "no mission.sqm";
            else { m_folder = w; while (!m_folder.empty() && (m_folder.back() == L'\\' || m_folder.back() == L'/')) m_folder.pop_back(); }
        }
        logLine("MFILE", "bind candidate " + narrow(w) + " -> " + (m_folder.empty() ? why : "BOUND"));
        if (!m_folder.empty()) break;
    }
    if (m_folder.empty()) { m_bindDetail = "no saved mission folder found (" + std::to_string(tried) + " places tried)"; return; }
    m_bindDetail = narrow(m_folder);
    {
        std::string leaf = narrow(m_folder.substr(m_folder.find_last_of(L"\\/") + 1));
        std::string suf = "." + lowerA(m_world);
        if (leaf.size() > suf.size() && lowerA(leaf.substr(leaf.size() - suf.size())) == suf) m_name = leaf.substr(0, leaf.size() - suf.size());
    }
    idxLoad();
    mfAdoptIndex();
    mfNote("bound", "", "", narrow(m_folder));
}

static void mfThread() {
    m_lastScan = std::chrono::steady_clock::now();
    for (;;) {
        std::deque<std::string> frames;
        std::deque<std::vector<std::string>> cmds;
        {
            std::unique_lock<std::mutex> lk(g_mfQMu);
            g_mfCv.wait_for(lk, std::chrono::milliseconds(250), [] { return !g_mfFrames.empty() || !g_mfCmds.empty(); });
            frames.swap(g_mfFrames); cmds.swap(g_mfCmds); g_mfFrameBytes = 0;
        }
        for (auto &c : cmds) {
            if (c.empty()) continue;
            if (c[0] == "bind" && c.size() >= 6) {
                const std::string oldName = m_name, oldWorld = m_world;
                m_name = c[1]; m_world = c[2]; m_profile = c[3]; m_rawPath = c[4]; m_isHost = c[5] == "1"; m_bindAsked = true;
                m_sessName = c.size() >= 7 ? c[6] : "";
                {
                    // getMissionPath ends in <name>.<world> for a saved mission: that name wins over missionName,
                    // whose value in Eden is unmeasured (it may be the briefing name, or tempMissionSP).
                    std::string r = m_rawPath;
                    while (!r.empty() && (r.back() == '\\' || r.back() == '/')) r.pop_back();
                    if (r.size() > 12 && lowerA(r.substr(r.size() - 11)) == "mission.sqm") { r = r.substr(0, r.size() - 11); while (!r.empty() && (r.back() == '\\' || r.back() == '/')) r.pop_back(); }
                    size_t sl = r.find_last_of("\\/");
                    std::string leaf = sl == std::string::npos ? r : r.substr(sl + 1);
                    std::string suf = "." + lowerA(m_world);
                    if (!m_world.empty() && leaf.size() > suf.size() && lowerA(leaf.substr(leaf.size() - suf.size())) == suf) {
                        std::string nm = leaf.substr(0, leaf.size() - suf.size());
                        if (nm != m_name) { logLine("MFILE", "mission name from getMissionPath: '" + nm + "' (missionName said '" + m_name + "')"); m_name = nm; }
                    }
                }
                bool same = sameMission(oldName, oldWorld, m_name, m_world) && !m_folder.empty();
                logLine("MFILE", "bind request name='" + m_name + "' world='" + m_world + "' profile='" + m_profile + "' getMissionPath='" + m_rawPath + "' host=" + c[5]);
                if (!same) { m_missionSent = false; m_missionLocked = false; m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; mfBind(); }
                if (m_haveManifest) { mfMaybeAnnounceMission(); if (mfActive()) { mfScan(); mfReconcileAll(false); } }
                else if (!m_sid.empty() && g_wsUp.load()) mfSendFrame("{\"v\":1,\"kind\":\"mfile.list\",\"sessionId\":\"" + jsonEscape(m_sid) + "\"}");
            } else if (c[0] == "unbind") {
                m_folder.clear(); m_scan.clear(); m_idx.clear(); m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; m_bindAsked = false;
                m_bindDetail = c.size() > 1 ? c[1] : "";
                logLine("MFILE", "unbind " + m_bindDetail);
            } else if (c[0] == "reference") {
                // Copy <folder>\mission.sqm to the reference path when its content changed; the watcher
                // uploads it like any file. The SQF decides who publishes (a complete scene only).
                std::string data, why;
                if (m_folder.empty()) logLine("MFILE", "reference: not bound, nothing copied");
                else if (!readAll(m_folder + L"\\mission.sqm", data, kMfMaxFile)) logLine("MFILE", "reference: mission.sqm unreadable or larger than the file cap, nothing copied");
                else {
                    std::string sha = sha256hex(data);
                    std::string cur;
                    std::wstring abs = mfAbs("eem_reference/mission_reference.sqm");
                    if (readAll(abs, cur, kMfMaxFile) && sha256hex(cur) == sha) logLine("MFILE", "reference: unchanged, nothing copied");
                    else if (mfAtomicWrite("eem_reference/mission_reference.sqm", data, why)) { logLine("MFILE", "reference: copied mission.sqm (" + std::to_string(data.size()) + " bytes)"); mfScan(); if (mfActive()) mfReconcileAll(false); }
                    else logLine("MFILE", "reference: copy failed: " + why);
                }
            } else if (c[0] == "reset") {
                mfResetSession();
            } else if (c[0] == "enable") {
                if (g_mfEnabled.load() && m_haveManifest) mfSendFrame("{\"v\":1,\"kind\":\"mfile.list\",\"sessionId\":\"" + jsonEscape(m_sid) + "\"}");
                if (!g_mfEnabled.load()) { m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; }
            } else if (c[0] == "resolve" && c.size() >= 3) {
                std::string p = c[2];
                if (p.empty()) for (auto &r : m_remote) if (r.second.conflicted && !r.second.deleted) { p = r.second.path; break; }
                if (!p.empty() && m_haveManifest) mfSendFrame("{\"v\":1,\"kind\":\"mfile.resolve\",\"sessionId\":\"" + jsonEscape(m_sid) + "\",\"path\":\"" + jsonEscape(p) + "\",\"choice\":\"" + jsonEscape(c[1]) + "\"}");
            }
        }
        {
            // A dropped socket loses the server side of any transfer in flight: start over from the next manifest.
            static bool wasUp = false;
            bool up = g_wsUp.load();
            if (wasUp && !up) { m_upQ.clear(); m_downQ.clear(); m_upBusy = false; m_downBusy = false; m_up = MfUp(); m_down = MfDown(); m_haveManifest = false; logLine("MFILE", "socket down: transfers reset"); }
            wasUp = up;
        }
        for (auto &f : frames) mfOnFrame(f);
        if (g_mfEnabled.load() && mfActive()) {
            auto now = std::chrono::steady_clock::now();
            if (now - m_lastScan > std::chrono::seconds(2)) {
                m_lastScan = now;
                mfScan();
                for (auto &p : m_scan) {
                    MfLocal &L = p.second;
                    if (!L.present) {
                        // gone for two scans: a local delete of a synced file
                        if (L.missing == 2 && m_idx.count(p.first) && !queuedUp(p.first)) enqUp(p.first);
                        continue;
                    }
                    if (L.seen < 2 || queuedUp(p.first) || queuedDown(p.first)) continue;
                    if (!mfHash(L)) continue;
                    auto ii = m_idx.find(p.first);
                    if (ii != m_idx.end() && ii->second == L.sha) continue;
                    auto ri = m_remote.find(p.first);
                    if (ri != m_remote.end() && !ri->second.deleted && ri->second.sha == L.sha) { m_idx[p.first] = L.sha; idxSave(); continue; }
                    auto rf = m_refused.find(p.first);
                    if (rf != m_refused.end() && rf->second == L.sha) continue;
                    if (mfValidatePath(L.path).code && !m_allowCode) continue;
                    enqUp(p.first);
                }
            }
            // stalled transfers (60 s): dropped, picked up again by the next scan or manifest
            if (m_upBusy && now - m_up.at > std::chrono::seconds(60)) { logLine("MFILE", "upload timed out " + m_up.path); m_upBusy = false; }
            if (m_downBusy && now - m_down.at > std::chrono::seconds(60)) { logLine("MFILE", "download timed out " + m_down.path); m_downBusy = false; }
            mfStartDownload();
            mfStartUpload();
        }
        mfStatusUpdate();
    }
}
static void mfEnsureThread() {
    bool expected = false;
    if (g_mfStarted.compare_exchange_strong(expected, true)) std::thread(mfThread).detach();
}
static void mfCmd(std::vector<std::string> c) {
    mfEnsureThread();
    { std::lock_guard<std::mutex> lk(g_mfQMu); g_mfCmds.push_back(std::move(c)); }
    g_mfCv.notify_all();
}
// Called by the socket worker for every inbound frame: true = it was an mfile.* frame, consumed here.
static bool mfIntercept(const std::string &msg) {
    if (frameKind(msg).compare(0, 6, "mfile.") != 0) return false;
    mfEnsureThread();
    {
        std::lock_guard<std::mutex> lk(g_mfQMu);
        if (g_mfFrames.size() < 4096 && g_mfFrameBytes + msg.size() <= 64u * 1024 * 1024) { g_mfFrames.push_back(msg); g_mfFrameBytes += msg.size(); }
        else logLine("DROP", "mfile frame queue full bytes=" + std::to_string(msg.size()));
    }
    g_mfCv.notify_all();
    // A short trace only: a data frame carries up to 171 KiB of base64.
    std::string k = frameKind(msg);
    size_t pp = msg.find("\"path\":\"");
    std::string p = pp == std::string::npos ? "" : msg.substr(pp + 8, std::min<size_t>(120, msg.find('"', pp + 8) - pp - 8));
    logLine("RECV", k + " " + p + " bytes=" + std::to_string(msg.size()));
    return true;
}
// Position just after `"key"` + optional spaces + `:` + optional spaces (join frames are flat objects).
static size_t jsonKeyValueAt(const std::string &f, const char *key) {
    std::string k = std::string("\"") + key + "\"";
    size_t a = 0;
    while ((a = f.find(k, a)) != std::string::npos) {
        size_t i = a + k.size();
        while (i < f.size() && (f[i] == ' ' || f[i] == '\t' || f[i] == '\r' || f[i] == '\n')) i++;
        if (i < f.size() && f[i] == ':') {
            i++;
            while (i < f.size() && (f[i] == ' ' || f[i] == '\t' || f[i] == '\r' || f[i] == '\n')) i++;
            return i;
        }
        a += k.size();
    }
    return std::string::npos;
}
// The join SQF sent, with "mfile" added to its caps: the server then sends mfile.* frames to this client.
static std::string withMfileCap(const std::string &f) {
    if (f.size() > 16384 || f.empty() || f[0] != '{') return f;
    size_t kv = jsonKeyValueAt(f, "kind");
    if (kv == std::string::npos || (f.compare(kv, 14, "\"session.join\"") != 0 && f.compare(kv, 16, "\"session.create\"") != 0)) return f;
    size_t c = jsonKeyValueAt(f, "caps");
    if (c == std::string::npos) return "{\"caps\":[\"mfile\"]," + f.substr(1);
    if (c >= f.size() || f[c] != '[') return f;
    size_t close = f.find(']', c);
    if (close != std::string::npos && f.substr(c, close - c).find("\"mfile\"") != std::string::npos) return f;
    size_t at = c + 1;
    while (at < f.size() && (f[at] == ' ' || f[at] == '\t')) at++;
    return f.substr(0, at) + (at < f.size() && f[at] == ']' ? "\"mfile\"" : "\"mfile\",") + f.substr(at);
}

// SEND trace: an mfile.put carries up to 171 KiB of base64, only its kind and size are logged.
static void logSend(const std::string &f) {
    if (frameKind(f).compare(0, 6, "mfile.") == 0) logLine("SEND", frameKind(f) + " bytes=" + std::to_string(f.size()));
    else logLine("SEND", f);
}

static void workerMain(unsigned gen) {
    // connect() no longer waits for the previous worker (that wait blocked the game
    // thread for up to 2 s: callExtension err 301). The new worker waits HERE, on its
    // own thread, until the old one has retired (it sees g_gen changed and leaves).
    std::lock_guard<std::mutex> workerLock(g_workerMu);
    if (g_gen.load() != gen) { logLine("INFO", "worker superseded before it started"); return; }
    g_workerAlive.store(true);
    auto live = [gen]() { return g_run.load() && g_gen.load() == gen; };
    int backoff = 1;
    bool firstConn = true;
    while (live()) {
        Config cfg;
        { std::lock_guard<std::mutex> lk(g_mu); cfg = g_cfg; }
        logLine("INFO", "connecting " + cfg.host + ":" + cfg.port + cfg.path);
        TlsConn *tc = nullptr;
        if (cfg.tls) {
            std::string terr;
            tc = tlsOpen(cfg, terr);
            if (!tc) {
                setErr(terr);
                logLine("INFO", "wss connect failed: " + terr);
                for (int i = 0; i < backoff * 4 && live(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(250));
                if (backoff < 3) backoff += 1;
                continue;
            }
        }
        SOCKET s = INVALID_SOCKET;
        if (!cfg.tls) {
            bool ok = false;
            addrinfo hints{}, *res = nullptr;
            hints.ai_family = AF_UNSPEC; hints.ai_socktype = SOCK_STREAM;
            if (getaddrinfo(cfg.host.c_str(), cfg.port.c_str(), &hints, &res) == 0) {
                for (addrinfo *p = res; p && !ok; p = p->ai_next) {
                    s = socket(p->ai_family, p->ai_socktype, p->ai_protocol);
                    if (s == INVALID_SOCKET) continue;
                    DWORD to = 5000;
                    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char*)&to, sizeof(to));
                    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char*)&to, sizeof(to));
                    if (connect(s, p->ai_addr, (int)p->ai_addrlen) == 0) ok = true;
                    else { closesocket(s); s = INVALID_SOCKET; }
                }
                freeaddrinfo(res);
            }
            if (!ok) {
                setErr("tcp connect failed to " + cfg.host + ":" + cfg.port);
                logLine("INFO", "tcp connect failed, retry");
                for (int i = 0; i < backoff * 4 && live(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(250));
                if (backoff < 3) backoff += 1;
                continue;
            }
            // Handshake
            uint8_t keyBytes[16];
            for (int i = 0; i < 16; i++) keyBytes[i] = (uint8_t)xrnd();
            std::string key = base64(keyBytes, 16);
            std::string req = "GET " + cfg.path + " HTTP/1.1\r\nHost: " + cfg.host + ":" + cfg.port +
                "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + key +
                "\r\nSec-WebSocket-Version: 13\r\n\r\n";
            if (!sendAll(s, req.data(), (int)req.size())) { closesocket(s); continue; }
            std::string resp;
            char c; bool hdrDone = false;
            for (int i = 0; i < 16384 && !hdrDone && live(); i++) {
                fd_set rf; FD_ZERO(&rf); FD_SET(s, &rf);
                timeval tv{2, 0};
                if (select(0, &rf, nullptr, nullptr, &tv) <= 0) break;
                int n = recv(s, &c, 1, 0);
                if (n <= 0) break;
                resp += c;
                if (resp.size() >= 4 && resp.compare(resp.size() - 4, 4, "\r\n\r\n") == 0) hdrDone = true;
            }
            uint8_t digest[20];
            std::string acceptSrc = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
            sha1((const uint8_t*)acceptSrc.data(), acceptSrc.size(), digest);
            bool hsOk = hdrDone && resp.find("101") != std::string::npos &&
                        resp.find(base64(digest, 20)) != std::string::npos;
            if (!hsOk) { setErr("websocket handshake refused"); logLine("INFO", "handshake failed: " + resp.substr(0, 120)); closesocket(s); continue; }
        }
        logLine("INFO", "websocket connected");
        backoff = 1;
        g_wsUp.store(true);
        setErr("");
        // Join / re-join. NEVER with an empty sessionId: a listening client has
        // no session, and the server answered that join with unknown-session on
        // every start. What is sent instead:
        //   * RECONNECT (this is not the first socket since connect()): the last
        //     session.join / session.list SQF sent, verbatim, so identity, caps
        //     and code are the same as the first time.
        //   * FIRST connection with a sessionId and nothing from SQF yet: a
        //     minimal join (out-of-engine harnesses that only call connect).
        //     SQF normally sends its own join right after connect(), which then
        //     goes out through the outbox.
        //   * FIRST connection, listen mode: nothing; SQF sends session.list.
        {
            std::string replay;
            { std::lock_guard<std::mutex> lk(g_mu); replay = withResumeToken(g_joinFrame, g_resumeToken); }
            std::string join;
            if (!firstConn && !replay.empty()) join = replay;
            else if (firstConn && replay.empty() && !cfg.sessionId.empty())
                join = "{\"v\":1,\"kind\":\"session.join\",\"sessionId\":\"" + jsonEscape(cfg.sessionId) +
                    "\",\"clientId\":\"" + jsonEscape(cfg.clientId) + "\",\"name\":\"" + jsonEscape(cfg.name) +
                    "\",\"caps\":[\"frag\",\"mfile\"],\"since\":0}";
            firstConn = false;
            if (!join.empty()) {
                if (tc) tlsSend(tc, join); else wsSendText(s, join);
                logLine("SEND", join);
            } else {
                logLine("INFO", "no join sent (listen mode, or the SQF join is already queued)");
            }
        }
        auto lastPing = std::chrono::steady_clock::now();
        bool drop = false;
        while (live() && !drop) {
            // flush outbox
            for (;;) {
                std::string frame;
                bool stale = false;
                { std::lock_guard<std::mutex> lk(g_mu);
                  if (g_outbox.empty()) break;
                  frame = g_outbox.front(); g_outbox.pop_front();
                  auto t = g_outboxT.empty() ? std::chrono::steady_clock::now() : g_outboxT.front();
                  if (!g_outboxT.empty()) g_outboxT.pop_front();
                  stale = isStaleUiOpen(frame, t); }
                if (stale) { logLine("DROP", "stale frame kind=" + frameKind(frame) + " (waited too long for a socket: ui 5 s, session.create/join 10 s) dropped"); continue; }
                if (!(tc ? tlsSend(tc, frame) : wsSendText(s, frame))) {
                    // The frame was popped: put it back at the front so the next socket sends it
                    // (the stale check still discards it if it waits too long).
                    { std::lock_guard<std::mutex> lk(g_mu);
                      if (g_outbox.size() < 1000) { g_outbox.push_front(frame); g_outboxT.push_front(std::chrono::steady_clock::now()); }
                      else logLine("DROP", "send failed and outbox full, frame kind=" + frameKind(frame) + " dropped"); }
                    logLine("INFO", "send failed, frame kind=" + frameKind(frame) + " kept for the next socket");
                    drop = true; break;
                }
                logSend(frame);
            }
            if (drop || !live()) break;
            if (!tc && std::chrono::steady_clock::now() - lastPing > std::chrono::seconds(25)) {
                lastPing = std::chrono::steady_clock::now();
                // Masked empty ping: a client frame must be masked (RFC 6455 5.3), the
                // server closes the connection on an unmasked one.
                uint32_t pm2 = xrnd();
                char ping[6] = {(char)0x89, (char)0x80,
                    (char)(pm2 & 0xFF), (char)((pm2 >> 8) & 0xFF),
                    (char)((pm2 >> 16) & 0xFF), (char)((pm2 >> 24) & 0xFF)};
                if (!sendAll(s, ping, 6)) break;
            }
            if (tc) {
                std::string tmsg;
                int tr = tlsRecv(tc, tmsg, 200);
                if (tr < 0) break;
                if (tr == 0) continue;
                if (!mfIntercept(tmsg)) { pushInbox(tmsg); logLine("RECV", tmsg); }
                continue;
            }
            // wait for inbound with short timeout, then loop (flush outbox again)
            fd_set rf; FD_ZERO(&rf); FD_SET(s, &rf);
            timeval tv{0, 200000};
            int r = select(0, &rf, nullptr, nullptr, &tv);
            if (r < 0) break;
            if (r == 0) continue;
            std::string msg;
            if (!wsRecvText(s, msg, g_run)) break;
            if (msg.empty()) continue;   // a control frame: back to the outbox flush
            if (!mfIntercept(msg)) { pushInbox(msg); logLine("RECV", msg); }
        }
        if (tc) tlsClose(tc); else closesocket(s);
        g_wsUp.store(false);
        setErr("connection to the server lost");
        logLine("INFO", "disconnected, retry");
        for (int i = 0; i < backoff * 4 && live(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(250));
        if (backoff < 3) backoff += 1;
    }
    if (g_gen.load() == gen) { g_workerAlive.store(false); g_wsUp.store(false); }
}

static void ensureWSA() {
    bool expected = false;
    if (g_wsa.compare_exchange_strong(expected, true)) {
        WSADATA wsa;
        WSAStartup(MAKEWORD(2, 2), &wsa);
    }
}

static void copyOut(char *output, int outputSize, const std::string &s) {
    if (outputSize <= 0) return;
    size_t n = s.size();
    if (n >= (size_t)outputSize) n = (size_t)outputSize - 1;
    memcpy(output, s.data(), n);
    output[n] = '\0';
}


// ---------------- openConsole ------------------------------------------------
// Opens the web console in the player's browser. The URL is built ONLY from
// what this extension already holds (the server address given to connect, and
// the fixed loopback launcher address): SQF supplies a view token and nothing
// else, so a mission script cannot make the game open an arbitrary address.
//   launcher answering on 127.0.0.1:<port>  -> http://127.0.0.1:<port>/#<view>
//   otherwise                               -> http://<server host:port>/admin/#<view>
// Test hook: with EEM_OPEN_CAPTURE=<file> set, the URL is appended to that file
// instead of being opened, and EEM_LAUNCHER_PORT overrides the launcher port.
static bool validView(const std::string &v) {
    if (v.empty() || v.size() > 24) return false;
    for (char ch : v)
        if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return false;
    return true;
}
static bool validHost(const std::string &h) {
    if (h.empty() || h.size() > 253) return false;
    for (char ch : h)
        if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-')) return false;
    return true;
}
// ---------------- detached start: out of the game's process tree and job ----------------------
// Steam counts Arma 3 as running while a process it started (the game) or one of that process's children
// lives: an EEM app or a browser started with ShellExecute from inside the game kept "Arma 3 is running"
// in Steam until it was closed. So nothing this DLL opens is a child of the game:
//   1. "explorer": the desktop shell (explorer.exe) is asked to start it (IShellDispatch2::ShellExecute on
//      the desktop folder view). The new process is explorer's child, outside any job of the game, with
//      explorer's environment, and the game never calls CreateProcess (its hooks never see it).
//   2. "reparent": CreateProcess with PROC_THREAD_ATTRIBUTE_PARENT_PROCESS = explorer.exe: parent, job and
//      handles come from explorer; the Steam* variables of the game's environment are dropped.
//   3. "breakaway": CreateProcess with CREATE_BREAKAWAY_FROM_JOB (refused when the job forbids it).
//   4. "inline": the old ShellExecute from the game (last resort, logged as such).
// The path is a fixed name chosen by this DLL (never from SQF); args are fixed too. Logged: which way worked.
static bool shellExecViaExplorer(const std::wstring &file, const std::wstring &args, const std::wstring &dir) {
    HRESULT hi = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    bool ok = false;
    IShellWindows *psw = nullptr;
    if (SUCCEEDED(CoCreateInstance(CLSID_ShellWindows, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&psw))) && psw) {
        VARIANT ve; VariantInit(&ve);
        long hwnd = 0;
        IDispatch *pdisp = nullptr;
        if (psw->FindWindowSW(&ve, &ve, SWC_DESKTOP, &hwnd, SWFO_NEEDDISPATCH, &pdisp) == S_OK && pdisp) {
            IServiceProvider *psp = nullptr;
            if (SUCCEEDED(pdisp->QueryInterface(IID_PPV_ARGS(&psp))) && psp) {
                IShellBrowser *psb = nullptr;
                if (SUCCEEDED(psp->QueryService(SID_STopLevelBrowser, IID_PPV_ARGS(&psb))) && psb) {
                    IShellView *psv = nullptr;
                    if (SUCCEEDED(psb->QueryActiveShellView(&psv)) && psv) {
                        IDispatch *pbg = nullptr;
                        if (SUCCEEDED(psv->GetItemObject(SVGIO_BACKGROUND, IID_PPV_ARGS(&pbg))) && pbg) {
                            IShellFolderViewDual *pfv = nullptr;
                            if (SUCCEEDED(pbg->QueryInterface(IID_PPV_ARGS(&pfv))) && pfv) {
                                IDispatch *papp = nullptr;
                                if (SUCCEEDED(pfv->get_Application(&papp)) && papp) {
                                    IShellDispatch2 *psd = nullptr;
                                    if (SUCCEEDED(papp->QueryInterface(IID_PPV_ARGS(&psd))) && psd) {
                                        BSTR bf = SysAllocString(file.c_str());
                                        VARIANT va, vd, vo, vs;
                                        VariantInit(&va); VariantInit(&vd); VariantInit(&vo); VariantInit(&vs);
                                        if (!args.empty()) { va.vt = VT_BSTR; va.bstrVal = SysAllocString(args.c_str()); }
                                        if (!dir.empty()) { vd.vt = VT_BSTR; vd.bstrVal = SysAllocString(dir.c_str()); }
                                        vs.vt = VT_I4; vs.lVal = SW_SHOWNORMAL;
                                        ok = bf && SUCCEEDED(psd->ShellExecute(bf, va, vd, vo, vs));
                                        VariantClear(&va); VariantClear(&vd);
                                        if (bf) SysFreeString(bf);
                                        psd->Release();
                                    }
                                    papp->Release();
                                }
                                pfv->Release();
                            }
                            pbg->Release();
                        }
                        psv->Release();
                    }
                    psb->Release();
                }
                psp->Release();
            }
            pdisp->Release();
        }
        psw->Release();
    }
    if (SUCCEEDED(hi)) CoUninitialize();
    return ok;
}
/** The environment of this process minus Steam's game variables (SteamAppId, SteamGameId, ...). */
static std::wstring envWithoutSteam() {
    std::wstring env;
    if (LPWCH blk = GetEnvironmentStringsW()) {
        for (LPWCH p = blk; *p;) {
            size_t n = wcslen(p); std::wstring kv(p, n); p += n + 1;
            if (_wcsnicmp(kv.c_str(), L"Steam", 5) == 0 || _wcsnicmp(kv.c_str(), L"SteamOverlay", 12) == 0) continue;
            env += kv; env.push_back(L'\0');
        }
        FreeEnvironmentStringsW(blk);
    }
    env.push_back(L'\0');
    return env;
}
static bool createDetached(const std::wstring &file, const std::wstring &args, const std::wstring &dir, bool reparent) {
    std::wstring cmd = L"\"" + file + L"\"" + (args.empty() ? L"" : L" " + args);
    std::vector<wchar_t> cl(cmd.begin(), cmd.end()); cl.push_back(L'\0');
    std::wstring env = envWithoutSteam();
    STARTUPINFOEXW si{}; si.StartupInfo.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    DWORD flags = CREATE_UNICODE_ENVIRONMENT | CREATE_NEW_PROCESS_GROUP | CREATE_DEFAULT_ERROR_MODE;
    HANDLE parent = nullptr;
    std::vector<char> abuf;
    if (reparent) {
        DWORD pid = 0;
        HWND shell = GetShellWindow();
        if (!shell || !GetWindowThreadProcessId(shell, &pid) || !pid) return false;
        parent = OpenProcess(PROCESS_CREATE_PROCESS, FALSE, pid);
        if (!parent) return false;
        SIZE_T asz = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &asz);
        abuf.resize(asz);
        si.lpAttributeList = (LPPROC_THREAD_ATTRIBUTE_LIST)abuf.data();
        if (!InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &asz) ||
            !UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_PARENT_PROCESS, &parent, sizeof(parent), nullptr, nullptr)) {
            CloseHandle(parent);
            return false;
        }
        flags |= EXTENDED_STARTUPINFO_PRESENT;
    } else {
        flags |= CREATE_BREAKAWAY_FROM_JOB;
    }
    BOOL ok = CreateProcessW(file.c_str(), cl.data(), nullptr, nullptr, FALSE, flags, (LPVOID)env.data(),
                             dir.empty() ? nullptr : dir.c_str(), &si.StartupInfo, &pi);
    if (reparent) { DeleteProcThreadAttributeList(si.lpAttributeList); CloseHandle(parent); }
    if (!ok) return false;
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return true;
}
/** Start a program or open a URL outside the game's tree and job (see above). Returns how: explorer |
 *  reparent | breakaway | inline | failed. Blocking (COM): call it off the game thread. */
static std::string startDetached(const std::wstring &file, const std::wstring &args, const std::wstring &dir, bool isUrl) {
    if (shellExecViaExplorer(file, args, dir)) return "explorer";
    if (!isUrl && createDetached(file, args, dir, true)) return "reparent";
    if (!isUrl && createDetached(file, args, dir, false)) return "breakaway";
    HINSTANCE r = ShellExecuteW(nullptr, L"open", file.c_str(), args.empty() ? nullptr : args.c_str(), dir.empty() ? nullptr : dir.c_str(), SW_SHOWNORMAL);
    return (INT_PTR)r > 32 ? "inline" : "failed";
}
static void startDetachedAsync(const std::wstring &file, const std::wstring &dir, bool isUrl, const std::string &what) {
    std::thread([file, dir, isUrl, what]() {
        std::string how = startDetached(file, L"", dir, isUrl);
        logLine("INFO", what + " started via " + how + (how == "inline" ? " (child of the game: Steam may show the game as running until it closes)" : ""));
    }).detach();
}

static bool validPort(const std::string &p) {
    if (p.empty() || p.size() > 5) return false;
    for (char ch : p) if (ch < '0' || ch > '9') return false;
    int n = atoi(p.c_str());
    return n >= 1 && n <= 65535;
}
static bool isHttpUrl(const std::string &u) {
    return u.compare(0, 7, "http://") == 0 || u.compare(0, 8, "https://") == 0;
}
static bool launcherAnswers(int port) {
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return false;
    u_long nb = 1; ioctlsocket(s, FIONBIO, &nb);
    sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u_short)port);
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bool ok = false;
    int r = connect(s, (sockaddr *)&a, sizeof(a));
    if (r == 0) ok = true;
    else if (WSAGetLastError() == WSAEWOULDBLOCK) {
        fd_set wf, ef; FD_ZERO(&wf); FD_ZERO(&ef); FD_SET(s, &wf); FD_SET(s, &ef);
        timeval tv{0, 250000};  // 250 ms: loopback either answers at once or not at all
        if (select(0, nullptr, &wf, &ef, &tv) > 0 && FD_ISSET(s, &wf) && !FD_ISSET(s, &ef)) ok = true;
    }
    closesocket(s);
    return ok;
}
static std::string openConsole(const std::string &viewIn) {
    static std::mutex mu;
    static std::chrono::steady_clock::time_point last;
    static bool haveLast = false;
    std::string view = trimQ(viewIn);
    if (!validView(view)) return "error:bad-view";
    std::string host, port;
    { std::lock_guard<std::mutex> lk(g_mu); host = g_cfg.host; port = g_cfg.port; }
    if (host.empty()) return "error:not-connected";
    if (!validHost(host) || !validPort(port)) return "error:bad-server";
    {
        std::lock_guard<std::mutex> lk(mu);
        auto now = std::chrono::steady_clock::now();
        if (haveLast && now - last < std::chrono::seconds(2)) return "error:rate-limited";
        last = now; haveLast = true;
    }
    int lport = 8181;
    char envp[16] = {0};
    if (GetEnvironmentVariableA("EEM_LAUNCHER_PORT", envp, sizeof(envp)) > 0 && validPort(envp)) lport = atoi(envp);
    ensureWSA();
    std::string url, how;
    if (launcherAnswers(lport)) { url = "http://127.0.0.1:" + std::to_string(lport) + "/#" + view; how = "launcher"; }
    else { url = "http://" + host + ":" + port + "/admin/#" + view; how = "server"; }
    if (!isHttpUrl(url)) return "error:bad-scheme";
    char cap[MAX_PATH] = {0};
    if (GetEnvironmentVariableA("EEM_OPEN_CAPTURE", cap, sizeof(cap)) > 0) {
        FILE *f = nullptr;
        if (fopen_s(&f, cap, "ab") == 0 && f) { fprintf(f, "%s\n", url.c_str()); fclose(f); }
        logLine("INFO", "openConsole (captured) " + url);
        return how;
    }
    logLine("INFO", "openConsole " + url);
    // Off the game thread (a slow default-browser start can stall), and outside the game's process tree:
    // a browser started by the game would keep Steam's "Arma 3 is running" (see startDetached).
    {
        int n = MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, nullptr, 0);
        if (n <= 0) return how;
        std::wstring w((size_t)n, L'\0');
        MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, &w[0], n);
        w.resize(wcslen(w.c_str()));
        startDetachedAsync(w, L"", true, "openConsole");
    }
    return how;
}

// Workshop page of a missing mod. SQF gives only the numeric Workshop id; the URL is built here on a
// fixed https host, so nothing from the wire or a mission script can make the game open another
// address. At most 6 pages per 10 s. EEM_OPEN_CAPTURE records the URL instead of opening it.
static bool validWorkshopId(const std::string &id) {
    if (id.empty() || id.size() > 20) return false;
    for (char ch : id) if (ch < '0' || ch > '9') return false;
    return id.find_first_not_of('0') != std::string::npos;
}
static std::string openWorkshop(const std::string &idIn) {
    static std::mutex mu;
    static std::deque<std::chrono::steady_clock::time_point> recent;
    std::string id = trimQ(idIn);
    if (!validWorkshopId(id)) { logLine("INFO", "url.workshop refused: not a Workshop id"); return "error:bad-id"; }
    {
        std::lock_guard<std::mutex> lk(mu);
        auto now = std::chrono::steady_clock::now();
        while (!recent.empty() && now - recent.front() > std::chrono::seconds(10)) recent.pop_front();
        if (recent.size() >= 6) { logLine("INFO", "url.workshop refused: rate-limited"); return "error:rate-limited"; }
        recent.push_back(now);
    }
    std::string url = "https://steamcommunity.com/sharedfiles/filedetails/?id=" + id;
    char cap[MAX_PATH] = {0};
    if (GetEnvironmentVariableA("EEM_OPEN_CAPTURE", cap, sizeof(cap)) > 0) {
        FILE *f = nullptr;
        if (fopen_s(&f, cap, "ab") == 0 && f) { fprintf(f, "%s\n", url.c_str()); fclose(f); }
        logLine("INFO", "url.workshop (captured) " + url);
        return "ok";
    }
    logLine("INFO", "url.workshop " + url);
    startDetachedAsync(std::wstring(url.begin(), url.end()), L"", true, "url.workshop");
    return "ok";
}

// ---------------- intent -----------------------------------------------------
// The launch order is a small JSON object {serverUrl, sessionId|code, name, world, ...}
// written before the game starts. Lookup order (first file that exists wins):
//   1. EEM_INTENT_DIR\eem_launch.json            (test override)
//   2. %LOCALAPPDATA%\EEM\intents\<profile>.json (one file per Arma profile -name, so two
//      instances on one PC never race for one file; profile = the optional call argument)
//   3. %LOCALAPPDATA%\EEM\intents\default.json   (launch without -name)
//   4. legacy eem_launch.json next to this DLL, then in %LOCALAPPDATA%\Arma 3
// Every file opened is size-capped, freshness-checked, validated and DELETED in the
// same call, so it is acted on exactly once and a crashed run cannot replay a stale
// join days later. SQF parses and validates the fields again.
static bool validProfileName(const std::string &p) {
    if (p.empty() || p.size() > 64) return false;
    for (char c : p) {
        bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == ' ' || c == '_' || c == '.' || c == '-';
        if (!ok) return false;
    }
    return true;
}
static std::string readIntent(const std::string &profileArg) {
    std::vector<std::string> paths;
    char ov[MAX_PATH] = {0};
    if (GetEnvironmentVariableA("EEM_INTENT_DIR", ov, MAX_PATH) > 0) paths.push_back(std::string(ov) + "\\eem_launch.json");  // test hook
    char la[MAX_PATH] = {0};
    bool haveLa = GetEnvironmentVariableA("LOCALAPPDATA", la, MAX_PATH) > 0;
    std::string profile = trimQ(profileArg);
    if (!profile.empty() && !validProfileName(profile)) {
        logLine("INFO", "intent: profile name refused (not ^[A-Za-z0-9 _.-]{1,64}$), ignored");
        profile.clear();
    }
    if (haveLa) {
        std::string idir = std::string(la) + "\\EEM\\intents\\";
        if (!profile.empty()) paths.push_back(idir + profile + ".json");
        paths.push_back(idir + "default.json");
    }
    HMODULE hm = nullptr;
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           (LPCSTR)&readIntent, &hm)) {
        char mp[MAX_PATH] = {0};
        DWORD n = GetModuleFileNameA(hm, mp, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            std::string d(mp, n);
            size_t sl = d.find_last_of("\\/");
            if (sl != std::string::npos) paths.push_back(d.substr(0, sl) + "\\eem_launch.json");
        }
    }
    if (haveLa) paths.push_back(std::string(la) + "\\Arma 3\\eem_launch.json");
    for (const std::string &path : paths) {
        WIN32_FILE_ATTRIBUTE_DATA fa;
        if (!GetFileAttributesExA(path.c_str(), GetFileExInfoStandard, &fa)) continue;
        if (fa.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        ULARGE_INTEGER sz; sz.HighPart = fa.nFileSizeHigh; sz.LowPart = fa.nFileSizeLow;
        FILETIME nowFt; GetSystemTimeAsFileTime(&nowFt);
        ULARGE_INTEGER now, mt; now.HighPart = nowFt.dwHighDateTime; now.LowPart = nowFt.dwLowDateTime;
        mt.HighPart = fa.ftLastWriteTime.dwHighDateTime; mt.LowPart = fa.ftLastWriteTime.dwLowDateTime;
        bool tooBig = sz.QuadPart == 0 || sz.QuadPart > 4096;
        bool old = now.QuadPart > mt.QuadPart && (now.QuadPart - mt.QuadPart) > 15ull * 60ull * 10000000ull;
        std::string content;
        if (!tooBig && !old) {
            FILE *f = nullptr;
            if (fopen_s(&f, path.c_str(), "rb") == 0 && f) {
                char buf[4100]; size_t r = fread(buf, 1, 4097, f); fclose(f);
                if (r > 0 && r <= 4096) content.assign(buf, r);
            }
        }
        DeleteFileA(path.c_str());  // consumed, refused or stale: never read twice
        size_t a = content.find_first_not_of(" \t\r\n"), b = content.find_last_not_of(" \t\r\n");
        if (a == std::string::npos) { logLine("INFO", "intent file refused (empty, too big or stale), deleted"); continue; }
        content = content.substr(a, b - a + 1);
        if (content.size() >= 3 && (unsigned char)content[0] == 0xEF && (unsigned char)content[1] == 0xBB && (unsigned char)content[2] == 0xBF) content = content.substr(3);
        if (content.empty() || content.front() != '{' || content.back() != '}') { logLine("INFO", "intent file refused (not an object), deleted"); continue; }
        for (char &ch : content) if (ch == '\r' || ch == '\n') ch = ' ';
        logLine("INFO", "intent consumed from " + path + " bytes=" + std::to_string(content.size()));
        return content;
    }
    return "";
}

static std::string findInstalledApp();
struct AppCand;
static bool bestApp(AppCand &best, std::string &all);
static std::string bestAppExe();
// ---------------- bundled local server (LAN host mode) -----------------------
// server.start [port] / server.stop / server.status / server.token / server.addrs
// Runs <this DLL's folder>\bin\eem-server.exe (or bin\eem-launcher.exe --eem-server) as a
// child process, bound to the LAN (--lan), data under %LOCALAPPDATA%\EEM\local-server.
//  - The admin token is generated once (BCryptGenRandom, 144 bits), kept in
//    %LOCALAPPDATA%\EEM\local-server.token, handed to the child through its ENVIRONMENT
//    (argv is readable by every process on the machine) and never logged.
//  - The child lives in a Job Object with KILL_ON_JOB_CLOSE: when the game exits, crashes or
//    is killed, the last handle to the job closes and Windows kills the server with it.
//  - Nothing here takes a path or a command from SQF: only an optional port number.
static std::mutex g_srvMu;
static HANDLE g_srvProc = nullptr;
static HANDLE g_srvJob = nullptr;
static DWORD g_srvPid = 0;
static int g_srvPort = 0;

static std::string envVar(const char *n) {
    char b[MAX_PATH * 2] = {0};
    DWORD r = GetEnvironmentVariableA(n, b, sizeof(b));
    return (r > 0 && r < sizeof(b)) ? std::string(b) : std::string();
}
static std::string eemHome() {
    std::string la = envVar("LOCALAPPDATA");
    if (la.empty()) { std::string up = envVar("USERPROFILE"); if (up.empty()) return ""; la = up + "\\AppData\\Local"; }
    std::string d = la + "\\EEM";
    CreateDirectoryA(d.c_str(), nullptr);
    return d;
}
static std::string dllDir() {
    HMODULE m = nullptr;
    if (!GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)&dllDir, &m)) return "";
    char p[MAX_PATH] = {0};
    DWORD n = GetModuleFileNameA(m, p, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) return "";
    std::string s(p, n);
    size_t k = s.find_last_of("\\/");
    return k == std::string::npos ? "" : s.substr(0, k);
}
static bool fileExists(const std::string &p) { DWORD a = GetFileAttributesA(p.c_str()); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }
static std::string srvToken() {
    std::string home = eemHome();
    if (home.empty()) return "";
    std::string f = home + "\\local-server.token";
    FILE *fp = nullptr;
    if (fopen_s(&fp, f.c_str(), "rb") == 0 && fp) {
        char b[128] = {0}; size_t n = fread(b, 1, sizeof(b) - 1, fp); fclose(fp);
        std::string t(b, n);
        bool ok = t.size() >= 32 && t.size() <= 64;
        for (char c : t) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) ok = false;
        if (ok) return t;
    }
    uint8_t rnd[18];
    if (BCryptGenRandom(nullptr, rnd, sizeof(rnd), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return "";
    static const char *hx = "0123456789abcdef";
    std::string t;
    for (uint8_t b : rnd) { t += hx[b >> 4]; t += hx[b & 15]; }
    if (fopen_s(&fp, f.c_str(), "wb") != 0 || !fp) return "";
    fwrite(t.data(), 1, t.size(), fp); fclose(fp);
    return t;
}
/** GET /v1/health on loopback, 400 ms budget. True only on an HTTP 200. */
static bool srvHealthy(int port) {
    ensureWSA();
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return false;
    DWORD to = 400;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&to, sizeof(to));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&to, sizeof(to));
    sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bool ok = false;
    if (connect(s, (sockaddr *)&a, sizeof(a)) == 0) {
        const char *rq = "GET /v1/health HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
        send(s, rq, (int)strlen(rq), 0);
        char b[64] = {0};
        int n = recv(s, b, sizeof(b) - 1, 0);
        ok = n >= 12 && memcmp(b, "HTTP/1.", 7) == 0 && b[9] == '2' && b[10] == '0' && b[11] == '0';
    }
    closesocket(s);
    return ok;
}
static bool portAnswers(int port) {
    ensureWSA();
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return false;
    DWORD to = 300;
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&to, sizeof(to));
    sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bool ok = connect(s, (sockaddr *)&a, sizeof(a)) == 0;
    closesocket(s);
    return ok;
}
static bool srvAlive() { return g_srvProc && WaitForSingleObject(g_srvProc, 0) == WAIT_TIMEOUT; }
static void srvClose() { if (g_srvProc) { CloseHandle(g_srvProc); g_srvProc = nullptr; } g_srvPid = 0; }

// ---------------- hosting.json: one server and at most one tunnel per PC ------------------------
// Shared with the app (launcher/src/hosting.ts, same format and rules; EEM_EXTENSION_SPEC.md "Hosting").
// Learned from a PC with two servers at once (the game's on 8090, the app's on 8091): whoever starts the
// server owns it and writes %LOCALAPPDATA%\EEM\hosting.json; the other side ATTACHES instead of starting a
// second one. An owner whose pid is dead, or whose running server no longer answers /health, is stale.
// Read: every field validated, unknown ones dropped. Write: under hosting.lock (CREATE_NEW; a lock older
// than 5 s is a crashed writer and is taken over), tmp file then MoveFileEx. The token is never in the file.
static std::string srvAddrs();
struct HostState {
    std::string owner; DWORD pid = 0;
    std::string sState = "stopped"; int port = 0; std::vector<std::string> lan; std::string tokenFile;
    std::string tState = "stopped", tUrl, tErr;
    std::string shared, mode, sid, scode, stitle;
};
struct JsonFlat { std::map<std::string, std::string> str, raw; std::map<std::string, std::vector<std::string>> arr; };
static void jfWs(const std::string &s, size_t &i) { while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++; }
static bool jfStr(const std::string &s, size_t &i, std::string &out) {
    if (i >= s.size() || s[i] != '"') return false;
    i++; out.clear();
    while (i < s.size()) {
        char c = s[i++];
        if (c == '"') return true;
        if (c != '\\') { out += c; continue; }
        if (i >= s.size()) return false;
        char e = s[i++];
        if (e == 'u') { if (i + 4 > s.size()) return false; unsigned v = (unsigned)strtoul(s.substr(i, 4).c_str(), nullptr, 16); i += 4; out += v < 0x80 ? (char)v : '?'; }
        else if (e == 'n' || e == 'r' || e == 't' || e == 'b' || e == 'f') out += ' ';
        else out += e;
    }
    return false;
}
/** A small JSON reader: strings and scalars flattened to "a.b" keys, arrays of strings kept. Depth <= 8. */
static bool jfVal(const std::string &s, size_t &i, const std::string &path, JsonFlat &o, int depth) {
    if (depth > 8) return false;
    jfWs(s, i);
    if (i >= s.size()) return false;
    char c = s[i];
    if (c == '{') {
        i++; jfWs(s, i);
        if (i < s.size() && s[i] == '}') { i++; return true; }
        for (;;) {
            std::string k; jfWs(s, i);
            if (!jfStr(s, i, k)) return false;
            jfWs(s, i);
            if (i >= s.size() || s[i] != ':') return false;
            i++;
            if (!jfVal(s, i, path.empty() ? k : path + "." + k, o, depth + 1)) return false;
            jfWs(s, i);
            if (i < s.size() && s[i] == ',') { i++; continue; }
            if (i < s.size() && s[i] == '}') { i++; return true; }
            return false;
        }
    }
    if (c == '[') {
        i++; jfWs(s, i);
        if (i < s.size() && s[i] == ']') { i++; return true; }
        for (;;) {
            jfWs(s, i);
            if (i < s.size() && s[i] == '"') {
                std::string v; if (!jfStr(s, i, v)) return false;
                auto &a = o.arr[path]; if (a.size() < 32) a.push_back(v);
            } else if (!jfVal(s, i, "\x01", o, depth + 1)) return false;
            jfWs(s, i);
            if (i < s.size() && s[i] == ',') { i++; continue; }
            if (i < s.size() && s[i] == ']') { i++; return true; }
            return false;
        }
    }
    if (c == '"') { std::string v; if (!jfStr(s, i, v)) return false; o.str[path] = v; return true; }
    size_t b = i;
    while (i < s.size() && (isalnum((unsigned char)s[i]) || s[i] == '-' || s[i] == '+' || s[i] == '.')) i++;
    if (i == b) return false;
    o.raw[path] = s.substr(b, i - b);
    return true;
}
static bool charsIn(const std::string &s, size_t max, bool alnum, const char *extra) {
    if (s.size() > max) return false;
    for (char c : s) {
        bool ok = alnum && (isalnum((unsigned char)c) != 0) && (unsigned char)c < 0x80;
        if (!ok && extra && c && strchr(extra, c)) ok = true;
        if (!ok) return false;
    }
    return true;
}
static bool isIPv4(const std::string &s) {
    if (s.size() < 7 || s.size() > 15) return false;
    int parts = 0, run = 0, val = 0;
    for (char c : s) {
        if (c == '.') { if (run == 0) return false; parts++; run = 0; val = 0; }
        else if (c >= '0' && c <= '9') { if (++run > 3) return false; val = val * 10 + (c - '0'); if (val > 255) return false; }
        else return false;
    }
    return run > 0 && parts == 3;
}
/** (?:[a-z0-9]+-)+[a-z0-9]+ : what cloudflared prints for a quick tunnel (same rule as the app). */
static bool tunLabelOk(const std::string &m) {
    if (m.empty() || m.size() > 120) return false;
    bool hy = false; char prev = '-';
    for (char c : m) {
        bool al = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
        if (c == '-') { if (prev == '-') return false; hy = true; } else if (!al) return false;
        prev = c;
    }
    return hy && prev != '-';
}
static const char *kTryCf = ".trycloudflare.com";
static bool tunUrlOk(const std::string &u) {
    if (u.compare(0, 6, "wss://") != 0 || u.size() < 6 + 18 || u.compare(u.size() - 18, 18, kTryCf) != 0) return false;
    return tunLabelOk(u.substr(6, u.size() - 6 - 18));
}
/** ws:// or wss:// address without credentials, spaces or control characters; trailing '/' dropped. "" when invalid. */
static std::string cleanWsUrl(const std::string &in) {
    std::string u = in;
    while (!u.empty() && u.back() == '/') u.pop_back();
    if (u.size() > 200) return "";
    size_t p = u.compare(0, 5, "ws://") == 0 ? 5 : (u.compare(0, 6, "wss://") == 0 ? 6 : 0);
    if (!p || p >= u.size() || u[p] == '/' || u[p] == ':') return "";
    for (char c : u) if ((unsigned char)c <= 0x20 || c == '@' || c == '\\' || c == '"' || (unsigned char)c >= 0x7f) return "";
    return u;
}
static bool rawInt(const JsonFlat &o, const char *k, long long lo, long long hi, long long &out) {
    auto it = o.raw.find(k);
    if (it == o.raw.end() || it->second.empty() || it->second.size() > 15) return false;
    for (char c : it->second) if (c < '0' || c > '9') return false;
    long long v = _atoi64(it->second.c_str());
    if (v < lo || v > hi) return false;
    out = v; return true;
}
static std::string hostFile() { std::string h = eemHome(); return h.empty() ? "" : h + "\\hosting.json"; }
static HostState hostRead() {
    HostState h;
    std::string f = hostFile();
    if (f.empty()) return h;
    FILE *fp = nullptr;
    if (fopen_s(&fp, f.c_str(), "rb") != 0 || !fp) return h;
    std::string txt; char b[4096]; size_t n;
    while ((n = fread(b, 1, sizeof(b), fp)) > 0 && txt.size() <= 65536) txt.append(b, n);
    fclose(fp);
    if (txt.size() > 65536) return h;
    if (txt.size() >= 3 && (unsigned char)txt[0] == 0xEF && (unsigned char)txt[1] == 0xBB && (unsigned char)txt[2] == 0xBF) txt.erase(0, 3);
    JsonFlat o; size_t i = 0;
    if (txt.empty() || txt[txt.find_first_not_of(" \t\r\n")] != '{' || !jfVal(txt, i, "", o, 0)) return h;
    auto S = [&](const char *k) -> std::string { auto it = o.str.find(k); return it == o.str.end() ? std::string() : it->second; };
    long long v = 0;
    std::string ow = S("owner"); h.owner = (ow == "app" || ow == "game") ? ow : "";
    if (rawInt(o, "pid", 1, 0xFFFFFFFFLL, v)) h.pid = (DWORD)v;
    std::string ss = S("server.state"); h.sState = (ss == "starting" || ss == "running") ? ss : "stopped";
    if (rawInt(o, "server.port", 1, 65535, v)) h.port = (int)v;
    auto la = o.arr.find("server.lanAddrs");
    if (la != o.arr.end()) for (auto &a : la->second) if (isIPv4(a) && h.lan.size() < 8) h.lan.push_back(a);
    std::string tf = S("server.tokenFile"); if (tf.size() <= 400) h.tokenFile = tf;
    std::string ts = S("tunnel.state"); h.tState = (ts == "starting" || ts == "up" || ts == "failed") ? ts : "stopped";
    std::string tu = S("tunnel.url"); if (tunUrlOk(tu)) h.tUrl = tu;
    std::string te = S("tunnel.error"); if (charsIn(te, 40, false, "abcdefghijklmnopqrstuvwxyz0123456789-")) h.tErr = te;
    h.shared = cleanWsUrl(S("shared.url"));
    std::string md = S("mode"); h.mode = (md == "lan" || md == "tunnel" || md == "shared") ? md : "";
    std::string si = S("session.id"); if (charsIn(si, 64, true, "_-")) h.sid = si;
    std::string sc = S("session.code"); if (charsIn(sc, 16, true, nullptr)) h.scode = sc;
    std::string st = S("session.title"); if (st.size() <= 80) { for (char &c : st) if ((unsigned char)c < 0x20) c = ' '; h.stitle = st; }
    return h;
}
static long long nowEpochMs() {
    FILETIME ft; GetSystemTimeAsFileTime(&ft);
    ULONGLONG t = ((ULONGLONG)ft.dwHighDateTime << 32) | ft.dwLowDateTime;
    return (long long)((t - 116444736000000000ULL) / 10000ULL);
}
static std::string hostJson(const HostState &h) {
    std::string lan;
    for (auto &a : h.lan) lan += (lan.empty() ? "\"" : ",\"") + a + "\"";
    return "{\n  \"v\": 1,\n  \"owner\": \"" + h.owner + "\",\n  \"pid\": " + std::to_string(h.pid) +
        ",\n  \"server\": {\"state\": \"" + h.sState + "\", \"port\": " + std::to_string(h.port) + ", \"lanAddrs\": [" + lan +
        "], \"tokenFile\": \"" + jsonEscape(h.tokenFile) + "\"},\n  \"tunnel\": {\"state\": \"" + h.tState + "\", \"url\": \"" + jsonEscape(h.tUrl) +
        "\", \"error\": \"" + jsonEscape(h.tErr) + "\"},\n  \"shared\": {\"url\": \"" + jsonEscape(h.shared) + "\"},\n  \"mode\": \"" + h.mode +
        "\",\n  \"session\": {\"id\": \"" + jsonEscape(h.sid) + "\", \"code\": \"" + jsonEscape(h.scode) + "\", \"title\": \"" + jsonEscape(h.stitle) +
        "\"},\n  \"updatedAt\": " + std::to_string(nowEpochMs()) + "\n}\n";
}
struct HostLock {
    HANDLE h = INVALID_HANDLE_VALUE;
    HostLock() {
        std::string home = eemHome();
        if (home.empty()) return;
        std::wstring p = widen(home + "\\hosting.lock");
        for (int n = 0; n < 50; n++) {
            h = CreateFileW(p.c_str(), GENERIC_WRITE, FILE_SHARE_DELETE, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
            if (h != INVALID_HANDLE_VALUE) return;
            WIN32_FILE_ATTRIBUTE_DATA ad;
            if (GetFileAttributesExW(p.c_str(), GetFileExInfoStandard, &ad)) {
                FILETIME now; GetSystemTimeAsFileTime(&now);
                ULONGLONG a = ((ULONGLONG)ad.ftLastWriteTime.dwHighDateTime << 32) | ad.ftLastWriteTime.dwLowDateTime;
                ULONGLONG b = ((ULONGLONG)now.dwHighDateTime << 32) | now.dwLowDateTime;
                if (b > a && b - a > 50000000ULL) { DeleteFileW(p.c_str()); logLine("INFO", "hosting: took over a stale hosting.lock"); continue; }
            }
            Sleep(20);
        }
        logLine("INFO", "hosting: hosting.lock busy for 1 s, writing without it");
    }
    ~HostLock() { if (h != INVALID_HANDLE_VALUE) CloseHandle(h); }
};
static void hostWrite(const HostState &h) {
    std::string f = hostFile();
    if (f.empty()) return;
    std::string tmp = f + "." + std::to_string(GetCurrentProcessId()) + ".tmp";
    FILE *fp = nullptr;
    if (fopen_s(&fp, tmp.c_str(), "wb") != 0 || !fp) { logLine("INFO", "hosting: cannot write the tmp file"); return; }
    std::string j = hostJson(h);
    fwrite(j.data(), 1, j.size(), fp); fclose(fp);
    for (int n = 0; n < 5; n++) { if (MoveFileExA(tmp.c_str(), f.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return; Sleep(10); }
    DeleteFileA(tmp.c_str());
    logLine("INFO", "hosting: cannot replace hosting.json");
}
/** Read, change, write under the lock: the app's fields (mode, shared, session) are never lost. */
static HostState hostUpdate(const std::function<void(HostState &)> &fn) {
    HostLock L;
    HostState h = hostRead();
    fn(h);
    hostWrite(h);
    return h;
}
static bool hostMine(const HostState &h) { return h.owner == "game" && h.pid == GetCurrentProcessId(); }
static void hostClearRun(HostState &x) {
    x.owner.clear(); x.pid = 0;
    x.sState = "stopped"; x.port = 0; x.lan.clear(); x.tokenFile.clear();
    x.tState = "stopped"; x.tUrl.clear(); x.tErr.clear();
}
static bool pidAlive(DWORD pid) {
    if (!pid) return false;
    if (pid == GetCurrentProcessId()) return true;
    HANDLE p = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!p) return GetLastError() == ERROR_ACCESS_DENIED;
    bool a = WaitForSingleObject(p, 0) == WAIT_TIMEOUT;
    CloseHandle(p);
    return a;
}
/** hosting.json as it really is: a dead owner, or a "running" server that no longer answers, reads as nothing running.
 *  Our own "starting" server that now answers is recorded as "running". */
static HostState hostLive(bool *staleOut = nullptr) {
    HostState h = hostRead();
    bool stale = false;
    if (!h.owner.empty()) {
        if (!pidAlive(h.pid)) stale = true;
        else if (h.sState == "running" && !srvHealthy(h.port)) stale = true;
    }
    if (stale) hostClearRun(h);
    else if (hostMine(h) && h.sState == "starting" && h.port && srvHealthy(h.port)) {
        h = hostUpdate([](HostState &x) { if (hostMine(x) && x.sState == "starting") x.sState = "running"; });
    }
    if (staleOut) *staleOut = stale;
    return h;
}
static std::vector<std::string> hostInvite(const HostState &h) {
    std::vector<std::string> out;
    auto add = [&](const std::string &u) { if (!u.empty() && std::find(out.begin(), out.end(), u) == out.end()) out.push_back(u); };
    if (h.tState == "up") add(h.tUrl);
    add(h.shared);
    if (h.sState == "running" && h.port) for (auto &a : h.lan) add("ws://" + a + ":" + std::to_string(h.port));
    return out;
}
static std::vector<std::string> splitComma(const std::string &s) {
    std::vector<std::string> out; size_t a = 0;
    while (a <= s.size()) {
        size_t b = s.find(',', a); if (b == std::string::npos) b = s.size();
        std::string p = s.substr(a, b - a);
        if (isIPv4(p) && out.size() < 8) out.push_back(p);
        a = b + 1;
    }
    return out;
}
// Attached: this game uses a server it did not start (the app's, another game's, or an unrecorded EEM). Under g_srvMu.
static std::string g_attOwner, g_attTokenFile;
static int g_attPort = 0;
static DWORD g_attPid = 0;
static void attClear() { g_attOwner.clear(); g_attTokenFile.clear(); g_attPort = 0; g_attPid = 0; }

/** The kill-on-close job shared by the embedded server and the tunnel: both die with the game. Under g_srvMu. */
static HANDLE ensureJob() {
    if (!g_srvJob) {
        g_srvJob = CreateJobObjectW(nullptr, nullptr);
        if (g_srvJob) {
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{};
            li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(g_srvJob, JobObjectExtendedLimitInformation, &li, sizeof(li));
        }
    }
    return g_srvJob;
}
/** Free for a server: nothing answers, and both 127.0.0.1 and 0.0.0.0 can be bound (Windows lets 0.0.0.0 bind
 *  next to a socket on 127.0.0.1:port, so one check is not enough). */
static bool portBindable(int port, u_long addr) {
    ensureWSA();
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return false;
    BOOL ex = TRUE;
    setsockopt(s, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&ex, sizeof(ex));
    sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(addr);
    bool ok = bind(s, (sockaddr *)&a, sizeof(a)) == 0;
    closesocket(s);
    return ok;
}
static bool portFreeBoth(int port) { return !portAnswers(port) && portBindable(port, INADDR_LOOPBACK) && portBindable(port, INADDR_ANY); }

// ---- cloudflared quick tunnel (tunnel.start / tunnel.stop / tunnel.status) ----
// Fixed paths only: the pin is <mod>\bin\setup\cloudflared.json or <app>\setup\cloudflared.json (the same file the
// app's verified downloader reads), the program is %LOCALAPPDATA%\EEM\tools\cloudflared.exe or <app>\tools\cloudflared.exe,
// and it runs only when its SHA-256 matches the pin. No download here: the app installs it. Fixed argv; the port is
// the one this game's server is bound to. Test hook: EEM_TUNNEL_TEST_DIR=<dir with cloudflared.exe + cloudflared.json>
// (the hash is still checked). The public URL is returned to SQF and written to hosting.json, never logged.
static std::mutex g_tunMu;
static HANDLE g_tunProc = nullptr;
static std::string g_tunState = "stopped", g_tunUrl, g_tunErr;
static ULONGLONG g_tunStarted = 0;
static unsigned g_tunGen = 0;

static std::string tunFindHost(const std::string &s) {
    size_t a = 0;
    while ((a = s.find("https://", a)) != std::string::npos) {
        a += 8;
        size_t e = a;
        while (e < s.size() && ((s[e] >= 'a' && s[e] <= 'z') || (s[e] >= '0' && s[e] <= '9') || s[e] == '-')) e++;
        if (s.compare(e, 18, kTryCf) == 0 && tunLabelOk(s.substr(a, e - a))) return s.substr(a, e - a) + kTryCf;
    }
    return "";
}
static std::string readSmall(const std::string &f, size_t max) {
    FILE *fp = nullptr;
    if (fopen_s(&fp, f.c_str(), "rb") != 0 || !fp) return "";
    std::string t; char b[4096]; size_t n;
    while ((n = fread(b, 1, sizeof(b), fp)) > 0 && t.size() <= max) t.append(b, n);
    fclose(fp);
    return t.size() > max ? "" : t;
}
/** "" and exe set when a verified cloudflared exists; else error:no-pin | error:not-installed | error:hash-mismatch. */
static std::string tunLocate(std::string &exe) {
    std::vector<std::string> pins, exes;
    std::string test = envVar("EEM_TUNNEL_TEST_DIR");
    if (!test.empty()) { pins.push_back(test + "\\cloudflared.json"); exes.push_back(test + "\\cloudflared.exe"); }
    else {
        std::string d = dllDir();
        if (!d.empty()) pins.push_back(d + "\\bin\\setup\\cloudflared.json");
        std::string app = bestAppExe();
        size_t k = app.find_last_of("\\/");
        std::string ad = k == std::string::npos ? "" : app.substr(0, k);
        if (!ad.empty()) pins.push_back(ad + "\\setup\\cloudflared.json");
        std::string h = eemHome();
        if (!h.empty()) exes.push_back(h + "\\tools\\cloudflared.exe");
        if (!ad.empty()) exes.push_back(ad + "\\tools\\cloudflared.exe");
    }
    std::string pin;
    for (auto &p : pins) {
        std::string t = readSmall(p, 16384);
        JsonFlat o; size_t i = 0;
        if (t.empty() || !jfVal(t, i, "", o, 0)) continue;
        auto it = o.str.find("sha256");
        if (it != o.str.end() && it->second.size() == 64 && charsIn(it->second, 64, false, "0123456789abcdef")) { pin = it->second; break; }
    }
    if (pin.empty()) return "error:no-pin";
    bool any = false;
    for (auto &e : exes) {
        if (!fileExists(e)) continue;
        any = true;
        std::string data = readSmall(e, 256u * 1024u * 1024u);
        if (!data.empty() && sha256hex(data) == pin) { exe = e; return ""; }
        logLine("INFO", "tunnel: " + e + " does not match the pinned SHA-256, not run");
    }
    return any ? "error:hash-mismatch" : "error:not-installed";
}
static void tunHostSet(const std::string &state, const std::string &url, const std::string &err) {
    hostUpdate([&](HostState &x) { if (hostMine(x)) { x.tState = state; x.tUrl = tunUrlOk(url) ? url : ""; x.tErr = err; } });
}
static void tunReader(HANDLE rd, unsigned gen) {
    std::string buf; char b[1024]; DWORD n = 0;
    while (ReadFile(rd, b, sizeof(b), &n, nullptr) && n > 0) {
        buf.append(b, n);
        if (buf.size() > 16384) buf.erase(0, buf.size() - 8192);
        std::string host = tunFindHost(buf);
        if (host.empty()) continue;
        buf.clear();
        std::string url;
        {
            std::lock_guard<std::mutex> lk(g_tunMu);
            if (gen == g_tunGen && g_tunState == "starting") { g_tunState = "up"; g_tunUrl = "wss://" + host; url = g_tunUrl; }
        }
        if (!url.empty()) { logLine("INFO", "tunnel: up"); tunHostSet("up", url, ""); }
        // keep reading: the child must never block on a full pipe
    }
    CloseHandle(rd);
    bool failed = false;
    {
        std::lock_guard<std::mutex> lk(g_tunMu);
        if (gen == g_tunGen && (g_tunState == "starting" || g_tunState == "up")) { g_tunState = "failed"; g_tunErr = "exited"; g_tunUrl.clear(); failed = true; }
    }
    if (failed) { logLine("INFO", "tunnel: cloudflared exited"); tunHostSet("failed", "", "exited"); }
}
/** Under g_tunMu. True when a running cloudflared was stopped. */
static bool tunKill() {
    bool was = g_tunProc && WaitForSingleObject(g_tunProc, 0) == WAIT_TIMEOUT;
    ++g_tunGen;
    if (g_tunProc) {
        if (was) { TerminateProcess(g_tunProc, 0); WaitForSingleObject(g_tunProc, 2000); }
        CloseHandle(g_tunProc); g_tunProc = nullptr;
    }
    g_tunState = "stopped"; g_tunUrl.clear(); g_tunErr.clear();
    return was;
}
static std::string tunStart() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    int port = 0;
    if (srvAlive()) port = g_srvPort;
    else {
        HostState h = hostLive();
        if (!h.owner.empty() && !hostMine(h)) {
            if (h.tState == "up" || h.tState == "starting") return "attached|" + h.tUrl + "|" + h.owner;
            return "error:not-owner|" + h.owner;
        }
        if (g_attOwner == "other") return "error:not-owner|other";
        return "error:no-server";
    }
    std::lock_guard<std::mutex> lt(g_tunMu);
    if (g_tunProc && WaitForSingleObject(g_tunProc, 0) == WAIT_TIMEOUT) return "already|" + g_tunUrl;
    if (g_tunProc) { CloseHandle(g_tunProc); g_tunProc = nullptr; }
    std::string exe;
    std::string err = tunLocate(exe);
    if (!err.empty()) { logLine("INFO", "tunnel.start " + err); tunHostSet("failed", "", err.substr(6)); return err; }
    HANDLE job = ensureJob();
    if (!job) return "error:job-0";
    SECURITY_ATTRIBUTES sa{sizeof(sa), nullptr, TRUE};
    HANDLE rd = nullptr, wr = nullptr;
    if (!CreatePipe(&rd, &wr, &sa, 0)) return "error:spawn-" + std::to_string(GetLastError());
    SetHandleInformation(rd, HANDLE_FLAG_INHERIT, 0);
    HANDLE hnul = CreateFileA("NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);
    if (hnul == INVALID_HANDLE_VALUE) { CloseHandle(rd); CloseHandle(wr); return "error:spawn-nul"; }
    SIZE_T asz = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &asz);
    std::vector<char> abuf(asz);
    LPPROC_THREAD_ATTRIBUTE_LIST al = (LPPROC_THREAD_ATTRIBUTE_LIST)abuf.data();
    if (!InitializeProcThreadAttributeList(al, 1, 0, &asz)) { CloseHandle(rd); CloseHandle(wr); CloseHandle(hnul); return "error:spawn-attr"; }
    HANDLE inherit[2] = { wr, hnul };
    UpdateProcThreadAttribute(al, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, sizeof(inherit), nullptr, nullptr);
    STARTUPINFOEXW si{};
    si.StartupInfo.cb = sizeof(si);
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.StartupInfo.wShowWindow = SW_HIDE;
    si.StartupInfo.hStdInput = hnul; si.StartupInfo.hStdOutput = wr; si.StartupInfo.hStdError = wr;
    si.lpAttributeList = al;
    std::wstring cmd = widen("\"" + exe + "\" tunnel --no-autoupdate --url http://127.0.0.1:" + std::to_string(port));
    std::vector<wchar_t> cl(cmd.begin(), cmd.end()); cl.push_back(L'\0');
    std::wstring cwd = widen(eemHome());
    PROCESS_INFORMATION pi{};
    BOOL okc = CreateProcessW(nullptr, cl.data(), nullptr, nullptr, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, cwd.empty() ? nullptr : cwd.c_str(), &si.StartupInfo, &pi);
    DWORD cerr = okc ? 0 : GetLastError();
    DeleteProcThreadAttributeList(al);
    CloseHandle(wr); CloseHandle(hnul);
    if (!okc) { CloseHandle(rd); logLine("INFO", "tunnel.start CreateProcess failed " + std::to_string(cerr)); return "error:spawn-" + std::to_string(cerr); }
    if (!AssignProcessToJobObject(job, pi.hProcess)) {
        DWORD e = GetLastError();
        TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); CloseHandle(rd);
        logLine("INFO", "tunnel.start AssignProcessToJobObject failed " + std::to_string(e));
        return "error:job-" + std::to_string(e);
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    g_tunProc = pi.hProcess;
    g_tunState = "starting"; g_tunUrl.clear(); g_tunErr.clear();
    g_tunStarted = GetTickCount64();
    unsigned gen = ++g_tunGen;
    std::thread(tunReader, rd, gen).detach();
    tunHostSet("starting", "", "");
    logLine("INFO", "tunnel.start pid=" + std::to_string(pi.dwProcessId) + " port=" + std::to_string(port));
    return "starting|" + std::to_string(port);
}
static std::string tunStop() {
    bool was;
    { std::lock_guard<std::mutex> lt(g_tunMu); was = tunKill(); }
    if (was) { logLine("INFO", "tunnel.stop"); tunHostSet("stopped", "", ""); return "stopped"; }
    HostState h = hostLive();
    if (!h.owner.empty() && !hostMine(h) && (h.tState == "up" || h.tState == "starting")) return "error:not-owner|" + h.owner;
    if (hostMine(h) && h.tState != "stopped") tunHostSet("stopped", "", "");
    return "not-running";
}
// <state>|<url>|<owner>|<error>
static std::string tunStatus() {
    std::string st, url, err; bool timedOut = false, mine = false;
    {
        std::lock_guard<std::mutex> lt(g_tunMu);
        if (g_tunProc && g_tunState == "starting" && GetTickCount64() - g_tunStarted > 45000) {
            TerminateProcess(g_tunProc, 1);
            ++g_tunGen;
            g_tunState = "failed"; g_tunErr = "timeout"; g_tunUrl.clear();
            timedOut = true;
        }
        mine = g_tunState != "stopped";
        st = g_tunState; url = g_tunUrl; err = g_tunErr;
    }
    if (timedOut) { logLine("INFO", "tunnel: no address after 45 s, stopped"); tunHostSet("failed", "", "timeout"); }
    if (mine) return st + "|" + url + "|game|" + err;
    HostState h = hostLive();
    if (!h.owner.empty() && h.tState != "stopped") return h.tState + "|" + h.tUrl + "|" + h.owner + "|" + h.tErr;
    return "stopped|||";
}
static std::string hostingMode(const std::string &modeIn, const std::string &urlIn) {
    std::string mode = trimQ(modeIn), url = trimQ(urlIn);
    if (mode != "lan" && mode != "tunnel" && mode != "shared") return "error:bad-mode";
    std::string clean;
    if (!url.empty()) { clean = cleanWsUrl(url); if (clean.empty()) return "error:bad-url"; }
    hostUpdate([&](HostState &x) { x.mode = mode; if (!url.empty()) x.shared = clean; });
    return "ok";
}
static std::string hostingSession(const std::string &idIn, const std::string &codeIn, const std::string &titleIn) {
    std::string id = trimQ(idIn), code = trimQ(codeIn), title = trimQ(titleIn);
    if (!charsIn(id, 64, true, "_-") || !charsIn(code, 16, true, nullptr) || title.size() > 80) return "error:bad-arg";
    for (char &c : title) if ((unsigned char)c < 0x20) c = ' ';
    hostUpdate([&](HostState &x) { x.sid = id; x.scode = code; x.stitle = title; });
    return "ok";
}
/** The admin token of the server this game attached to: read from the owner's token FILE (never from hosting.json). */
static std::string attachedToken(const std::string &file) {
    size_t k = file.find_last_of("\\/");
    std::string base = lowerA(k == std::string::npos ? file : file.substr(k + 1));
    if (file.size() < 4 || file[1] != ':' || file.find("..") != std::string::npos || (base != "admin.token" && base != "local-server.token")) return "";
    std::string t = readSmall(file, 256);
    while (!t.empty() && (t.back() == '\n' || t.back() == '\r' || t.back() == ' ')) t.pop_back();
    if (t.size() < 12 || t.size() > 128 || !charsIn(t, 128, true, "_-")) return "";
    return t;
}
static std::string srvTokenNow() {
    std::string tf;
    {
        std::lock_guard<std::mutex> lk(g_srvMu);
        if (!g_srvProc && !g_attOwner.empty() && g_attOwner != "other") tf = g_attTokenFile;
    }
    if (!tf.empty()) { std::string t = attachedToken(tf); return t.empty() ? "error:no-token" : t; }
    std::string t = srvToken();
    return t.empty() ? "error:no-token" : t;
}

static std::string srvStart(const std::string &portArg) {
    std::lock_guard<std::mutex> lk(g_srvMu);
    int port = 8090;
    std::string pa = trimQ(portArg);
    if (!pa.empty()) { if (!validPort(pa)) return "error:bad-port"; port = atoi(pa.c_str()); if (port < 1024) return "error:bad-port"; }
    if (srvAlive()) return "already|" + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid);
    srvClose();
    // One server per PC: a live owner in hosting.json (the app, or another game) -> attach, start nothing.
    {
        bool stale = false;
        HostState h = hostLive(&stale);
        if (!h.owner.empty() && !hostMine(h) && h.sState != "stopped" && h.port) {
            g_attOwner = h.owner; g_attPort = h.port; g_attPid = h.pid; g_attTokenFile = h.tokenFile;
            logLine("INFO", "server.start: attached to the " + h.owner + " server on port " + std::to_string(h.port));
            return "attached|" + std::to_string(h.port) + "|" + std::to_string(h.pid) + "|" + h.owner;
        }
        if (stale) { hostUpdate([](HostState &x) { hostClearRun(x); }); logLine("INFO", "server.start: cleared a stale hosting.json"); }
    }
    attClear();
    // The asked port is taken: an EEM answering there is reused (attached as "other"); anything else -> the
    // next free port of port+1..port+10, and the port actually bound is the one returned and recorded.
    if (!portFreeBoth(port)) {
        if (srvHealthy(port)) {
            g_attOwner = "other"; g_attPort = port; g_attPid = 0;
            logLine("INFO", "server.start: an EEM server already answers on port " + std::to_string(port) + ", attached");
            return "attached|" + std::to_string(port) + "|0|other";
        }
        int asked = port; port = 0;
        for (int p = asked + 1; p <= asked + 10 && p <= 65535; p++) if (portFreeBoth(p)) { port = p; break; }
        if (!port) { logLine("INFO", "server.start: ports " + std::to_string(asked) + "-" + std::to_string(asked + 10) + " are all taken"); return "error:no-free-port"; }
        logLine("INFO", "server.start: port " + std::to_string(asked) + " is held by another program, using " + std::to_string(port));
    }
    std::string dir = dllDir();
    if (dir.empty()) return "error:no-dll-dir";
    // Order: the headless server, then the all-in-one app (it holds the server: --eem-server), then
    // an installed app. Only fixed names under the mod's own bin folder / the install folder.
    std::string exe = dir + "\\bin\\eem-server.exe", lead;
    if (!fileExists(exe)) { exe = dir + "\\bin\\EEM.exe"; lead = " --eem-server"; }
    // No app in this mod (a game-folder @EEM, a test build): the newest EEM.exe found (Workshop or installed).
    if (!fileExists(exe)) { exe = bestAppExe(); lead = " --eem-server"; }
    if (!fileExists(exe)) return "error:no-server-binary";
    std::string home = eemHome();
    if (home.empty()) return "error:no-home";
    std::string data = home + "\\local-server";
    CreateDirectoryA(data.c_str(), nullptr);
    std::string tok = srvToken();
    if (tok.empty()) return "error:no-token";

    // Job object: killed with the game, whatever way the game ends.
    if (!ensureJob()) return "error:no-job";

    // stdout/stderr -> server.log (the only handles the child inherits)
    SECURITY_ATTRIBUTES sa{sizeof(sa), nullptr, TRUE};
    std::string logp = data + "\\server.log";
    HANDLE hlog = CreateFileA(logp.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    HANDLE hnul = CreateFileA("NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);
    if (hlog == INVALID_HANDLE_VALUE || hnul == INVALID_HANDLE_VALUE) {
        if (hlog != INVALID_HANDLE_VALUE) CloseHandle(hlog);
        if (hnul != INVALID_HANDLE_VALUE) CloseHandle(hnul);
        return "error:no-log";
    }

    // Environment: ours + the token and port. The token never appears on a command line.
    std::wstring env;
    if (LPWCH blk = GetEnvironmentStringsW()) {
        for (LPWCH p = blk; *p;) {
            size_t n = wcslen(p); std::wstring kv(p, n); p += n + 1;
            if (_wcsnicmp(kv.c_str(), L"EEM_ADMIN_TOKEN=", 16) == 0 || _wcsnicmp(kv.c_str(), L"EEM_PORT=", 9) == 0 || _wcsnicmp(kv.c_str(), L"EEM_EMBEDDED=", 13) == 0) continue;
            env += kv; env.push_back(L'\0');
        }
        FreeEnvironmentStringsW(blk);
    }
    env += widen("EEM_ADMIN_TOKEN=" + tok); env.push_back(L'\0');
    env += widen("EEM_PORT=" + std::to_string(port)); env.push_back(L'\0');
    // The server runs inside this game: the host leaving ends the session for the members (session.closed).
    env += L"EEM_EMBEDDED=1"; env.push_back(L'\0');
    env.push_back(L'\0');

    std::wstring cmd = widen("\"" + exe + "\"" + lead + " --lan --port " + std::to_string(port) + " --data \"" + data + "\"");
    std::wstring cwd = widen(data);

    SIZE_T asz = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &asz);
    std::vector<char> abuf(asz);
    LPPROC_THREAD_ATTRIBUTE_LIST al = (LPPROC_THREAD_ATTRIBUTE_LIST)abuf.data();
    if (!InitializeProcThreadAttributeList(al, 1, 0, &asz)) { CloseHandle(hlog); CloseHandle(hnul); return "error:attr"; }
    HANDLE inherit[2] = { hlog, hnul };
    UpdateProcThreadAttribute(al, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, sizeof(inherit), nullptr, nullptr);
    STARTUPINFOEXW si{};
    si.StartupInfo.cb = sizeof(si);
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.StartupInfo.wShowWindow = SW_HIDE;
    si.StartupInfo.hStdInput = hnul; si.StartupInfo.hStdOutput = hlog; si.StartupInfo.hStdError = hlog;
    si.lpAttributeList = al;
    PROCESS_INFORMATION pi{};
    std::vector<wchar_t> cl(cmd.begin(), cmd.end()); cl.push_back(L'\0');
    // Suspended, then into the job, then resumed: the child can never run outside the job.
    BOOL okc = CreateProcessW(nullptr, cl.data(), nullptr, nullptr, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW | CREATE_SUSPENDED,
        (LPVOID)env.data(), cwd.c_str(), &si.StartupInfo, &pi);
    DWORD cerr = okc ? 0 : GetLastError();
    DeleteProcThreadAttributeList(al);
    CloseHandle(hlog); CloseHandle(hnul);
    if (!okc) { logLine("INFO", "server.start CreateProcess failed " + std::to_string(cerr)); return "error:spawn-" + std::to_string(cerr); }
    if (!AssignProcessToJobObject(g_srvJob, pi.hProcess)) {
        DWORD e = GetLastError();
        TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
        logLine("INFO", "server.start AssignProcessToJobObject failed " + std::to_string(e));
        return "error:job-" + std::to_string(e);
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    g_srvProc = pi.hProcess; g_srvPid = pi.dwProcessId; g_srvPort = port;
    logLine("INFO", "server.start pid=" + std::to_string(g_srvPid) + " port=" + std::to_string(port) + " exe=" + exe);
    std::vector<std::string> lan = splitComma(srvAddrs());
    std::string tokFile = home + "\\local-server.token";
    hostUpdate([&](HostState &x) {
        x.owner = "game"; x.pid = GetCurrentProcessId();
        x.sState = "starting"; x.port = port; x.lan = lan; x.tokenFile = tokFile;
        x.tState = "stopped"; x.tUrl.clear(); x.tErr.clear();
    });
    return "starting|" + std::to_string(port) + "|" + std::to_string(g_srvPid);
}
static std::string srvStop() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    if (!g_srvProc && !g_attOwner.empty()) {
        // Attached: detach only. The server belongs to its owner and keeps running.
        std::string o = g_attOwner;
        attClear();
        logLine("INFO", "server.stop: detached from the " + o + " server (not stopped)");
        return o == "other" ? "not-running" : "error:not-owner|" + o;
    }
    if (!g_srvProc) return "not-running";
    { std::lock_guard<std::mutex> lt(g_tunMu); if (tunKill()) logLine("INFO", "server.stop: tunnel stopped with the server"); }
    bool was = srvAlive();
    // When this game is joined to its own server, leave first: the server then sends session.closed
    // (host-left, kept) to the members before it is killed. Bounded: at most about 1 s on the game thread.
    // A game that exits (Job object) cannot do this; the members fall back on their 20 s watch.
    if (was) {
        std::string sid; bool mine = false;
        {
            std::lock_guard<std::mutex> lk2(g_mu);
            mine = g_wsUp.load() && (g_cfg.host == "127.0.0.1" || g_cfg.host == "localhost") && g_cfg.port == std::to_string(g_srvPort);
            sid = g_cfg.sessionId;
        }
        if (mine && pushOutbox("{\"v\":1,\"kind\":\"session.leave\",\"sessionId\":\"" + jsonEscape(sid) + "\"}")) {
            auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(800);
            for (;;) {
                bool empty;
                { std::lock_guard<std::mutex> lk3(g_mu); empty = g_outbox.empty(); }
                if (empty || std::chrono::steady_clock::now() >= until) break;
                Sleep(20);
            }
            Sleep(200);
            logLine("INFO", "server.stop: left the session first so the members are told");
        }
    }
    if (was) { TerminateProcess(g_srvProc, 0); WaitForSingleObject(g_srvProc, 3000); }
    logLine("INFO", "server.stop pid=" + std::to_string(g_srvPid));
    srvClose();
    hostUpdate([](HostState &x) { if (hostMine(x)) hostClearRun(x); });
    return was ? "ok" : "not-running";
}
// stopped|0|0|no   running|port|pid|healthy-or-starting   exited|port|pid|no|exitcode
// Attached (a server this game did not start): running|port|pid|healthy-or-starting|attached:<app|game|other>
static std::string srvStatus() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    if (!g_srvProc && !g_attOwner.empty()) {
        if (g_attOwner == "other") {
            if (srvHealthy(g_attPort)) return "running|" + std::to_string(g_attPort) + "|0|healthy|attached:other";
        } else {
            HostState h = hostLive();
            if (h.owner == g_attOwner && h.port == g_attPort && h.sState != "stopped")
                return "running|" + std::to_string(h.port) + "|" + std::to_string(h.pid) + "|" + (srvHealthy(h.port) ? "healthy" : "starting") + "|attached:" + h.owner;
        }
        logLine("INFO", "server.status: the " + g_attOwner + " server this game used is gone");
        attClear();
        return "stopped|0|0|no";
    }
    if (!g_srvProc) return "stopped|0|0|no";
    if (!srvAlive()) {
        DWORD code = 0; GetExitCodeProcess(g_srvProc, &code);
        std::string r = "exited|" + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid) + "|no|" + std::to_string(code);
        srvClose();
        { std::lock_guard<std::mutex> lt(g_tunMu); tunKill(); }
        hostUpdate([](HostState &x) { if (hostMine(x)) hostClearRun(x); });
        return r;
    }
    bool h = srvHealthy(g_srvPort);
    if (h) hostLive();   // records "running" once the server answers
    return std::string("running|") + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid) + "|" + (h ? "healthy" : "starting");
}
/** Non-loopback IPv4 addresses of this PC, comma separated: what other players type. */
static std::string srvAddrs() {
    ensureWSA();
    char host[256] = {0};
    if (gethostname(host, sizeof(host) - 1) != 0) return "";
    addrinfo hints{}; hints.ai_family = AF_INET; hints.ai_socktype = SOCK_STREAM;
    addrinfo *res = nullptr;
    if (getaddrinfo(host, nullptr, &hints, &res) != 0 || !res) return "";
    std::string out;
    for (addrinfo *p = res; p; p = p->ai_next) {
        char ip[64] = {0};
        sockaddr_in *sin = (sockaddr_in *)p->ai_addr;
        inet_ntop(AF_INET, &sin->sin_addr, ip, sizeof(ip));
        std::string s = ip;
        if (s.compare(0, 4, "127.") == 0 || s.compare(0, 8, "169.254.") == 0) continue;
        if (out.find(s) != std::string::npos) continue;
        if (!out.empty()) out += ",";
        out += s;
    }
    freeaddrinfo(res);
    return out;
}


// ---------------- app.open: the EEM desktop app (EEM.exe) -------------------------
// ONE place for the download page. Fixed constants only: nothing from the network, the mission
// or SQF ever reaches ShellExecute (SQF passes no argument at all).
static const wchar_t *kEemDownloadUrl = L"https://github.com/FreeProject089/EdenEditorMultiplayer/releases/latest";

static std::string regInstallDir(HKEY root) {
    char b[MAX_PATH] = {0};
    DWORD n = sizeof(b) - 1, type = 0;
    HKEY k = nullptr;
    if (RegOpenKeyExA(root, "Software\\EEM", 0, KEY_READ | KEY_WOW64_64KEY, &k) != ERROR_SUCCESS) return "";
    LONG r = RegQueryValueExA(k, "InstallDir", nullptr, &type, (LPBYTE)b, &n);
    RegCloseKey(k);
    if (r != ERROR_SUCCESS || type != REG_SZ) return "";
    return std::string(b);
}
/** EEM.exe from the registry (installer: HKLM\Software\EEM\InstallDir) or %LOCALAPPDATA%\Programs\EEM; "" if none. */
static std::string findInstalledApp() {
    std::string c[3] = { regInstallDir(HKEY_LOCAL_MACHINE), regInstallDir(HKEY_CURRENT_USER), "" };
    std::string la = envVar("LOCALAPPDATA");
    if (!la.empty()) c[2] = la + "\\Programs\\EEM";
    for (auto &d : c) {
        if (d.empty()) continue;
        std::string f = d + "\\EEM.exe";
        if (fileExists(f)) return f;
    }
    return "";
}
/** The FileVersion resource of an exe, packed a.b.c.d into 64 bits; 0 when it cannot be read. */
static uint64_t exeVersion(const std::string &path) {
    std::wstring w = widen(path);
    DWORD h = 0;
    DWORD n = GetFileVersionInfoSizeW(w.c_str(), &h);
    if (!n || n > 1024 * 1024) return 0;
    std::vector<char> b(n);
    if (!GetFileVersionInfoW(w.c_str(), 0, n, b.data())) return 0;
    VS_FIXEDFILEINFO *fi = nullptr;
    UINT len = 0;
    if (!VerQueryValueW(b.data(), L"\\", (LPVOID *)&fi, &len) || !fi || len < sizeof(VS_FIXEDFILEINFO)) return 0;
    return ((uint64_t)fi->dwFileVersionMS << 32) | fi->dwFileVersionLS;
}
static std::string verText(uint64_t v) {
    if (!v) return "?";
    return std::to_string((v >> 48) & 0xFFFF) + "." + std::to_string((v >> 32) & 0xFFFF) + "." + std::to_string((v >> 16) & 0xFFFF);
}
struct AppCand { std::string exe; std::string from; uint64_t ver; };
/** Every EEM.exe this game could start, in order of preference on a tie:
 *  bundled   <this DLL's mod folder>\bin\EEM.exe (the app of the mod the game loaded)
 *  workshop  <game folder>\!Workshop\<mod>\bin\EEM.exe, for a mod with addons\eem.pbo (the Steam copy)
 *  installed the installer's folder (registry InstallDir) or %LOCALAPPDATA%\Programs\EEM
 *  Fixed names only: nothing here comes from SQF or the network. */
static std::vector<AppCand> appCandidates() {
    std::vector<AppCand> out;
    auto add = [&](const std::string &exe, const char *from) {
        if (exe.empty() || !fileExists(exe)) return;
        for (auto &c : out) if (lowerA(c.exe) == lowerA(exe)) return;
        out.push_back({ exe, from, exeVersion(exe) });
    };
    std::string dir = dllDir();
    if (!dir.empty()) add(dir + "\\bin\\EEM.exe", "bundled");
    char gp[MAX_PATH] = {0};
    DWORD gn = GetModuleFileNameA(nullptr, gp, MAX_PATH);
    if (gn > 0 && gn < MAX_PATH) {
        std::string game(gp, gn);
        size_t k = game.find_last_of("\\/");
        if (k != std::string::npos) {
            std::string ws = game.substr(0, k) + "\\!Workshop";
            WIN32_FIND_DATAA fd;
            HANDLE fh = FindFirstFileA((ws + "\\*").c_str(), &fd);
            if (fh != INVALID_HANDLE_VALUE) {
                int seen = 0;
                do {
                    if (++seen > 512) break;
                    if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || fd.cFileName[0] == '.') continue;
                    std::string m = ws + "\\" + fd.cFileName;
                    if (fileExists(m + "\\addons\\eem.pbo")) add(m + "\\bin\\EEM.exe", "workshop");
                } while (FindNextFileA(fh, &fd));
                FindClose(fh);
            }
        }
    }
    add(findInstalledApp(), "installed");
    return out;
}
/** The newest EEM.exe on this PC (FileVersion); on a tie the earlier one in appCandidates() order wins, so the
 *  mod's own app is used unless a strictly newer one exists. An older installed app is never chosen over it. */
static bool bestApp(AppCand &best, std::string &all) {
    std::vector<AppCand> c = appCandidates();
    all.clear();
    for (auto &x : c) all += (all.empty() ? "" : ", ") + x.from + " " + verText(x.ver);
    if (c.empty()) return false;
    best = c[0];
    for (auto &x : c) if (x.ver > best.ver) best = x;
    return true;
}
static std::string bestAppExe() {
    AppCand b; std::string all;
    return bestApp(b, all) ? b.exe : std::string();
}
/** app.find: "app" when an EEM.exe is present (bundled, Workshop or installed), "none" otherwise.
 *  Read-only: launches nothing and opens no browser, so SQF can decide whether to call app.open. */
static std::string appFind() {
    AppCand b; std::string all;
    return bestApp(b, all) ? "app" : "none";
}
static std::string appOpen() {
    static std::mutex mu;
    static std::chrono::steady_clock::time_point last;
    static bool haveLast = false;
    {
        std::lock_guard<std::mutex> lk(mu);
        auto now = std::chrono::steady_clock::now();
        if (haveLast && now - last < std::chrono::seconds(2)) return "error:rate-limited";
        last = now; haveLast = true;
    }
    AppCand best; std::string all;
    std::string exe = bestApp(best, all) ? best.exe : "";
    char cap[MAX_PATH] = {0};
    bool capture = GetEnvironmentVariableA("EEM_OPEN_CAPTURE", cap, sizeof(cap)) > 0;   // test hook: record, do not launch
    if (capture) {
        FILE *f = nullptr;
        if (fopen_s(&f, cap, "ab") == 0 && f) { fprintf(f, "%s\n", exe.empty() ? "download" : ("app " + exe).c_str()); fclose(f); }
        return exe.empty() ? "download" : "app";
    }
    logLine("INFO", exe.empty() ? std::string("app.open: not installed, opening the download page")
                                : "app.open " + exe + " (" + best.from + " " + verText(best.ver) + "; found: " + all + ")");
    if (exe.empty()) {
        startDetachedAsync(kEemDownloadUrl, L"", true, "app.open download page");
        return "download";
    }
    // Outside the game's process tree and job: Steam must not count the app as part of Arma 3 (startDetached).
    startDetachedAsync(widen(exe), widen(exe.substr(0, exe.find_last_of("\\/"))), false, "app.open");
    return "app";
}

} // namespace eem

using namespace eem;

// ---------------- history export ---------------------------------------------
// export.start(sessionId)  downloads the history archive of a session from the server this
//                          game is connected to and writes it, with a readable summary, to
//                          %LOCALAPPDATA%\EEM\exports\<sessionId>-<YYYYMMDD-HHMMSS>.json / .md
// export.status()          idle | running | done|<json path>|<bytes>|<md path> | error:<reason>
// export.open()            opens that folder in the file explorer
// export.dir()             the folder (created if missing)
//
// WHY THE EXTENSION FETCHES. The archive is megabytes; a callExtension argument is a few KB and
// an SQF string that size is slow to build. So SQF only says WHICH session, and this code does
// GET /v1/session/<id>/export with the ids it already holds for the socket (the server it
// connected to, the client id of connect, the resume token of resume): it cannot be pointed at
// another host or another identity.
//
// WHAT IT WILL WRITE, AND WHERE. One folder, fixed. Names are built here, never taken from the
// caller: <sessionId>-<stamp>.json|md, checked against ^[A-Za-z0-9_-]{1,64}-\d{8}-\d{6}\.(json|md)$
// before a file is created. The session id itself must match ^[A-Za-z0-9_-]{1,64}$ (no dot, no
// slash, no backslash, no colon), so there is no way to climb out of the folder. The body is
// capped (kExportMax) and written to a .part file, renamed when complete.
static const size_t kExportMax = 32u * 1024u * 1024u;
static std::mutex g_exMu;
static std::string g_exState = "idle";
static std::atomic<bool> g_exBusy{false};

static bool idOk(const std::string &s) {
    if (s.empty() || s.size() > 64) return false;
    for (char c : s) if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
    return true;
}
// <id>-<8 digits>-<6 digits>.(json|md): the whole name, checked as a pattern.
static bool exportNameOk(const std::string &n) {
    size_t dot = n.rfind('.');
    if (dot == std::string::npos) return false;
    std::string ext = n.substr(dot + 1);
    if (ext != "json" && ext != "md") return false;
    std::string stem = n.substr(0, dot);
    if (stem.size() < 17) return false;
    std::string tail = stem.substr(stem.size() - 16);     // -YYYYMMDD-HHMMSS
    if (tail[0] != '-' || tail[9] != '-') return false;
    for (int i = 1; i < 16; i++) { if (i == 9) continue; if (tail[i] < '0' || tail[i] > '9') return false; }
    return idOk(stem.substr(0, stem.size() - 16));
}
static std::string exportsDir(bool create) {
    std::string la = envVar("LOCALAPPDATA");
    if (la.empty()) return "";
    std::string a = la + "\\EEM";
    std::string b = a + "\\exports";
    if (create) { CreateDirectoryA(a.c_str(), nullptr); CreateDirectoryA(b.c_str(), nullptr); }
    return b;
}
static void exSet(const std::string &v) { std::lock_guard<std::mutex> lk(g_exMu); g_exState = v; }

/** GET `path` from the connected server into `file` (written as .part, renamed). "" on success, else the reason. */
static std::string exportGet(const Config &cfg, const std::string &token, const std::string &path, const std::string &file, size_t &bytes) {
    HINTERNET ses = WinHttpOpen(L"EEM/1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!ses) return "http-open";
    WinHttpSetTimeouts(ses, 10000, 10000, 15000, 30000);
    HINTERNET con = WinHttpConnect(ses, widen(cfg.host).c_str(), (INTERNET_PORT)atoi(cfg.port.c_str()), 0);
    if (!con) { WinHttpCloseHandle(ses); return "http-connect"; }
    HINTERNET rq = WinHttpOpenRequest(con, L"GET", widen(path).c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, cfg.tls ? WINHTTP_FLAG_SECURE : 0);
    std::string err;
    FILE *f = nullptr;
    std::string part = file + ".part";
    if (!rq) err = "http-request";
    if (err.empty()) {
        std::string h = "x-eem-client: " + cfg.clientId + "\r\nx-eem-token: " + token + "\r\n";
        std::wstring wh = widen(h);
        if (!WinHttpSendRequest(rq, wh.c_str(), (DWORD)-1L, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) || !WinHttpReceiveResponse(rq, nullptr)) err = "server-unreachable";
    }
    if (err.empty()) {
        DWORD status = 0, sl = sizeof(status);
        WinHttpQueryHeaders(rq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &sl, WINHTTP_NO_HEADER_INDEX);
        if (status == 403) err = "not-allowed";
        else if (status == 404) err = "unknown-session";
        else if (status == 413) err = "too-large";
        else if (status == 429) err = "rate-limited";
        else if (status != 200) err = "http-" + std::to_string(status);
    }
    if (err.empty()) {
        f = fopen(part.c_str(), "wb");
        if (!f) err = "cannot-write";
    }
    bytes = 0;
    while (err.empty()) {
        DWORD avail = 0;
        if (!WinHttpQueryDataAvailable(rq, &avail)) { err = "read-failed"; break; }
        if (avail == 0) break;
        std::vector<char> buf(avail);
        DWORD got = 0;
        if (!WinHttpReadData(rq, buf.data(), avail, &got)) { err = "read-failed"; break; }
        if (bytes + got > kExportMax) { err = "too-large"; break; }
        if (got && fwrite(buf.data(), 1, got, f) != got) { err = "cannot-write"; break; }
        bytes += got;
    }
    if (f) fclose(f);
    if (rq) WinHttpCloseHandle(rq);
    WinHttpCloseHandle(con);
    WinHttpCloseHandle(ses);
    if (err.empty()) {
        if (!MoveFileExA(part.c_str(), file.c_str(), MOVEFILE_REPLACE_EXISTING)) err = "cannot-write";
    }
    if (!err.empty()) DeleteFileA(part.c_str());
    return err;
}

static void exportWorker(std::string sid, Config cfg, std::string token) {
    std::string dir = exportsDir(true);
    if (dir.empty()) { exSet("error:no-localappdata"); g_exBusy.store(false); return; }
    SYSTEMTIME st; GetLocalTime(&st);
    char stamp[32];
    sprintf_s(stamp, "%04d%02d%02d-%02d%02d%02d", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
    std::string base = sid + "-" + stamp;
    std::string jn = base + ".json", mn = base + ".md";
    if (!exportNameOk(jn) || !exportNameOk(mn)) { exSet("error:bad-name"); g_exBusy.store(false); return; }
    std::string jp = dir + "\\" + jn, mp = dir + "\\" + mn;
    size_t jb = 0, mb = 0;
    std::string e = exportGet(cfg, token, "/v1/session/" + sid + "/export?format=json", jp, jb);
    if (e.empty()) {
        // The server allows one export per second per session; the summary follows the archive.
        Sleep(1100);
        e = exportGet(cfg, token, "/v1/session/" + sid + "/export?format=md", mp, mb);
    }
    if (!e.empty()) { logLine("INFO", "export failed: " + e); exSet("error:" + e); }
    else { logLine("INFO", "export done " + jp + " bytes=" + std::to_string(jb)); exSet("done|" + jp + "|" + std::to_string(jb) + "|" + mp); }
    g_exBusy.store(false);
}

static std::string exportStart(const std::string &sidIn) {
    std::string sid = sidIn;
    while (!sid.empty() && (sid.front() == '"' || sid.front() == ' ')) sid.erase(sid.begin());
    while (!sid.empty() && (sid.back() == '"' || sid.back() == ' ')) sid.pop_back();
    if (!idOk(sid)) return "error:bad-session-id";
    Config cfg; std::string tok;
    { std::lock_guard<std::mutex> lk(g_mu); cfg = g_cfg; tok = g_resumeToken; }
    if (cfg.host.empty()) return "error:not-connected";
    if (!idOk(cfg.clientId)) return "error:no-client-id";
    if (tok.empty()) return "error:no-token";
    bool expected = false;
    if (!g_exBusy.compare_exchange_strong(expected, true)) return "error:busy";
    exSet("running");
    std::thread(exportWorker, sid, cfg, tok).detach();
    return "ok|started";
}
static std::string exportStatus() { std::lock_guard<std::mutex> lk(g_exMu); return g_exState; }
static std::string exportOpen() {
    std::string dir = exportsDir(true);
    if (dir.empty()) return "error:no-localappdata";
    HINSTANCE r = ShellExecuteA(nullptr, "open", dir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    return ((INT_PTR)r > 32) ? "ok" : "error:shell";
}

// ---------------- "Report a problem": one zip with the logs, secrets masked --------------------
// report.bundle(includeDumps, settings, armaBuild, mods, versions)  -> "ok|started" | "error:<reason>"
// report.status()   idle | running | done|<zip path>|<bytes>|<entries> | error:<reason>
// report.open()     opens Explorer with the zip selected (or the folder)
// report.dir()      %LOCALAPPDATA%\EEM\reports
// report.redact(text)   the redaction of one text (test hook; same rules as the bundle)
// crash.pending()   "" | the text of crash-pending.txt (a previous game session did not end cleanly)
// crash.ack()       deletes crash-pending.txt
//
// The same bundle is built by the launcher (launcher/src/report.ts). Layout and redaction rules are
// the same on purpose; tests/report_redaction.fixtures.json is run through both.
//
// WHAT IT WILL WRITE, AND WHERE. A staging folder under %TEMP% (removed afterwards) and ONE zip
// named EEM-report-<YYYYMMDD-HHMMSS>.zip in %LOCALAPPDATA%\EEM\reports. Names are built here, never
// taken from SQF; SQF supplies only text that ends up INSIDE files. The zip is made by the system
// tar.exe (bsdtar, Windows 10 1803+): no compression code in this DLL.
//
// REDACTION (always on, every text file; crash dumps are never added unless includeDumps = 1, and
// then they are copied raw and the bundle says so):
//   secret-key   value after token / password / passwd / passphrase / secret / ticket / authorization
//   bearer       value after "Bearer"
//   url-userinfo user:password@ in a URL
//   long-hex     32 or more hex digits
//   user-name    the account name in Users\<name>
// LAYOUT: logs/arma/<every *.rpt|*.log|*.txt of %LOCALAPPDATA%\\Arma 3>, logs/eem/<EEM top level
// *.log|*.txt|*.json>, logs/eem/{intents,sessions,crash}/<...>, newest first, 512 MB total
// (uncompressed), then SKIPPED.txt lists what was left out. Same as launcher/src/report.ts.
static std::mutex g_rpMu;
static std::string g_rpState = "idle";
static std::atomic<bool> g_rpBusy{false};
static void rpSet(const std::string &v) { std::lock_guard<std::mutex> lk(g_rpMu); g_rpState = v; }

struct RpCounts { int secret = 0, bearer = 0, userinfo = 0, hex = 0, user = 0; };

static bool rpWs(char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v'; }
static bool rpWord(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; }
static bool rpHexC(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }
static char rpLow(char c) { return (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }
static bool rpIs(const std::string &s, size_t at, const char *w) {
    size_t n = strlen(w);
    if (at + n > s.size()) return false;
    for (size_t i = 0; i < n; i++) if (rpLow(s[at + i]) != w[i]) return false;
    return true;
}
static bool rpQuote(char c) { return c == '"' || c == '\''; }

// value after a secret key. Mirrors RE_KV in launcher/src/report.ts.
static std::string rpKeyValue(const std::string &l, RpCounts &c) {
    static const char *keys[] = { "token", "password", "passwd", "passphrase", "secret", "ticket", "authorization" };
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        size_t klen = 0;
        for (const char *k : keys) { if (rpIs(l, i, k)) { klen = strlen(k); break; } }
        if (!klen) { out += l[i++]; continue; }
        size_t p = i + klen;
        if (p < l.size() && l[p] == '\\') p++;
        if (p < l.size() && rpQuote(l[p])) p++;
        size_t sepStart = p;
        while (p < l.size() && rpWs(l[p])) p++;
        if (!(p < l.size() && (l[p] == ':' || l[p] == '='))) { out += l[i++]; continue; }
        p++;
        while (p < l.size() && rpWs(l[p])) p++;
        if (p < l.size() && l[p] == '\\') p++;
        if (p < l.size() && rpQuote(l[p])) p++;
        size_t headEnd = p;
        auto isVal = [&](char ch) { return !(rpQuote(ch) || rpWs(ch) || ch == ',' || ch == '&' || ch == ';' || ch == '}' || ch == ']' || ch == ')' || ch == '\\'); };
        size_t v = p;
        // optional "Bearer<ws>+" before the value
        if (rpIs(l, v, "bearer") && v + 6 < l.size() && rpWs(l[v + 6])) {
            size_t b = v + 6;
            while (b < l.size() && rpWs(l[b])) b++;
            if (b < l.size() && isVal(l[b])) { headEnd = b; v = b; }
        }
        size_t e = v;
        while (e < l.size() && isVal(l[e])) e++;
        (void)sepStart;
        if (e == v) { out += l[i++]; continue; }
        out.append(l, i, headEnd - i);
        out += "***";
        c.secret++;
        i = e;
    }
    return out;
}
static std::string rpBearer(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if ((i == 0 || !rpWord(l[i - 1])) && rpIs(l, i, "bearer") && i + 6 < l.size() && rpWs(l[i + 6])) {
            size_t p = i + 6;
            while (p < l.size() && rpWs(l[p])) p++;
            size_t v = p;
            while (p < l.size() && (rpWord(l[p]) || l[p] == '.' || l[p] == '~' || l[p] == '+' || l[p] == '/' || l[p] == '=' || l[p] == '-')) p++;
            if (p - v >= 8) { out.append(l, i, v - i); out += "***"; c.bearer++; i = p; continue; }
        }
        out += l[i++];
    }
    return out;
}
static std::string rpUserinfo(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if (l.compare(i, 3, "://") == 0) {
            size_t j = i + 3;
            bool colon = false;
            while (j < l.size() && l[j] != '/' && !rpWs(l[j]) && l[j] != '@' && !rpQuote(l[j])) { if (l[j] == ':') colon = true; j++; }
            if (j < l.size() && l[j] == '@' && j > i + 3 && colon) { out += "://***@"; c.userinfo++; i = j + 1; continue; }
        }
        out += l[i++];
    }
    return out;
}
static std::string rpHex(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if (rpHexC(l[i])) {
            size_t j = i;
            while (j < l.size() && rpHexC(l[j])) j++;
            if (j - i >= 32) { out += "<hex-masked>"; c.hex++; } else out.append(l, i, j - i);
            i = j;
            continue;
        }
        out += l[i++];
    }
    return out;
}
static std::string rpUsers(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if ((i == 0 || !rpWord(l[i - 1])) && rpIs(l, i, "users")) {
            size_t p = i + 5;
            size_t s0 = p;
            while (p < l.size() && (l[p] == '\\' || l[p] == '/')) p++;
            if (p > s0) {
                size_t n0 = p;
                while (p < l.size() && !(l[p] == '\\' || l[p] == '/' || rpQuote(l[p]) || rpWs(l[p]) || l[p] == ':' || l[p] == '*' || l[p] == '?' || l[p] == '<' || l[p] == '>' || l[p] == '|')) p++;
                if (p > n0) { out.append(l, i, n0 - i); out += "%USER%"; c.user++; i = p; continue; }
            }
        }
        out += l[i++];
    }
    return out;
}
static std::string rpLine(std::string l, RpCounts &c, const std::vector<std::string> &lits) {
    for (const std::string &s : lits) {
        size_t at = 0; bool hit = false;
        while ((at = l.find(s, at)) != std::string::npos) { l.replace(at, s.size(), "***"); at += 3; hit = true; }
        if (hit) c.secret++;
    }
    l = rpKeyValue(l, c);
    l = rpBearer(l, c);
    l = rpUserinfo(l, c);
    l = rpHex(l, c);
    l = rpUsers(l, c);
    return l;
}
static std::string rpText(const std::string &t, RpCounts &c, const std::vector<std::string> &lits) {
    std::string out;
    out.reserve(t.size());
    size_t i = 0;
    while (i <= t.size()) {
        size_t nl = t.find('\n', i);
        size_t end = nl == std::string::npos ? t.size() : nl;
        out += rpLine(t.substr(i, end - i), c, lits);
        if (nl == std::string::npos) break;
        out += '\n';
        i = nl + 1;
    }
    return out;
}

static bool rpMkdirs(const std::string &p) {
    if (p.empty()) return false;
    if (GetFileAttributesA(p.c_str()) != INVALID_FILE_ATTRIBUTES) return true;
    size_t k = p.find_last_of("\\/");
    if (k != std::string::npos && k > 2) rpMkdirs(p.substr(0, k));
    return CreateDirectoryA(p.c_str(), nullptr) != 0 || GetLastError() == ERROR_ALREADY_EXISTS;
}
static bool rpReadTail(const std::string &f, size_t cap, std::string &out, bool &trunc) {
    HANDLE h = CreateFileA(f.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER sz; GetFileSizeEx(h, &sz);
    uint64_t span = (uint64_t)sz.QuadPart > cap ? cap : (uint64_t)sz.QuadPart;
    trunc = (uint64_t)sz.QuadPart > span;
    LARGE_INTEGER off; off.QuadPart = sz.QuadPart - (long long)span;
    SetFilePointerEx(h, off, nullptr, FILE_BEGIN);
    out.assign((size_t)span, '\0');
    size_t got = 0;
    while (got < span) {
        DWORD n = 0;
        if (!ReadFile(h, &out[got], (DWORD)((span - got) > (1u << 24) ? (1u << 24) : (span - got)), &n, nullptr) || n == 0) break;
        got += n;
    }
    out.resize(got);
    CloseHandle(h);
    return true;
}
static bool rpWrite(const std::string &f, const std::string &data) {
    size_t k = f.find_last_of("\\/");
    if (k != std::string::npos) rpMkdirs(f.substr(0, k));
    HANDLE h = CreateFileA(f.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    size_t put = 0;
    while (put < data.size()) {
        DWORD n = 0;
        if (!WriteFile(h, data.data() + put, (DWORD)((data.size() - put) > (1u << 24) ? (1u << 24) : (data.size() - put)), &n, nullptr) || n == 0) break;
        put += n;
    }
    CloseHandle(h);
    return put == data.size();
}
static std::string rpLastLines(const std::string &t, int n) {
    size_t pos = t.size();
    int seen = 0;
    while (pos > 0 && seen < n) {
        size_t k = t.rfind('\n', pos - 1);
        if (k == std::string::npos) { pos = 0; break; }
        pos = k;
        seen++;
        if (seen == n) { pos = k + 1; break; }
    }
    if (seen < n) pos = 0;
    return t.substr(pos);
}
struct RpFile { std::string path, name; uint64_t mtime; uint64_t size; };
static std::vector<RpFile> rpNewest(const std::string &dir, const char *ext1, const char *ext2, size_t limit) {
    std::vector<RpFile> v;
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA((dir + "\\*").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return v;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        std::string n = fd.cFileName, low;
        for (char ch : n) low += rpLow(ch);
        auto ends = [&](const char *e) { size_t L = strlen(e); return e[0] && low.size() >= L && low.compare(low.size() - L, L, e) == 0; };
        if (!(ends(ext1) || (ext2 && ends(ext2)))) continue;
        RpFile f; f.path = dir + "\\" + n; f.name = n;
        f.mtime = ((uint64_t)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
        f.size = ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
        v.push_back(f);
    } while (FindNextFileA(h, &fd));
    FindClose(h);
    std::sort(v.begin(), v.end(), [](const RpFile &a, const RpFile &b) { return a.mtime > b.mtime; });
    if (v.size() > limit) v.resize(limit);
    return v;
}
// Every regular file of `dir` (not recursive) ending in one of `exts`, newest first.
static std::vector<RpFile> rpListExt(const std::string &dir, std::initializer_list<const char *> exts) {
    std::vector<RpFile> v;
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA((dir + "\\*").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return v;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        std::string n = fd.cFileName, low;
        for (char ch : n) low += rpLow(ch);
        bool ok = false;
        for (const char *e : exts) { size_t L = strlen(e); if (low.size() >= L && low.compare(low.size() - L, L, e) == 0) { ok = true; break; } }
        if (!ok) continue;
        RpFile f; f.path = dir + "\\" + n; f.name = n;
        f.mtime = ((uint64_t)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
        f.size = ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
        v.push_back(f);
    } while (FindNextFileA(h, &fd));
    FindClose(h);
    std::sort(v.begin(), v.end(), [](const RpFile &a, const RpFile &b) { return a.mtime > b.mtime; });
    return v;
}
static void rpRmTree(const std::string &dir) {
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA((dir + "\\*").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            std::string n = fd.cFileName;
            if (n == "." || n == "..") continue;
            std::string p = dir + "\\" + n;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) rpRmTree(p); }
            else { SetFileAttributesA(p.c_str(), FILE_ATTRIBUTE_NORMAL); DeleteFileA(p.c_str()); }
        } while (FindNextFileA(h, &fd));
        FindClose(h);
    }
    RemoveDirectoryA(dir.c_str());
}
static std::string rpStamp() {
    SYSTEMTIME st; GetLocalTime(&st);
    char b[32]; sprintf_s(b, "%04d%02d%02d-%02d%02d%02d", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
    return b;
}
static std::string rpReportsDir(bool create) {
    std::string la = envVar("LOCALAPPDATA");
    if (la.empty()) return "";
    std::string d = la + "\\EEM\\reports";
    if (create) rpMkdirs(d);
    return d;
}
// Arma marshals string args SQF-literal style: "..." with inner quotes doubled.
static std::string rpUnwrap(const std::string &a) {
    if (a.size() >= 2 && a.front() == '"' && a.back() == '"') {
        std::string in = a.substr(1, a.size() - 2), un;
        for (size_t i = 0; i < in.size(); i++) { if (in[i] == '"' && i + 1 < in.size() && in[i + 1] == '"') { un += '"'; i++; } else un += in[i]; }
        return un;
    }
    return a;
}
// "key=value" lines -> a flat JSON object of strings.
static std::string rpKvJson(const std::string &t) {
    std::string o = "{";
    bool first = true;
    size_t i = 0;
    while (i < t.size()) {
        size_t nl = t.find('\n', i);
        std::string ln = t.substr(i, (nl == std::string::npos ? t.size() : nl) - i);
        i = nl == std::string::npos ? t.size() : nl + 1;
        while (!ln.empty() && ln.back() == '\r') ln.pop_back();
        size_t eq = ln.find('=');
        if (eq == std::string::npos || eq == 0) continue;
        if (!first) o += ",";
        first = false;
        o += "\"" + jsonEscape(ln.substr(0, eq)) + "\":\"" + jsonEscape(ln.substr(eq + 1)) + "\"";
    }
    return o + "}\n";
}

static const char *kRpRules[][2] = {
    { "secret-key", "value after token / password / passwd / passphrase / secret / ticket / authorization" },
    { "bearer", "value after \"Bearer\"" },
    { "url-userinfo", "user:password@ part of a URL" },
    { "long-hex", "runs of 32 or more hex digits (admin tokens, resume tokens, hashes)" },
    { "user-name", "the account name in Users\\<name> paths" }
};
static const size_t kRpMax = 128u * 1024u * 1024u;
// Total uncompressed bytes of the Arma + EEM log files in one bundle (same value as the launcher).
static const uint64_t kRpTotal = 512ull * 1024ull * 1024ull;

static void reportWorker(bool dumps, std::string settings, std::string armaBuild, std::string mods, std::string versions) {
    std::string la = envVar("LOCALAPPDATA");
    std::string tmpd = envVar("TEMP");
    if (la.empty() || tmpd.empty()) { rpSet("error:no-localappdata"); g_rpBusy.store(false); return; }
    std::string stage = tmpd + "\\eem-report-" + std::to_string(GetCurrentProcessId()) + "-" + rpStamp();
    rpRmTree(stage);
    if (!rpMkdirs(stage)) { rpSet("error:stage"); g_rpBusy.store(false); return; }
    RpCounts cnt;
    std::vector<std::string> lits;
    { std::string t; bool tr; if (rpReadTail(la + "\\EEM\\local-server.token", 256, t, tr)) { while (!t.empty() && rpWs(t.back())) t.pop_back(); if (t.size() >= 6) lits.push_back(t); } }
    { std::lock_guard<std::mutex> lk(g_mu); if (g_resumeToken.size() >= 6) lits.push_back(g_resumeToken); }
    std::vector<std::string> names;
    std::vector<std::string> notes;
    auto put = [&](const std::string &name, const std::string &body) {
        std::string f = stage + "\\" + name;
        for (char &ch : f) if (ch == '/') ch = '\\';
        if (rpWrite(f, rpText(body, cnt, lits))) names.push_back(name);
    };
    std::vector<std::string> done;            // source paths already written (lower case), so no file is added twice
    uint64_t totalBytes = 0;                  // bytes of logs/arma/* and logs/eem/* written, against kRpTotal
    std::vector<std::string> skipped;
    auto lowp = [](std::string p) { for (char &ch : p) { ch = rpLow(ch); if (ch == '/') ch = '\\'; } return p; };
    auto putFile = [&](const std::string &name, const std::string &src, int tail) {
        std::string t; bool tr = false;
        if (!rpReadTail(src, kRpMax, t, tr)) return false;
        done.push_back(lowp(src));
        if (tail > 0) t = rpLastLines(t, tail);
        if (tr) { t = "[EEM report: only the last " + std::to_string(kRpMax) + " bytes were kept]\n" + t; notes.push_back(name + ": truncated to the last " + std::to_string(kRpMax) + " bytes"); }
        put(name, t);
        if (name.compare(0, 10, "logs/arma/") == 0 || name.compare(0, 9, "logs/eem/") == 0) totalBytes += t.size();
        return true;
    };

    std::string armaDir = la + "\\Arma 3";
    // Candidates: every Arma log and every EEM log. Written after the fixed files, newest first, under the cap.
    struct RpCand { RpFile f; std::string zip; };
    std::vector<RpCand> cand;
    std::vector<RpFile> rpts = rpListExt(armaDir, { ".rpt" });
    for (const RpFile &f : rpListExt(armaDir, { ".rpt", ".log", ".txt" })) cand.push_back({ f, "logs/arma/" + f.name });
    std::string eemDir = la + "\\EEM";
    for (const RpFile &f : rpListExt(eemDir, { ".log", ".txt", ".json" })) {
        std::string ln; for (char ch : f.name) ln += rpLow(ch);
        if (ln == "crash-pending.txt" || ln == "local-server.token" || ln == "admin.token") continue;
        cand.push_back({ f, "logs/eem/" + f.name });
    }
    for (const char *sub : { "intents", "sessions", "crash" })
        for (const RpFile &f : rpListExt(eemDir + "\\" + sub, { ".log", ".txt", ".json" })) cand.push_back({ f, std::string("logs/eem/") + sub + "/" + f.name });
    std::sort(cand.begin(), cand.end(), [](const RpCand &a, const RpCand &b) { return a.f.mtime > b.f.mtime; });
    std::string rptNames;
    for (size_t i = 0; i < rpts.size(); i++) {
        rptNames += (i ? ", " : "") + rpts[i].name;
        if (i == 0 && armaBuild.empty()) {
            FILE *fp = nullptr;
            if (fopen_s(&fp, rpts[i].path.c_str(), "rb") == 0 && fp) {
                char b[8192]; size_t n = fread(b, 1, sizeof(b), fp); fclose(fp);
                std::string h(b, n);
                size_t v = h.find("Version ");
                if (v != std::string::npos) { size_t e = v + 8; while (e < h.size() && !rpWs(h[e])) e++; armaBuild = h.substr(v + 8, e - v - 8); }
            }
        }
    }
    // Dumps of the last 24 h: names only, unless asked.
    FILETIME nowFt; GetSystemTimeAsFileTime(&nowFt);
    uint64_t now = ((uint64_t)nowFt.dwHighDateTime << 32) | nowFt.dwLowDateTime;
    std::vector<RpFile> dl = rpNewest(armaDir, ".mdmp", ".bidmp", 50);
    std::string dlist; int ndump = 0;
    for (const RpFile &d : dl) {
        if (now - d.mtime > 24ull * 3600ull * 10000000ull) continue;
        ndump++;
        dlist += d.name + "\t" + std::to_string(d.size) + " bytes\n";
        if (dumps) {
            std::string dst = stage + "\\dumps\\" + d.name;
            rpMkdirs(stage + "\\dumps");
            if (CopyFileA(d.path.c_str(), dst.c_str(), FALSE)) names.push_back("dumps/" + d.name);
        }
    }
    put("logs/arma/crash-dumps.txt", ndump ? dlist + (dumps ? "(included under dumps/)\n" : "(not included: tick \"include crash dumps\" to add them)\n") : std::string("no .mdmp / .bidmp in the last 24 h\n"));

    putFile("logs/eem-extension.log", tmpd + "\\EEM_traffic.log", 0);
    std::string data = envVar("EEM_DATA");
    if (data.empty()) { std::string up = envVar("USERPROFILE"); if (!up.empty()) data = up + "\\EEM\\data"; }
    if (!data.empty()) {
        putFile("logs/eem-launcher.log", data + "\\eem-launcher.log", 0);
        putFile("logs/eem-launcher.log.1", data + "\\eem-launcher.log.1", 0);
        putFile("launch-intents.log", data + "\\launch-intents.log", 0);
        putFile("logs/eem-server.log.tail", data + "\\eem-server.log", 2000) || putFile("logs/eem-server.log.tail", la + "\\EEM\\local-server\\eem-server.log", 2000);
    } else putFile("logs/eem-server.log.tail", la + "\\EEM\\local-server\\eem-server.log", 2000);

    // The logs, newest first, under the total cap.
    {
        bool capHit = false;
        const std::string capMb = std::to_string(kRpTotal / 1048576ull);
        for (const RpCand &c : cand) {
            std::string lp = lowp(c.f.path);
            if (std::find(done.begin(), done.end(), lp) != done.end()) continue;
            std::string row = c.zip + "\t" + std::to_string(c.f.size) + " bytes\t";
            if (capHit) { skipped.push_back(row + "older than the point where the " + capMb + " MB total cap was reached"); continue; }
            if (totalBytes + (std::min)((uint64_t)c.f.size, (uint64_t)kRpMax) > kRpTotal) {
                capHit = true;
                skipped.push_back(row + "does not fit in the " + capMb + " MB total cap (" + std::to_string(totalBytes) + " bytes already written)");
                continue;
            }
            if (!putFile(c.zip, c.f.path, 0)) skipped.push_back(row + "could not be read (locked or removed)");
        }
    }

    // What Eden told us: versions, mods, settings.
    put("version.json", rpKvJson(versions));
    put("settings.json", rpKvJson(settings));
    put("mods.txt", mods.empty() ? std::string("(no mod list available)\n") : mods + "\n");
    { std::string m; bool tr; if (rpReadTail(la + "\\EEM\\crash-pending.txt", 4096, m, tr)) put("crash-marker.txt", m); else put("crash-marker.txt", "no pending crash marker\n"); }
    OSVERSIONINFOEXW ov; ZeroMemory(&ov, sizeof(ov));
    std::string osv = "Windows";
    {
        typedef LONG (WINAPI *RtlGetVersionFn)(OSVERSIONINFOEXW *);
        HMODULE nt = GetModuleHandleW(L"ntdll.dll");
        RtlGetVersionFn fn = nt ? (RtlGetVersionFn)GetProcAddress(nt, "RtlGetVersion") : nullptr;
        ov.dwOSVersionInfoSize = sizeof(ov);
        if (fn && fn(&ov) == 0) osv = "Windows " + std::to_string(ov.dwMajorVersion) + "." + std::to_string(ov.dwMinorVersion) + " build " + std::to_string(ov.dwBuildNumber);
    }
    put("summary.txt", "EEM problem report\ncreated: " + rpStamp() + " (local time)\nbuilt by: eden\nos: " + osv + " x64\narma build: " + (armaBuild.empty() ? std::string("unknown") : armaBuild) +
        "\nrpt files (" + std::to_string(rpts.size()) + "): " + rptNames + "\nlog bytes written: " + std::to_string(totalBytes) + " of " + std::to_string(kRpTotal) + (skipped.empty() ? std::string() : " (" + std::to_string(skipped.size()) + " left out: see SKIPPED.txt)") + "\ncrash dumps (24 h): " + std::to_string(ndump) + (dumps ? " (included)" : " (listed by name only)") + "\n");
    put("README.txt", "This archive was made by EEM \"Report a problem\".\nIt holds every Arma 3 log (*.rpt, *.log, *.txt from %LOCALAPPDATA%\\Arma 3) and the EEM logs, newest first, up to 512 MB.\nIf something was left out, SKIPPED.txt says what and why.\nSend the whole .zip to the person who asked for it (a GitHub issue, Discord).\nNothing was uploaded: the file only exists on your disk.\nSecrets were masked before they were written here: see REDACTION.txt.\n");
    {
        std::string red = "EEM redaction report\n\nAlways masked in every text file of this archive:\n";
        int counts[5] = { cnt.secret, cnt.bearer, cnt.userinfo, cnt.hex, cnt.user };
        for (int i = 0; i < 5; i++) red += std::string(" - ") + kRpRules[i][0] + ": " + kRpRules[i][1] + "  (" + std::to_string(counts[i]) + " replaced)\n";
        red += "Kept on purpose: server URLs (host, port, path).\n";
        red += dumps ? "WARNING: dumps/ holds raw crash dumps. They are NOT redacted and can contain memory (paths, names, tokens).\n" : "Crash dumps are listed by name only; none are included.\n";
        red += "Applied to every .rpt / .log / .txt / .json file under logs/ and to the generated files.\n";
        for (const std::string &n : notes) red += n + "\n";
        if (!skipped.empty()) {
            std::string sk = "EEM report: files left out of this archive (name, size, reason)\n\n";
            for (const std::string &r : skipped) sk += r + "\n";
            rpWrite(stage + "\\SKIPPED.txt", sk);
            names.push_back("SKIPPED.txt");
        }
        rpWrite(stage + "\\REDACTION.txt", red);
        names.push_back("REDACTION.txt");
    }

    std::string outDir = rpReportsDir(true);
    std::string zip = outDir + "\\EEM-report-" + rpStamp() + ".zip";
    DeleteFileA(zip.c_str());
    // tar.exe from System32 only (never PATH): the system's own bsdtar writes the zip.
    char sysd[MAX_PATH] = {0};
    GetSystemDirectoryA(sysd, MAX_PATH);
    std::string tar = std::string(sysd) + "\\tar.exe";
    if (!fileExists(tar)) { rpRmTree(stage); rpSet("error:no-tar"); g_rpBusy.store(false); return; }
    std::string cmd = "\"" + tar + "\" -a -c -f \"" + zip + "\" -C \"" + stage + "\"";
    { // top-level entries by name, so the zip holds "logs/..." and not "./logs/..."
      std::vector<std::string> tops;
      for (const std::string &n : names) { size_t k = n.find('/'); std::string t = k == std::string::npos ? n : n.substr(0, k); if (std::find(tops.begin(), tops.end(), t) == tops.end()) tops.push_back(t); }
      for (const std::string &t : tops) cmd += " \"" + t + "\"";
    }
    STARTUPINFOA si; ZeroMemory(&si, sizeof(si)); si.cb = sizeof(si); si.dwFlags = STARTF_USESHOWWINDOW; si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi; ZeroMemory(&pi, sizeof(pi));
    std::vector<char> cl(cmd.begin(), cmd.end()); cl.push_back('\0');
    if (!CreateProcessA(nullptr, cl.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) { rpRmTree(stage); rpSet("error:tar-start"); g_rpBusy.store(false); return; }
    DWORD w = WaitForSingleObject(pi.hProcess, 300000);
    DWORD code = 1;
    if (w == WAIT_OBJECT_0) GetExitCodeProcess(pi.hProcess, &code); else TerminateProcess(pi.hProcess, 1);
    CloseHandle(pi.hProcess); CloseHandle(pi.hThread);
    rpRmTree(stage);
    if (code != 0 || !fileExists(zip)) { DeleteFileA(zip.c_str()); rpSet("error:tar-failed"); g_rpBusy.store(false); return; }
    // keep the newest 10
    std::vector<RpFile> old = rpNewest(outDir, ".zip", nullptr, 1000);
    for (size_t i = 10; i < old.size(); i++) DeleteFileA(old[i].path.c_str());
    WIN32_FILE_ATTRIBUTE_DATA ad; uint64_t zs = 0;
    if (GetFileAttributesExA(zip.c_str(), GetFileExInfoStandard, &ad)) zs = ((uint64_t)ad.nFileSizeHigh << 32) | ad.nFileSizeLow;
    std::string list;
    for (size_t i = 0; i < names.size(); i++) list += (i ? "," : "") + names[i];
    rpSet("done|" + zip + "|" + std::to_string(zs) + "|" + list);
    logLine("INFO", "report built " + zip);
    g_rpBusy.store(false);
}

static std::string reportStart(bool dumps, const std::string &settings, const std::string &armaBuild, const std::string &mods, const std::string &versions) {
    bool expected = false;
    if (!g_rpBusy.compare_exchange_strong(expected, true)) return "error:busy";
    rpSet("running");
    std::thread(reportWorker, dumps, settings, armaBuild, mods, versions).detach();
    return "ok|started";
}
static std::string reportStatus() { std::lock_guard<std::mutex> lk(g_rpMu); return g_rpState; }
static std::string reportOpen() {
    std::string st = reportStatus();
    std::string zip;
    if (st.compare(0, 5, "done|") == 0) { size_t e = st.find('|', 5); zip = st.substr(5, e == std::string::npos ? std::string::npos : e - 5); }
    HINSTANCE r;
    if (!zip.empty() && fileExists(zip)) { std::string arg = "/select,\"" + zip + "\""; r = ShellExecuteA(nullptr, "open", "explorer.exe", arg.c_str(), nullptr, SW_SHOWNORMAL); }
    else { std::string d = rpReportsDir(true); if (d.empty()) return "error:no-localappdata"; r = ShellExecuteA(nullptr, "open", d.c_str(), nullptr, nullptr, SW_SHOWNORMAL); }
    return ((INT_PTR)r > 32) ? "ok" : "error:shell";
}

// ---------------- crash marker ---------------------------------------------------------------
// At the first call the extension writes %LOCALAPPDATA%\EEM\sessions\<pid>.run ("pid", creation time).
// A clean exit (DLL_PROCESS_DETACH) deletes it. At the next start every marker whose process is
// gone (or is a different process reusing the pid) is a session that did not end cleanly: it is
// folded into %LOCALAPPDATA%\EEM\crash-pending.txt, which the dock and the launcher offer and
// `crash.ack` / the launcher delete. A crash and a "kill from Task Manager" look the same here.
static std::string g_markerFile;
static std::once_flag g_markerOnce;
static uint64_t ftNum(const FILETIME &f) { return ((uint64_t)f.dwHighDateTime << 32) | f.dwLowDateTime; }
static bool procAlive(DWORD pid, uint64_t ctime) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!h) return false;
    DWORD code = 0; bool alive = GetExitCodeProcess(h, &code) && code == STILL_ACTIVE;
    FILETIME c, e, k, u;
    if (alive && ctime && GetProcessTimes(h, &c, &e, &k, &u) && ftNum(c) != ctime) alive = false;
    CloseHandle(h);
    return alive;
}
static void markerStart() {
    std::call_once(g_markerOnce, []() {
        std::string home = eemHome();
        if (home.empty()) return;
        std::string dir = home + "\\sessions";
        CreateDirectoryA(dir.c_str(), nullptr);
        DWORD self = GetCurrentProcessId();
        std::string crashed;
        WIN32_FIND_DATAA fd;
        HANDLE h = FindFirstFileA((dir + "\\*.run").c_str(), &fd);
        if (h != INVALID_HANDLE_VALUE) {
            do {
                std::string p = dir + "\\" + fd.cFileName;
                std::string body; bool tr;
                if (!rpReadTail(p, 512, body, tr)) continue;
                unsigned long pid = 0; unsigned long long ct = 0;
                size_t a = body.find("pid="), b = body.find("ctime=");
                if (a != std::string::npos) pid = strtoul(body.c_str() + a + 4, nullptr, 10);
                if (b != std::string::npos) ct = strtoull(body.c_str() + b + 6, nullptr, 10);
                if (pid == self) continue;
                if (pid && procAlive((DWORD)pid, ct)) continue;
                std::string started; { size_t s = body.find("started="); if (s != std::string::npos) { size_t e = body.find('\n', s); started = body.substr(s + 8, e == std::string::npos ? std::string::npos : e - s - 8); } }
                crashed += "pid=" + std::to_string(pid) + " started=" + started + "\n";
                DeleteFileA(p.c_str());
            } while (FindNextFileA(h, &fd));
            FindClose(h);
        }
        if (!crashed.empty()) {
            std::string f = home + "\\crash-pending.txt";
            std::string prev; bool tr; rpReadTail(f, 8192, prev, tr);
            rpWrite(f, prev + crashed + "detected=" + rpStamp() + "\n");
            logLine("INFO", "previous session did not end cleanly: " + crashed);
        }
        g_markerFile = dir + "\\" + std::to_string(self) + ".run";
        FILETIME c, e, k, u; uint64_t ct = 0;
        if (GetProcessTimes(GetCurrentProcess(), &c, &e, &k, &u)) ct = ftNum(c);
        rpWrite(g_markerFile, "pid=" + std::to_string(self) + "\nctime=" + std::to_string(ct) + "\nstarted=" + rpStamp() + "\n");
    });
}
static void markerClear() { if (!g_markerFile.empty()) { DeleteFileA(g_markerFile.c_str()); g_markerFile.clear(); } }
static std::string crashPending() {
    std::string home = eemHome();
    if (home.empty()) return "";
    std::string t; bool tr;
    return rpReadTail(home + "\\crash-pending.txt", 4096, t, tr) ? t : std::string();
}
static std::string crashAck() {
    std::string home = eemHome();
    if (home.empty()) return "error:no-localappdata";
    DeleteFileA((home + "\\crash-pending.txt").c_str());
    return "ok";
}

BOOL WINAPI DllMain(HINSTANCE, DWORD reason, LPVOID) {
    // Clean exit: the process (or the loader) unloads the DLL and the marker goes. A crash
    // never gets here, which is the whole signal.
    if (reason == DLL_PROCESS_DETACH) markerClear();
    return TRUE;
}

extern "C" {

__declspec(dllexport) void __stdcall RVExtensionVersion(char *output, int outputSize) {
    markerStart();
    copyOut(output, outputSize < 32 ? outputSize : 32, "1.5.0");
}

__declspec(dllexport) int __stdcall RVExtensionArgs(char *output, int outputSize,
        const char *function, const char **argv, int argc) {
    markerStart();
    std::string fn = function ? function : "";
    auto arg = [&](int i) -> std::string { return (i < argc && argv[i]) ? argv[i] : ""; };

    if (fn == "parseUrl") {
        Config pc;
        if (!parseUrl(arg(0), pc)) { copyOut(output, outputSize, "bad"); return 0; }
        copyOut(output, outputSize, std::string(pc.tls ? "wss" : "ws") + "|" + pc.host + "|" + pc.port + "|" + pc.path);
        return 0;
    }
    if (fn == "connect") {
        if (argc < 4) { copyOut(output, outputSize, "usage: connect url sessionId clientId name"); return 1; }
        { std::string dbg = "connect argv:";
          for (int i = 0; i < argc && i < 6; i++) { dbg += " [" + std::to_string(i) + "]=" + arg(i); }
          logLine("DBG", dbg); }
        Config c;
        if (!parseUrl(arg(0), c)) { copyOut(output, outputSize, "bad url (want ws://host:port/path or wss://host/path)"); return 2; }
        // Array arguments arrive quoted: untrimmed ids come back quoted from the server and
        // own-op matching breaks (echo loop).
        c.sessionId = trimQ(arg(1)); c.clientId = trimQ(arg(2)); c.name = trimQ(arg(3));
        ensureWSA();
        g_run.store(false);
        g_gen.fetch_add(1);
        g_wsUp.store(false);
        { std::lock_guard<std::mutex> lk(g_mu);
          // The outbox survives a reconnect to the same server. On a switch to another server, frames
          // that waited for the old one (ops, file chunks, a join with its password) are dropped (EEM-S23);
          // only those queued in the last 2 s, i.e. by the script that is calling connect now, are kept.
          if (!g_cfg.host.empty() && (g_cfg.host != c.host || g_cfg.port != c.port || g_cfg.tls != c.tls || g_cfg.path != c.path)) {
              const auto now = std::chrono::steady_clock::now();
              std::deque<std::string> keep; std::deque<std::chrono::steady_clock::time_point> keepT;
              for (size_t i = 0; i < g_outbox.size(); i++) {
                  const auto t = i < g_outboxT.size() ? g_outboxT[i] : now;
                  if (now - t <= std::chrono::seconds(2)) { keep.push_back(g_outbox[i]); keepT.push_back(t); }
              }
              if (keep.size() != g_outbox.size()) logLine("DROP", "server changed, " + std::to_string(g_outbox.size() - keep.size()) + " queued frame(s) for the old server dropped");
              g_outbox.swap(keep); g_outboxT.swap(keepT);
          }
          g_cfg = c; g_inbox.clear(); g_inboxBytes = 0; g_ckEnds.clear(); g_ckIdx = 0;
          g_joinFrame.clear(); g_resumeToken.clear(); }
        mfCmd({"reset"});
        g_run.store(true);
        { unsigned gen = g_gen.load(); std::thread(workerMain, gen).detach(); }
        logLine("INFO", std::string("connect ") + arg(0) + " session=" + c.sessionId);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "poll") {
        // The output buffer is outputSize bytes including the terminator. A frame is popped only
        // if it fits; one that can never fit is handed out in ext.chunk parts and popped after
        // its last part. Cutting the joined array instead lost frames and gave SQF a shorter,
        // valid-looking array.
        size_t budget = outputSize > 64 ? (size_t)outputSize - 2 : 0;
        std::string arr = "[";
        size_t used = 2;  // the two brackets
        bool first = true;
        {
            std::lock_guard<std::mutex> lk(g_mu);
            while (g_ckEnds.empty() && !g_inbox.empty()) {
                size_t need = g_inbox.front().size() + (first ? 0 : 1);
                if (used + need > budget) break;
                if (!first) arr += ",";
                first = false;
                arr += g_inbox.front();
                used += need;
                g_inboxBytes -= g_inbox.front().size();
                g_inbox.pop_front();
            }
            if (first && !g_inbox.empty() && budget >= 256) {
                // Front frame alone does not fit: chunked delivery.
                const std::string &f = g_inbox.front();
                if (g_ckEnds.empty()) {
                    // The envelope is about 90 bytes; keep a margin.
                    size_t dataBudget = budget - 2 - 128;
                    size_t start = 0;
                    while (start < f.size()) {
                        size_t esc = 0, end = start;
                        while (end < f.size()) {
                            unsigned char ch = (unsigned char)f[end];
                            size_t w = (ch == '"' || ch == '\\') ? 2 : (ch < 0x20 ? 6 : 1);
                            if (esc + w > dataBudget) break;
                            esc += w; end++;
                        }
                        // Never split a UTF-8 sequence: continuation bytes are 10xxxxxx.
                        while (end > start && end < f.size() && (((unsigned char)f[end]) & 0xC0) == 0x80) end--;
                        if (end == start) end = start + 1;  // cannot happen with a sane budget
                        g_ckEnds.push_back(end);
                        start = end;
                    }
                    g_ckIdx = 0;
                    ++g_ckSeq;
                    logLine("INFO", "chunking oversized inbound frame bytes=" + std::to_string(f.size()) +
                                    " chunks=" + std::to_string(g_ckEnds.size()) + " id=c" + std::to_string(g_ckSeq));
                }
                size_t cs = g_ckIdx == 0 ? 0 : g_ckEnds[g_ckIdx - 1];
                size_t ce = g_ckEnds[g_ckIdx];
                std::string data;
                for (size_t i = cs; i < ce; i++) {
                    unsigned char ch = (unsigned char)f[i];
                    if (ch == '"') data += "\\\"";
                    else if (ch == '\\') data += "\\\\";
                    else if (ch == '\n') data += "\\n";
                    else if (ch == '\r') data += "\\r";
                    else if (ch == '\t') data += "\\t";
                    else if (ch < 0x20) { char b[8]; sprintf_s(b, "\\u%04x", (unsigned)ch); data += b; }
                    else data += (char)ch;
                }
                arr += "{\"v\":1,\"kind\":\"ext.chunk\",\"id\":\"c" + std::to_string(g_ckSeq) +
                       "\",\"i\":" + std::to_string(g_ckIdx) + ",\"n\":" + std::to_string(g_ckEnds.size()) +
                       ",\"d\":\"" + data + "\"}";
                g_ckIdx++;
                if (g_ckIdx >= g_ckEnds.size()) {
                    // Last chunk handed out: only now is the frame really delivered.
                    g_inboxBytes -= g_inbox.front().size();
                    g_inbox.pop_front();
                    g_ckEnds.clear();
                    g_ckIdx = 0;
                }
            } else if (first && !g_inbox.empty()) {
                logLine("INFO", "poll: output buffer too small to deliver anything, frame kept");
            }
        }
        arr += "]";
        copyOut(output, outputSize, arr);
        return 0;
    }
    if (fn == "send") {
        if (argc < 1) { copyOut(output, outputSize, "usage: send json"); return 1; }
        // Arma passes string arguments SQF-literal style: wrapped in "..." with inner quotes
        // doubled ("{""v"":1}"). Unwrap to raw JSON or the server answers bad-json to every
        // frame. The output buffer needs no inverse: SQF receives it verbatim.
        std::string frame = arg(0);
        if (frame.size() >= 2 && frame.front() == '"' && frame.back() == '"') {
            std::string un;
            std::string inner = frame.substr(1, frame.size() - 2);
            for (size_t i = 0; i < inner.size(); i++) {
                if (inner[i] == '"' && i + 1 < inner.size() && inner[i+1] == '"') { un += '"'; i++; }
                // Only a doubled quote collapses: a JSON \" arrives as \"" and must stay \".
                else un += inner[i];
            }
            frame = un;
        }
        if (!g_run.load()) logLine("INFO", "send while the transport is stopped, frame kind=" + frameKind(frame) + " queued (dropped if no connect comes within its age limit)");
        frame = withMfileCap(frame);   // the server sends mfile.* frames only to a client that announces the cap
        if (!pushOutbox(frame)) { copyOut(output, outputSize, "outbox full"); return 4; }
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "resume") {
        // resume(token): the per-client secret; spliced into the replayed join.
        std::string tok = trimQ(arg(0));
        bool hex = tok.size() <= 128;
        for (char ch : tok) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F'))) hex = false;
        if (!hex) { copyOut(output, outputSize, "bad token"); return 1; }
        { std::lock_guard<std::mutex> lk(g_mu); g_resumeToken = tok; }
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "openConsole") {
        copyOut(output, outputSize, openConsole(arg(0)));
        return 0;
    }
    if (fn == "state") {
        size_t q = 0; std::string e;
        { std::lock_guard<std::mutex> lk(g_mu); q = g_outbox.size(); e = g_lastErr; }
        for (auto &ch : e) if (ch == '|' || ch == '"' || ch == '\\') ch = ' ';
        std::string st = g_wsUp.load() ? "up" : (g_run.load() ? "down" : "stopped");
        copyOut(output, outputSize, st + "|" + std::to_string(q) + "|" + e);
        return 0;
    }
    if (fn == "instance") {
        // pid + wall clock + a performance counter, mixed: unique per process even
        // when two games start in the same millisecond on the same profile.
        LARGE_INTEGER pc; QueryPerformanceCounter(&pc);
        FILETIME ft; GetSystemTimeAsFileTime(&ft);
        uint64_t h = 1469598103934665603ull;
        uint64_t parts[4] = { (uint64_t)GetCurrentProcessId(), ((uint64_t)ft.dwHighDateTime << 32) | ft.dwLowDateTime, (uint64_t)pc.QuadPart, (uint64_t)xrnd() };
        for (uint64_t x : parts) { h ^= x; h *= 1099511628211ull; h ^= h >> 29; }
        char b[40]; sprintf_s(b, "ent_%016llx", (unsigned long long)h);
        copyOut(output, outputSize, b);
        return 0;
    }
    if (fn == "intent") {
        copyOut(output, outputSize, readIntent(arg(0)));
        return 0;
    }
    if (fn == "url.workshop") { copyOut(output, outputSize, openWorkshop(arg(0))); return 0; }
    if (fn == "app.open") { copyOut(output, outputSize, appOpen()); return 0; }
    if (fn == "app.find") { copyOut(output, outputSize, appFind()); return 0; }
    if (fn == "export.start") { copyOut(output, outputSize, exportStart(arg(0))); return 0; }
    if (fn == "export.status") { copyOut(output, outputSize, exportStatus()); return 0; }
    if (fn == "export.open") { copyOut(output, outputSize, exportOpen()); return 0; }
    if (fn == "export.dir") { copyOut(output, outputSize, exportsDir(true)); return 0; }
    if (fn == "export.nameok") { copyOut(output, outputSize, exportNameOk(arg(0)) ? "yes" : "no"); return 0; }
    if (fn == "report.bundle") {
        std::string d = trimQ(arg(0));
        copyOut(output, outputSize, reportStart(d == "1", rpUnwrap(arg(1)), trimQ(arg(2)), rpUnwrap(arg(3)), rpUnwrap(arg(4))));
        return 0;
    }
    if (fn == "report.status") { copyOut(output, outputSize, reportStatus()); return 0; }
    if (fn == "report.open") { copyOut(output, outputSize, reportOpen()); return 0; }
    if (fn == "report.dir") { copyOut(output, outputSize, rpReportsDir(true)); return 0; }
    if (fn == "report.redact") { RpCounts rc; std::vector<std::string> none; copyOut(output, outputSize, rpText(rpUnwrap(arg(0)), rc, none)); return 0; }
    if (fn == "crash.pending") { copyOut(output, outputSize, crashPending()); return 0; }
    if (fn == "crash.ack") { copyOut(output, outputSize, crashAck()); return 0; }
    if (fn == "server.start") { copyOut(output, outputSize, srvStart(arg(0))); return 0; }
    if (fn == "server.stop") { copyOut(output, outputSize, srvStop()); return 0; }
    if (fn == "server.status") { copyOut(output, outputSize, srvStatus()); return 0; }
    if (fn == "server.token") { copyOut(output, outputSize, srvTokenNow()); return 0; }
    if (fn == "server.addrs") { copyOut(output, outputSize, srvAddrs()); return 0; }
    if (fn == "tunnel.start") { copyOut(output, outputSize, tunStart()); return 0; }
    if (fn == "tunnel.stop") { copyOut(output, outputSize, tunStop()); return 0; }
    if (fn == "tunnel.status") { copyOut(output, outputSize, tunStatus()); return 0; }
    if (fn == "hosting.read") { copyOut(output, outputSize, hostJson(hostLive())); return 0; }
    if (fn == "hosting.invite") {
        std::string out;
        for (auto &u : hostInvite(hostLive())) out += (out.empty() ? "" : "|") + u;
        copyOut(output, outputSize, out); return 0;
    }
    if (fn == "hosting.mode") { copyOut(output, outputSize, hostingMode(arg(0), arg(1))); return 0; }
    if (fn == "hosting.session") { copyOut(output, outputSize, hostingSession(arg(0), arg(1), arg(2))); return 0; }
    // ---- mission files ----
    if (fn == "mfile.bind") {
        // [missionName, worldName, profileName, getMissionPath "", isHost 0|1]
        if (argc < 5) { copyOut(output, outputSize, "usage: mfile.bind name world profile missionPath isHost"); return 1; }
        mfCmd({"bind", trimQ(arg(0)), trimQ(arg(1)), trimQ(arg(2)), trimQ(arg(3)), trimQ(arg(4)) == "1" || trimQ(arg(4)) == "true" ? "1" : "0", argc >= 6 ? trimQ(arg(5)) : std::string()});
        copyOut(output, outputSize, "requested");
        return 0;
    }
    if (fn == "mfile.reference") { mfEnsureThread(); mfCmd({"reference"}); copyOut(output, outputSize, "requested"); return 0; }
    if (fn == "mfile.refinfo") {
        // "<by>|<age in seconds>" or "-" when no reference copy is known. The age is the server's (its
        // clock), never more than the time since this PC saw that version: a PC whose clock is ahead
        // cannot make a recent reference look old (fn_refPublishDecide publishes over an old one).
        std::string by, out = "-";
        long long at = 0, seen = 0;
        {
            std::lock_guard<std::mutex> lk(g_mfQMu);
            if (!g_mfRefSha.empty()) {
                by = g_mfRefBy.empty() ? std::string("?") : g_mfRefBy; at = g_mfRefAt;
                seen = (long long)std::chrono::duration_cast<std::chrono::seconds>(std::chrono::steady_clock::now() - g_mfRefSeen).count();
            }
        }
        for (auto &ch : by) if (ch == '\"' || ch == '|' || (unsigned char)ch < 0x20) ch = ' ';
        if (!by.empty()) out = by + "|" + std::to_string(std::max<long long>(0, std::min<long long>(seen, (epochMsNow() - at) / 1000)));
        copyOut(output, outputSize, out);
        return 0;
    }
    if (fn == "mfile.unbind") { mfCmd({"unbind", trimQ(arg(0))}); copyOut(output, outputSize, "requested"); return 0; }
    if (fn == "mfile.enable") {
        std::string v = trimQ(arg(0));
        g_mfEnabled.store(!(v == "0" || v == "false"));
        mfCmd({"enable"});
        copyOut(output, outputSize, g_mfEnabled.load() ? "on" : "off");
        return 0;
    }
    if (fn == "mfile.status") {
        mfEnsureThread();
        std::string st; { std::lock_guard<std::mutex> lk(g_mfQMu); st = g_mfStatus; }
        copyOut(output, outputSize, st);
        return 0;
    }
    if (fn == "mfile.resolve") {
        std::string ch = trimQ(arg(0));
        if (ch != "ours" && ch != "theirs" && ch != "both") { copyOut(output, outputSize, "usage: mfile.resolve ours|theirs|both [path]"); return 1; }
        mfCmd({"resolve", ch, trimQ(arg(1))});
        copyOut(output, outputSize, "requested");
        return 0;
    }
    if (fn == "mfile.check") {
        // test hook: the path rules alone (no disk access) -> "ok|<ext>|code|merge" or "<error>"
        MfPath v = mfValidatePath(rpUnwrap(arg(0)));
        copyOut(output, outputSize, v.err.empty() ? "ok|" + v.ext + "|" + (v.code ? "1" : "0") + "|" + (v.mergeable ? "1" : "0") : v.err);
        return 0;
    }
    if (fn == "mfile.sha256") {
        // test hook: SHA-256 (CNG) of the argument string
        copyOut(output, outputSize, sha256hex(rpUnwrap(arg(0))));
        return 0;
    }
    if (fn == "disconnect") {
        g_run.store(false);
        g_gen.fetch_add(1);
        mfCmd({"reset"});
        copyOut(output, outputSize, "ok");
        return 0;
    }
    copyOut(output, outputSize, "EEM v1: connect|poll|send|resume|state|instance|intent|openConsole|server.start|server.stop|server.status|server.token|server.addrs|tunnel.start|tunnel.stop|tunnel.status|hosting.read|hosting.invite|hosting.mode|hosting.session|app.open|app.find|export.start|export.status|export.open|export.dir|report.bundle|report.status|report.open|report.dir|crash.pending|crash.ack|mfile.bind|mfile.unbind|mfile.enable|mfile.status|mfile.resolve|mfile.check|mfile.reference|mfile.refinfo|url.workshop|disconnect");
    return 3;
}

// Legacy single-string form: "func|arg1|arg2|..." (debug convenience).
__declspec(dllexport) void __stdcall RVExtension(char *output, int outputSize, const char *function) {
    std::string in = function ? function : "";
    std::vector<std::string> parts;
    size_t pos = 0;
    for (;;) {
        size_t bar = in.find('|', pos);
        if (bar == std::string::npos) { parts.push_back(in.substr(pos)); break; }
        parts.push_back(in.substr(pos, bar - pos));
        pos = bar + 1;
    }
    std::vector<const char*> argv;
    for (size_t i = 1; i < parts.size(); i++) argv.push_back(parts[i].c_str());
    // Reuse the Args implementation (return code folded into output).
    char tmp[10240] = {0};
    int rc = RVExtensionArgs(tmp, sizeof(tmp), parts.empty() ? "" : parts[0].c_str(),
                             argv.empty() ? nullptr : argv.data(), (int)argv.size());
    std::string out = std::string("[") + std::to_string(rc) + "]" + tmp;
    copyOut(output, outputSize, out);
}

} // extern "C"
