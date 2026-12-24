// EEM transport extension v1: Windows 64-bit, zero dependencies.
// Implements extension/EEM_EXTENSION_SPEC.md (array-args callExtension):
//   connect(url, sessionId, clientId, name[, "hold"]) -> "ok"   (url: ws://host[:port][/path] raw TCP,
//                                              or wss://host[:port][/path] via WinHTTP, TLS cert validated;
//                                              "hold": the worker sends no join of its own, SQF will)
//   parseUrl(url)                           -> "<ws|wss>|host|port|path" or "bad" (debug)
//   poll(timeoutMs)                         -> JSON array of inbound frames ("[]" empty).
//                                              Never truncates: frames that fit are packed
//                                              whole; one that does not fit the output buffer
//                                              is delivered as {"kind":"ext.chunk",...} parts
//                                              (reassembled by fn_fragFeed) and popped only
//                                              after its LAST part was handed out.
//                                              timeoutMs is accepted and ignored: poll never waits.
//   send(jsonFrame)                         -> "ok" (queued, non-blocking)
//   resume(token)                           -> "ok" (token joins the replayed session.join on reconnect)
//   seat.ask() / seat.url()                 -> "<nonce>|<address>" / "<address>": a question for a server at a new
//                                              address, and the address of this connection as it is signed
//   seat.check(token, address, sid, cid, nonce, serverNonce, proof) -> "ok" | "no" | "bad"
//   openConsole(view)                       -> "launcher" | "server" | "error:<reason>"
//                                              (opens the browser; URL built from the connect address only)
//   console.passOpen(token)                 -> "server" | "error:<reason>"   the console on a host pass
//                                              (console.pass, 0.7.0): <scheme>://<connect host:port>/admin/#pass=<token>,
//                                              the token never written to the log
//   server.start([port])                    -> "starting|port|pid" | "already|port|pid" | "attached|port|pid|app|game|other"
//                                              | "error:<reason>" (no-free-port, ...); port = the port actually bound
//                                              runs bin\eem-server.exe as a child (Job Object, killed with the game);
//                                              one server per PC: see hosting.* and EEM_EXTENSION_SPEC.md "Hosting"
//   server.stop()                           -> "stopping|port|pid" | "not-running" | "error:not-owner|<owner>" (attached: detaches only);
//                                              the stop runs on the hosting thread, server.status says when it is done
//   server.status()                         -> "stopped|0|0|no" | "running|port|pid|healthy|starting[|attached:<owner>]"
//                                              | "stopping|port|pid|no" | "exited|port|pid|no|code"
//   server.token()                          -> the admin token of the server in use (own: %LOCALAPPDATA%\EEM\local-server.token;
//                                              attached: the owner's token file named in hosting.json)
//   tunnel.start() / tunnel.stop() / tunnel.status()   cloudflared quick tunnel to this game's server (pinned SHA-256)
//   hosting.read() / hosting.invite() / hosting.mode(mode,url) / hosting.session(id,code,title)   %LOCALAPPDATA%\EEM\hosting.json
//   server.addrs()                          -> "ip,ip": LAN IPv4 addresses to share
//   app.find()                              -> "app" | "none"   (read-only, launches nothing)
//   app.open()                              -> "app" | "download" | "error:rate-limited"
//                                              starts the NEWEST EEM.exe found (mod bin\, Arma 3\!Workshop\*\bin\,
//                                              registry InstallDir, %LOCALAPPDATA%\Programs\EEM; the mod's own on a tie),
//                                              outside the game's process tree and job (startDetached: Steam
//                                              must not see it as part of Arma 3), or opens the download page
//                                              (one constant, kEemDownloadUrl)
//   export.start(sessionId)                 -> "ok|started" | "error:<reason>"   history archive -> %LOCALAPPDATA%\EEM\exports
//   export.status()                         -> "idle" | "running" | "done|<json>|<bytes>|<md>" | "error:<reason>"
//   export.open() / export.dir()            -> opens / returns that folder
//   import.list() / import.inspect(file)    -> the exports folder's .json files / what one holds (JSON)
//   import.start(file) / import.status()    -> POST /admin/api/import to this PC's server (admin token kept here)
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
//   addons.dir() / addons.open() / addons.check() / addons.add(path) / addons.status()
//                                           -> the addons folder (%LOCALAPPDATA%\EEM\addons): open it, unpack and
//                                              read what was dropped there, copy one from a pasted path; nothing in
//                                              an addon is run (see the block "ADDONS FROM THE GAME")
// Not listed here (mfile.*, url.workshop, stats, log.level, report.plan/put/...): see
// EEM_EXTENSION_SPEC.md and the tables in docs/dev/extension.md.
// Wire: RFC6455 WebSocket text frames (server speaks docs/dev/protocol.md JSON).
// Traffic log: %TEMP%\EEM_traffic.log. Read it first when the game and the server disagree.
//
// Build: extension\build.bat (VS2022 or VS 18, x64). It runs
//   cl /nologo /LD /EHsc /O2 /std:c++17 eem_extension.cpp ws2_32.lib winhttp.lib
// with the output in build\dll\EEM_x64.dll. tools/pack_pbo.py ships it to the ROOT of the mod folder, next
// to addons\ (docs/dev/build.md), not to the game root.
//
// Threads: the game thread calls RVExtension* and must come back fast, or Arma reports a
// callExtension error. So the socket I/O lives on the socket worker, and the mission-file hashing
// and writes on the mfile thread; neither ever runs on the game thread. hosting.json writes (and their
// hosting.lock wait) and the server stop run on the hosting thread. What is left on the game thread is
// small and measured: loopback probes that fail at once on a closed port, process spawns for server.start
// and tunnel.start, the cached EEM.exe search, the report plan. Keep anything new and slow off it.

#define _WINSOCK_DEPRECATED_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <winsock2.h>
#include <ws2tcpip.h>
#include <mstcpip.h>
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
#include "cloudflared_pin.h"   // generated: tools/gen_cf_pin.cjs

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

// Session file jobs over the socket (export.socket, import.put) take their answers before SQF and
// the mission-file thread; defined after the namespace, with the export and import code.
static bool sxIntercept(const std::string &msg);
namespace eem {

static const char *kExtVersion = "1.6.0";

// SHA-1 exists only for the WebSocket handshake (Sec-WebSocket-Accept). Nothing secret goes through it.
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

// Cheap xorshift for frame masks, handshake keys and temp-file names. Not a secret source, and the
// unguarded static is shared by every thread: two callers may get the same value. Nothing here cares.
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
    static const char *keys[] = { "password", "adminToken", "resumeToken", "creatorToken", "token", "code", "ticket", "idToken", "nonce", "serverNonce", "proof" };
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
    // The 0.7.0 server keys, whatever field carries them (console.pass.state's `path` holds the pass
    // too, "/admin/#pass=eemp_..."): the prefix stays, the hex after it goes. eemid_ is listed before
    // eemi_ so the longer prefix wins.
    // eeml_ is a list invite (session.join `invite`, allow.invite's answer): one join, 7 days.
    static const char *prefixes[] = { "eemp_", "eemid_", "eema_", "eemi_", "eeml_" };
    for (const char *p : prefixes) {
        const size_t pl = strlen(p);
        size_t at = 0;
        while ((at = s.find(p, at)) != std::string::npos) {
            size_t v = at + pl, e = v;
            while (e < s.size() && ((s[e] >= '0' && s[e] <= '9') || (s[e] >= 'a' && s[e] <= 'f') || (s[e] >= 'A' && s[e] <= 'F'))) e++;
            if (e - v >= 16) s.replace(v, e - v, "***");
            at = v;
        }
    }
}
// Counters and timings for `stats` (docs/dev/diagnostics.md, "Extension"). Atomics: the socket
// worker, the mfile thread and the game thread all update them.
struct ExtStats {
    std::atomic<uint64_t> sendN{0}, sendB{0}, recvN{0}, recvB{0};
    std::atomic<uint64_t> dropInbox{0}, dropOutbox{0}, dropStale{0}, dropMfile{0}, dropBad{0};
    std::atomic<uint64_t> connects{0}, connFails{0}, disconnects{0}, refusals{0};
    std::atomic<uint64_t> latN{0}, latUs{0}, latMaxUs{0};
    std::atomic<uint64_t> hashN{0}, hashUs{0}, hashB{0}, hashMaxUs{0};
    std::atomic<uint64_t> logLines{0}, logSkipped{0};
};
static ExtStats g_st;
static void stMax(std::atomic<uint64_t> &m, uint64_t v) {
    uint64_t cur = m.load();
    while (v > cur && !m.compare_exchange_weak(cur, v)) {}
}
static uint64_t usNow() {
    static LARGE_INTEGER f = []() { LARGE_INTEGER x; QueryPerformanceFrequency(&x); return x; }();
    LARGE_INTEGER c; QueryPerformanceCounter(&c);
    return (uint64_t)((double)c.QuadPart * 1000000.0 / (double)f.QuadPart);
}

// Log levels (log.level): error 0, warn 1, info 2 (default), debug 3, trace 4. Per-frame SEND/RECV
// lines are debug and hold the kind and size only; whole frames (redacted) only at trace, because a
// frame carries mission content.
static std::atomic<int> g_logLevel{2};
static int kindLevel(const char *k) {
    if (strcmp(k, "ERROR") == 0) return 0;
    if (strcmp(k, "DROP") == 0 || strcmp(k, "WARN") == 0) return 1;
    if (strcmp(k, "DBG") == 0 || strcmp(k, "SEND") == 0 || strcmp(k, "RECV") == 0) return 3;
    return 2;
}
static std::string frameKind(const std::string &f);
static FILE *g_log = nullptr;
static std::mutex g_logMu;
static const long LOG_ROTATE_BYTES = 10L * 1024 * 1024;
static void logLine(const char *kind, const std::string &msg) {
    if (kindLevel(kind) > g_logLevel.load()) { g_st.logSkipped++; return; }
    std::string one;
    const bool frame = (strcmp(kind, "SEND") == 0 || strcmp(kind, "RECV") == 0) && !msg.empty() && msg[0] == '{';
    if (frame && g_logLevel.load() < 4) one = "kind=" + frameKind(msg) + " bytes=" + std::to_string(msg.size());
    else for (char c : msg) { if (c != '\r' && c != '\n') one += c; }
    logRedact(one);
    if (one.size() > 2000) one = one.substr(0, 2000) + "...[truncated]";
    SYSTEMTIME st; GetLocalTime(&st);
    char ts[16]; sprintf_s(ts, "%02d:%02d:%02d.%03d", st.wHour, st.wMinute, st.wSecond, st.wMilliseconds);
    std::lock_guard<std::mutex> lk(g_logMu);
    char tmp[MAX_PATH] = {0};
    GetTempPathA(MAX_PATH, tmp);
    const std::string p = std::string(tmp) + "EEM_traffic.log";
    if (!g_log) {
        g_log = fopen(p.c_str(), "a");
        if (!g_log) return;
    }
    // Bounded: 10 MB, then one rotation to EEM_traffic.log.1.
    if (ftell(g_log) > LOG_ROTATE_BYTES) {
        fclose(g_log);
        const std::string old = p + ".1";
        MoveFileExA(p.c_str(), old.c_str(), MOVEFILE_REPLACE_EXISTING);
        g_log = fopen(p.c_str(), "a");
        if (!g_log) return;
    }
    g_st.logLines++;
    fprintf(g_log, "%s %s %s\n", ts, kind, one.c_str());
    fflush(g_log);
}

// Connection state, shared by the game thread and the socket worker. g_mu guards what is not atomic.
struct Config {
    std::string host, port = "80", path = "/";
    bool tls = false;
    std::string sessionId, clientId, name;
    bool hold = false;   // SQF joins once the server has proven the seat (seat.ask): the worker must not join on its own
};

static bool sameServer(const Config &a, const Config &b) { return a.host == b.host && a.port == b.port && a.tls == b.tls && a.path == b.path; }

static std::mutex g_mu;
static Config g_cfg;
static std::deque<std::string> g_inbox;   // server -> SQF (JSON object strings)
static std::deque<std::string> g_outbox;  // SQF -> server
// Enqueue time of each g_outbox entry, same order, so the two deques must always be pushed and
// popped together. isStaleUiOpen uses it: a ui.open that waited 5 s for a dead server is
// dropped at flush, because by then the person closed the panel and a lobby popping up late is worse.
static std::deque<std::chrono::steady_clock::time_point> g_outboxT;
// Per-client secret the server issued (session.state.you.resumeToken). SQF hands
// it down with "resume"; it is spliced into the replayed join on RECONNECT,
// because the join SQF sent first predates the token and the server refuses a
// rejoin of a known clientId without it. Cleared by connect().
static std::string g_resumeToken;
static size_t g_inboxBytes = 0;           // bytes held in g_inbox (bounded)
// The last session.join / session.list SQF sent: replayed on every RECONNECT so
// the server gets the same identity (clientId, caps, code, since) it got the
// first time. The worker never invents a join of its own: one with an empty sessionId gets
// unknown-session from the server in listen mode.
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

// The worker of generation `gen` still speaks for this game. A frame is only taken from or put in the
// queues under g_mu with this checked there: connect() bumps g_gen BEFORE it empties them under g_mu, so
// whatever a superseded worker does next, the queues of the new server never see it, and it never sees them.
static bool genLive(unsigned gen) { return g_run.load() && g_gen.load() == gen; }
// `from`: the worker the frame came through, nullptr for a note written by the extension itself.
static void pushInbox(const std::string &s, const unsigned *from = nullptr) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (from && !genLive(*from)) { logLine("DROP", "inbound frame of a server this game left, bytes=" + std::to_string(s.size())); return; }
    if (g_inbox.size() < 2000 && g_inboxBytes + s.size() <= kMaxInboxBytes) {
        g_inbox.push_back(s);
        g_inboxBytes += s.size();
    } else {
        // Never a silent drop: the traffic log is the offline evidence.
        g_st.dropInbox++;
        logLine("DROP", "inbox full, inbound frame dropped bytes=" + std::to_string(s.size()));
    }
}
// One JSON value, checked without building it: an inbound session.state can be megabytes, and the Jv
// reader's node budget is sized for mfile frames. Strict where it matters to SQF: no raw control
// character in a string, numbers in JSON's own grammar, at most 256 levels deep. An escaped NUL
// (backslash, u, 0000) is valid JSON and is let through: the server accepts it from a member and writes it back,
// SQF's parser has always taken it, and refusing it here would drop a broadcast op, a revision gap
// on every client. Only a RAW NUL is refused (inboundOk): it ends the poll output's C string. For an
// object at the top it also gives the TOP-LEVEL "kind" (a "kind" inside a nested object is not the
// frame's) and where each top-level key starts, so a placeholder can be told from a nested copy.
struct JScan {
    const std::string &s; size_t i = 0;
    std::string kind; int kinds = 0;
    std::vector<std::pair<std::string, size_t>> topKeys;  // key, offset of its opening quote
    explicit JScan(const std::string &x) : s(x) {}
    void ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }
    bool str(std::string *out) {
        if (i >= s.size() || s[i] != '"') return false;
        i++;
        while (i < s.size()) {
            unsigned char c = (unsigned char)s[i++];
            if (c == '"') return true;
            if (c < 0x20) return false;
            if (c != '\\') { if (out) *out += (char)c; continue; }
            if (i >= s.size()) return false;
            char e = s[i++];
            if (e == 'u') {
                if (i + 4 > s.size()) return false;
                unsigned v = 0;
                for (int k = 0; k < 4; k++) { char h = s[i++]; v <<= 4;
                    if (h >= '0' && h <= '9') v |= (unsigned)(h - '0'); else if (h >= 'a' && h <= 'f') v |= (unsigned)(h - 'a' + 10); else if (h >= 'A' && h <= 'F') v |= (unsigned)(h - 'A' + 10); else return false; }
                if (out) *out += '?';
            } else if (e == '"' || e == '\\' || e == '/' || e == 'b' || e == 'f' || e == 'n' || e == 'r' || e == 't') {
                if (out) *out += e;
            } else return false;
        }
        return false;
    }
    bool digits() { size_t a = i; while (i < s.size() && s[i] >= '0' && s[i] <= '9') i++; return i > a; }
    bool num() {
        if (i < s.size() && s[i] == '-') i++;
        if (i >= s.size()) return false;
        if (s[i] == '0') i++; else if (!digits()) return false;
        if (i < s.size() && s[i] == '.') { i++; if (!digits()) return false; }
        if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) { i++; if (i < s.size() && (s[i] == '+' || s[i] == '-')) i++; if (!digits()) return false; }
        return true;
    }
    bool value(int depth) {
        if (depth > 256) return false;
        ws();
        if (i >= s.size()) return false;
        char c = s[i];
        if (c == '{') {
            i++; ws();
            if (i < s.size() && s[i] == '}') { i++; return true; }
            for (;;) {
                ws();
                size_t ks = i; std::string k;
                if (!str(depth == 0 ? &k : nullptr)) return false;
                ws(); if (i >= s.size() || s[i] != ':') return false;
                i++; ws();
                if (depth == 0) {
                    topKeys.emplace_back(k, ks);
                    if (k == "kind") {
                        kinds++;
                        std::string kv;
                        if (i < s.size() && s[i] == '"') { if (!str(&kv)) return false; kind = kv; }
                        else { kind.clear(); if (!value(depth + 1)) return false; }
                    } else if (!value(depth + 1)) return false;
                } else if (!value(depth + 1)) return false;
                ws();
                if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == '}') { i++; return true; }
                return false;
            }
        }
        if (c == '[') {
            i++; ws();
            if (i < s.size() && s[i] == ']') { i++; return true; }
            for (;;) {
                if (!value(depth + 1)) return false;
                ws();
                if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == ']') { i++; return true; }
                return false;
            }
        }
        if (c == '"') return str(nullptr);
        if (s.compare(i, 4, "true") == 0) { i += 4; return true; }
        if (s.compare(i, 5, "false") == 0) { i += 5; return true; }
        if (s.compare(i, 4, "null") == 0) { i += 4; return true; }
        return num();
    }
    // Exactly one value, nothing after it but whitespace.
    bool whole() { if (!value(0)) return false; ws(); return i == s.size(); }
    // The frame's own kind: one top-level "kind", a short plain string; "?" otherwise.
    std::string topKind() const {
        if (kinds != 1 || kind.empty() || kind.size() > 40) return "?";
        for (char ch : kind) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-')) return "?";
        return kind;
    }
};
// "kind" of a JSON frame, read at the top level only (a nested {"kind":...} is data, not the frame's
// kind): for the DROP lines (never the frame itself: it may hold a password) and for every decision
// taken on the kind (the admin-token fill, the mfile routing, the join replay). "?" for anything that is
// not one JSON object with exactly one top-level string "kind".
static std::string frameKind(const std::string &f) {
    JScan j(f);
    if (!j.whole()) return "?";
    return j.topKind();
}
// Valid UTF-8: no stray continuation byte, no overlong form, no surrogate, nothing past U+10FFFF.
static bool utf8Ok(const std::string &m) {
    size_t i = 0, n = m.size();
    while (i < n) {
        unsigned char c = (unsigned char)m[i];
        if (c < 0x80) { i++; continue; }
        int len; unsigned cp;
        if (c >= 0xC2 && c <= 0xDF) { len = 2; cp = c & 0x1F; }
        else if (c >= 0xE0 && c <= 0xEF) { len = 3; cp = c & 0x0F; }
        else if (c >= 0xF0 && c <= 0xF4) { len = 4; cp = c & 0x07; }
        else return false;
        if (i + len > n) return false;
        for (int k = 1; k < len; k++) { unsigned char d = (unsigned char)m[i + k]; if ((d & 0xC0) != 0x80) return false; cp = (cp << 6) | (d & 0x3F); }
        if ((len == 3 && cp < 0x800) || (len == 4 && (cp < 0x10000 || cp > 0x10FFFF)) || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
        i += len;
    }
    return true;
}
// What may reach SQF from the server: valid UTF-8, no NUL, exactly one JSON object. SQF decodes a
// poll as ONE array of frames, so a single bad frame in it would make the whole batch undecodable and every
// good frame beside it would be lost (and a lost op leaves a revision gap). Such a frame is dropped here,
// alone, with a DROP line; the kind is never read from it.
static bool inboundOk(const std::string &m, const char *&why) {
    if (m.find('\0') != std::string::npos) { why = "a NUL byte"; return false; }
    if (!utf8Ok(m)) { why = "not UTF-8"; return false; }
    size_t k = 0;
    while (k < m.size() && (m[k] == ' ' || m[k] == '\t' || m[k] == '\n' || m[k] == '\r')) k++;
    if (k >= m.size() || m[k] != '{') { why = "not a JSON object"; return false; }
    JScan j(m);
    if (!j.whole()) { why = "not exactly one valid JSON object"; return false; }
    return true;
}
static bool isJoinFrame(const std::string &f) {
    if (f.size() > 8192) return false;
    std::string k = frameKind(f);
    return k == "session.join" || k == "session.list";
}
// `forGen`: the connection this frame belongs to, for the threads that go on working while the player
// changes server (mission files, session file jobs). nullptr: SQF, on the game thread like connect().
static bool pushOutbox(const std::string &s, const unsigned *forGen = nullptr) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (forGen && g_gen.load() != *forGen) { logLine("DROP", "frame kind=" + frameKind(s) + " of a connection that is over, not sent"); return false; }
    if (isJoinFrame(s)) g_joinFrame = s;
    if (g_outbox.size() < 1000) {
        g_outbox.push_back(s);
        g_outboxT.push_back(std::chrono::steady_clock::now());
        return true;
    }
    g_st.dropOutbox++;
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
    // The same allowlist as SQF's fn_urlValid (letters, digits and . - : [ ] / _ %, at most 200): no CR/LF
    // that would end up in the HTTP upgrade request line, no ? or # that would make a host out of a path.
    if (url.size() > 200) return false;
    for (char ch : url) {
        bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == ':' || ch == '[' || ch == ']' || ch == '/' || ch == '_' || ch == '%';
        if (!ok) return false;
    }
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
    // A host name or an IPv4 address: letters, digits, dot, dash, underscore (no brackets, %, : or /).
    for (char ch : c.host) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == '_')) return false;
    return !c.host.empty() && !c.port.empty();
}

// The address as it is signed (seatProof): what this DLL really dials, spelled one way. Host in lower
// case, no port the scheme implies, no slash at the end. The server's twin is canonical() in seat.rs.
static std::string canonUrl(const Config &c) {
    int port = atoi(c.port.c_str());
    if (c.host.empty() || port < 1 || port > 65535) return "";
    std::string host = c.host, path = c.path;
    for (auto &ch : host) if (ch >= 'A' && ch <= 'Z') ch = (char)(ch + 32);
    while (!path.empty() && path.back() == '/') path.pop_back();
    return std::string(c.tls ? "wss" : "ws") + "://" + host + (port == (c.tls ? 443 : 80) ? "" : ":" + std::to_string(port)) + path;
}

// The ws:// path: plain WinSock, framing done by hand.
static bool sendAll(SOCKET s, const char *buf, int len) {
    int sent = 0;
    while (sent < len) {
        int n = send(s, buf + sent, len - sent, 0);
        if (n <= 0) return false;
        sent += n;
    }
    return true;
}

// recv exactly len bytes; false on error, or as soon as run() says no (true = keep running).
// It means RUN, not stop: an early version passed it to a parameter called stopFlag and every
// receive failed at once (docs/dev/extension.md, "Pitfalls"). The 250 ms select is how fast a stop lands.
// It must know the worker's generation, not g_run alone: connect() clears g_run and sets it again at
// once, so a server that sent half a frame kept the old worker here, and the next one waiting, for good.
using RunFn = std::function<bool()>;
static bool recvAll(SOCKET s, char *buf, int len, const RunFn &run) {
    int got = 0;
    while (got < len) {
        if (!run()) return false;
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

// Client frames must be masked (RFC 6455 5.3); a server closes the connection on an unmasked one.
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

// Receives one whole TEXT message, joining fragments and answering pings on the way.
// false on close, error or stop. true with an empty `out` usually means a ping or pong came in:
// the caller gets a turn to flush its outbox.
static bool wsRecvText(SOCKET s, std::string &out, const RunFn &run) {
    out.clear();
    for (;;) {
        uint8_t h[2];
        if (!recvAll(s, (char*)h, 2, run)) return false;
        uint8_t opcode = h[0] & 0x0F;
        bool masked = (h[1] & 0x80) != 0;
        uint64_t len = h[1] & 0x7F;
        if (len == 126) {
            uint8_t e[2];
            if (!recvAll(s, (char*)e, 2, run)) return false;
            len = ((uint64_t)e[0] << 8) | e[1];
        } else if (len == 127) {
            uint8_t e[8];
            if (!recvAll(s, (char*)e, 8, run)) return false;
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
        if (masked && !recvAll(s, (char*)mask, 4, run)) return false;
        std::string chunk;
        chunk.resize((size_t)len);
        if (len && !recvAll(s, chunk.data(), (int)len, run)) return false;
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

// The wss:// path goes through WinHTTP, so Windows does TLS and checks the certificate.
// A reader thread blocks in WinHttpWebSocketReceive and queues whole text
// messages; the worker polls that queue, so the worker loop is transport-neutral.
struct TlsConn {
    HINTERNET hSes = nullptr, hCon = nullptr, hReq = nullptr, hWs = nullptr;
    std::mutex mu;
    std::condition_variable cv;
    std::deque<std::string> q;
    size_t qBytes = 0;             // bytes held in q (bounded, see tlsReader)
    bool closed = false, closing = false;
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
                {
                    // The worker can be busy for a while (a send the server does not read). Past 16 MiB this
                    // thread stops reading, so TCP holds the server back as it does on ws://.
                    std::unique_lock<std::mutex> lk(c->mu);
                    c->cv.wait(lk, [c] { return c->closing || c->qBytes < 16u * 1024 * 1024; });
                    if (c->closing) break;
                    c->qBytes += acc.size();
                    c->q.push_back(std::move(acc));
                }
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
    { std::lock_guard<std::mutex> lk(c->mu); c->closing = true; }
    c->cv.notify_all();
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
    if (!c->q.empty()) { out = std::move(c->q.front()); c->q.pop_front(); c->qBytes -= out.size(); c->cv.notify_all(); return 1; }
    return c->closed ? -1 : 0;
}

static std::timed_mutex g_workerMu;   // held for the whole life of a worker: one socket at a time (workerMain)
// Mission files. Wire format: docs/dev/protocol.md "Mission files"; rules: docs/dev/extension.md.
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

// A minimal JSON reader for the mfile frames (and the problem report's view of hosting.json and the
// launch intent). Untrusted input: the
// depth and node budget in value() is the only thing between a hostile frame and an out-of-memory game.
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
static std::string sha256hexRaw(const std::string &data);
static std::string sha256hex(const std::string &data) {
    uint64_t t0 = usNow();
    std::string r = sha256hexRaw(data);
    uint64_t us = usNow() - t0;
    g_st.hashN++; g_st.hashUs += us; g_st.hashB += data.size(); stMax(g_st.hashMaxUs, us);
    return r;
}
static std::string sha256hexRaw(const std::string &data) {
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

// A MEMBER BACK THROUGH ANOTHER ADDRESS (seat.prove / seat.proof, docs/dev/protocol.md). A resume token
// only goes back to the server that gave it out, and a server at a new address has to show that it is
// that one before it gets anything. It signs the address the game dialled, so a server in the middle
// that passes the question on gets an answer for its own address, which the real one never signs.
static std::string hmacSha256hex(const std::string &key, const std::string &msg) {
    static BCRYPT_ALG_HANDLE alg = nullptr;
    static std::mutex m;
    std::lock_guard<std::mutex> lk(m);
    if (!alg && BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, BCRYPT_ALG_HANDLE_HMAC_FLAG) != 0) { alg = nullptr; return ""; }
    BCRYPT_HASH_HANDLE h = nullptr;
    if (BCryptCreateHash(alg, &h, nullptr, 0, (PUCHAR)key.data(), (ULONG)key.size(), 0) != 0) return "";
    UCHAR d[32];
    bool ok = BCryptHashData(h, (PUCHAR)msg.data(), (ULONG)msg.size(), 0) == 0 && BCryptFinishHash(h, d, 32, 0) == 0;
    BCryptDestroyHash(h);
    if (!ok) return "";
    static const char *H = "0123456789abcdef";
    std::string o;
    for (int k = 0; k < 32; k++) { o += H[d[k] >> 4]; o += H[d[k] & 15]; }
    return o;
}
static bool hex64(const std::string &s) {
    if (s.size() != 64) return false;
    for (char ch : s) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) return false;
    return true;
}
// The key and the signed text of server-rs/src/seat.rs; tests/fixtures/seat_proof.json holds both to it.
static std::string seatProof(const std::string &token, const std::string &url, const std::string &sid, const std::string &cid, const std::string &nonce, const std::string &serverNonce) {
    std::string m = "eem-seat-proof-v1\n";
    for (const std::string *f : { &url, &sid, &cid, &nonce, &serverNonce }) m += std::to_string(f->size()) + ":" + *f + "\n";
    return hmacSha256hex(sha256hexRaw("eem-seat-proof::" + token), m);
}
/** "ok", "no" (not that server, or not at that address) or "bad" (not a proof at all). */
static std::string seatCheck(const std::string &token, const std::string &url, const std::string &sid, const std::string &cid, const std::string &nonce, const std::string &serverNonce, const std::string &proof) {
    if (token.empty() || url.empty() || sid.empty() || cid.empty() || !hex64(nonce) || !hex64(serverNonce) || !hex64(proof)) return "bad";
    const std::string want = seatProof(token, url, sid, cid, nonce, serverNonce);
    if (want.size() != 64) return "bad";
    unsigned diff = 0;   // every byte looked at, wherever the first difference is
    for (size_t i = 0; i < 64; i++) diff |= (unsigned)((unsigned char)want[i] ^ (unsigned char)proof[i]);
    return diff == 0 ? "ok" : "no";
}
static std::string randomHex32() {
    UCHAR r[32];
    if (BCryptGenRandom(nullptr, r, sizeof(r), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return "";
    static const char *H = "0123456789abcdef";
    std::string o;
    for (UCHAR b : r) { o += H[b >> 4]; o += H[b & 15]; }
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

// Windows device names: a file called so IS the device, whatever its extension. CON PRN AUX NUL,
// COM0-9 and LPT0-9 (the superscript digits too: COM\xC2\xB9 is COM1 to Windows), CONIN$ CONOUT$
// CLOCK$. `stem` is the segment up to its first '.'; spaces before the dot do not save it ("nul .txt"
// is NUL). The one copy in the extension: mfValidatePath and the zip reader (winSegmentOk) both use
// it. Same list as server-rs mfiles.rs reserved(); eem-common names.rs has it without CLOCK$.
static bool winReserved(std::string stem) {
    while (!stem.empty() && stem.back() == ' ') stem.pop_back();
    std::string s = lowerA(stem);
    if (s == "con" || s == "prn" || s == "aux" || s == "nul" || s == "conin$" || s == "conout$" || s == "clock$") return true;
    if (s.size() < 4 || (s.compare(0, 3, "com") != 0 && s.compare(0, 3, "lpt") != 0)) return false;
    std::string r = s.substr(3);
    if (r.size() == 1 && r[0] >= '0' && r[0] <= '9') return true;
    return r == "\xC2\xB9" || r == "\xC2\xB2" || r == "\xC2\xB3";
}
// One path segment Windows writes as exactly that name, inside its folder: not empty, not . or ..,
// at most 255 bytes, no trailing dot or space (Windows drops them: "a." is "a"), no control
// character, none of < > : " | ? * \, not a device name. Vectors: tests/fixtures/entry_names.json
// (extension/addons_selftest.py here, eem-common names.rs in the app).
static bool winSegmentOk(const std::string &s) {
    if (s.empty() || s == "." || s == ".." || s.size() > 255) return false;
    if (s.back() == '.' || s.back() == ' ') return false;
    for (unsigned char c : s) {
        if (c < 0x20 || c == 0x7F) return false;
        if (c == '<' || c == '>' || c == ':' || c == '"' || c == '|' || c == '?' || c == '*' || c == '\\') return false;
    }
    return !winReserved(s.substr(0, s.find('.')));
}

// The path rules: same order and same error codes as validate_path in server-rs/src/mfiles.rs.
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
    for (const auto &s : segs) {
        if (s.empty()) return bad("mfile-bad-path", "empty segment");
        for (unsigned char c : s) {
            bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == ' ' || c == '_' || c == '.' || c == '-';
            if (!ok) return bad("mfile-bad-path", "character outside [A-Za-z0-9 _.-]");
        }
        if (s[0] == '.' || s[0] == ' ') return bad("mfile-bad-path", "segment starts with . or space");
        if (s.back() == '.' || s.back() == ' ') return bad("mfile-bad-path", "segment ends with . or space");
        if (winReserved(s.substr(0, s.find('.')))) return bad("mfile-bad-path", "reserved device name");
    }
    const std::string &name = segs.back();
    size_t dot = name.rfind('.');
    if (dot == std::string::npos || dot == 0) return bad("mfile-bad-ext", "no extension");
    std::string ext = lowerA(name.substr(dot + 1));
    // The one .sqm EEM syncs: the reference copy of a complete member's mission.sqm, in a folder Eden
    // never loads; whole-file, never merged (server: REFERENCE_KEY in server-rs/src/mfiles.rs). It is CODE here: a
    // mission.sqm carries every member's init fields and trigger statements, and the docs tell people to
    // copy it back by hand, so it travels only where code does (effective code flag, mfCodeOk).
    if (lowerA(p) == "eem_reference/mission_reference.sqm") { r.key = lowerA(p); r.ext = ext; r.code = true; r.mergeable = false; return r; }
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
// This PC's own consent to code files (mfile.allowCode), bound to one session id: "" = refused. The
// server's manifest flag alone never lets code in or out; both must say yes (mfCodeOk). Guarded by
// g_mfQMu; cleared by connect and disconnect, so a new server starts from "no".
static std::string g_mfLocalCodeSid;

// Everything named m_* belongs to the mfile thread and has no lock. Other threads go through the
// g_mf* queues and copies (under g_mfQMu) and the g_mfEnabled atomic, never through an m_*.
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

// The effective code flag, on the mfile thread: the session allows code (manifest allowCode) AND this
// PC accepted it for this very session id. A server that swaps the session id under an accepted flag
// gets "no".
static bool mfCodeOk() {
    if (!m_allowCode || m_sid.empty()) return false;
    std::lock_guard<std::mutex> lk(g_mfQMu);
    return g_mfLocalCodeSid == m_sid;
}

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

// The path a handle really points at (\\?\C:\..., links resolved), "" when Windows cannot say.
static std::wstring finalPathOf(HANDLE h) {
    std::wstring b(512, L'\0');
    DWORD n = GetFinalPathNameByHandleW(h, &b[0], (DWORD)b.size(), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (n >= b.size()) { b.assign((size_t)n + 1, L'\0'); n = GetFinalPathNameByHandleW(h, &b[0], (DWORD)b.size(), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS); }
    if (n == 0 || n >= b.size()) return std::wstring();
    b.resize(n);
    return b;
}
// Read a file of the bound mission folder to hash or upload it, checked again at the moment of the
// read: the scan saw a plain file, but a parent folder can have become a junction since, or the file a
// link. Opened without following a reparse point; the handle's final path must lie under the folder's
// own final path; a file with more than one hard link is refused (its content is also a file
// somewhere else, maybe outside). mfHash and mfStartUpload read through it, never through the bare path.
static bool mfReadLocal(const std::string &rel, std::string &out, std::string &why) {
    std::wstring abs;
    if (!mfContained(rel, abs, why)) return false;
    HANDLE h = CreateFileW(abs.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (h == INVALID_HANDLE_VALUE) { why = "unreadable"; return false; }
    BY_HANDLE_FILE_INFORMATION bi;
    bool ok = GetFileInformationByHandle(h, &bi) != 0;
    if (!ok) why = "unreadable";
    else if (bi.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) { ok = false; why = "a link or a folder, not a file"; }
    else if (bi.nNumberOfLinks > 1) { ok = false; why = "a hard link (its content is also a file elsewhere)"; }
    if (ok) {
        HANDLE d = CreateFileW(m_folder.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
        std::wstring fd = d == INVALID_HANDLE_VALUE ? std::wstring() : finalPathOf(d);
        if (d != INVALID_HANDLE_VALUE) CloseHandle(d);
        std::wstring fp = finalPathOf(h);
        if (fd.empty() || fp.size() <= fd.size() + 1 || !ieqW(fp.substr(0, fd.size() + 1), fd + L"\\")) { ok = false; why = "outside the mission folder"; }
    }
    LARGE_INTEGER sz{};
    if (ok && (!GetFileSizeEx(h, &sz) || (uint64_t)sz.QuadPart > kMfMaxFile)) { ok = false; why = "larger than 8 MiB"; }
    if (ok) {
        out.resize((size_t)sz.QuadPart);
        DWORD got = 0; size_t off = 0;
        while (off < out.size()) { DWORD want = (DWORD)std::min<size_t>(out.size() - off, 1u << 20); if (!ReadFile(h, &out[off], want, &got, nullptr) || got == 0) { ok = false; why = "unreadable"; break; } off += got; }
    }
    CloseHandle(h);
    if (!ok) out.clear();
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

// One index per bound folder, named after a hash of its lowercased path. It holds the SHA-256 of
// each file at its last sync: the "I" that mfReconcile compares the disk and the server against.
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

// m_gen: the connection the state above belongs to, taken at each "reset" (connect and disconnect queue one).
static unsigned m_gen = 0;
static void mfSendFrame(const std::string &f) { pushOutbox(f, &m_gen); }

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
    std::string d, why;
    if (!mfReadLocal(L.path, d, why)) {
        // Said once per path and reason (the scan comes back every few seconds): a link is not
        // going to fix itself, and a locked file is retried quietly.
        static std::set<std::string> told;
        if (why != "unreadable" && told.size() < 256 && told.insert(L.path + "|" + why).second) mfNote("refused", L.path, "", why);
        return false;
    }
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

// Decides what happens to one path, from three hashes: L on disk, R on the server, I in the index.
// L == I: nobody touched it here, take the server's. L != I: edited here, send it with baseSha = I
// and let the server merge. No I while the server has the file (never synced, say a first join): the
// server's version wins and the local one is backed up first, never uploaded over it. force = branch switch: the folder
// takes the branch's files, again with a backup of anything that differs from I.
// Wire details: docs/dev/protocol.md.
static void mfReconcile(const std::string &key, bool force) {
    auto ri = m_remote.find(key);
    auto li = m_scan.find(key);
    MfLocal *L = (li != m_scan.end() && li->second.present) ? &li->second : nullptr;
    if (L && !mfHash(*L)) return;          // unreadable or too large: next scan
    auto ii = m_idx.find(key);
    const std::string I = ii == m_idx.end() ? std::string() : ii->second;
    bool code = ri != m_remote.end() ? ri->second.code : (L ? mfValidatePath(L->path).code : false);
    if (code && !mfCodeOk()) return;       // held: code files need the session's allowInit AND this PC's consent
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
        if (v.code && !mfCodeOk()) continue;
        std::string data;
        std::string why;
        if (!mfReadLocal(li->second.path, data, why)) { mfNote("refused", li->second.path, "", why); continue; }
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
        if (ri->second.code && !mfCodeOk()) continue;
        MfDown d; d.key = job.first; d.path = ri->second.path; d.sha = ri->second.sha; d.force = job.second; d.next = 0; d.n = 1;
        m_down = d; m_downBusy = true;
        mfRequestChunk();
        return;
    }
}
static void mfFinishDownload() {
    m_downBusy = false;
    if (sha256hex(m_down.data) != m_down.sha) { mfNote("refused", m_down.path, "", "content does not match its sha256"); return; }
    // The flag may have dropped while the chunks came in (consent withdrawn, session settings changed).
    if (mfValidatePath(m_down.path).code && !mfCodeOk()) { logLine("MFILE", "download of " + m_down.path + " dropped: code is not accepted on this PC now"); return; }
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
    // Names are for one status line. A server can put megabytes in each, and a new path in each frame:
    // unbounded, that is the game's memory (bad_alloc on this thread ends the process).
    auto cut = [](std::string t, size_t max) { if (t.size() > max) { while (max > 0 && (((unsigned char)t[max]) & 0xC0) == 0x80) max--; t.resize(max); } return t; };
    r.by = cut(e.str("byName"), 200); if (r.by.empty()) r.by = cut(e.str("by"), 200);
    r.deleted = e.flag("deleted"); r.conflicted = e.flag("conflicted"); r.code = v.code;
    const Jv *cw = e.get("conflictWith");
    if (cw && cw->t == Jv::Arr) for (auto &x : cw->a) if (x.t == Jv::Str && r.conflictWith.size() < 400) r.conflictWith += (r.conflictWith.empty() ? "" : ", ") + cut(x.s, 200);
    // The sha is echoed back into outbound JSON unescaped: lowercase hex only.
    if (r.sha.find_first_not_of("0123456789abcdef") != std::string::npos) r.sha.clear();
    if (r.sha.size() != 64 && !r.deleted) return;
    // The server keeps 512 live files and 64 deleted ones per branch.
    if (m_remote.size() >= 4096 && !m_remote.count(v.key)) { logLine("DROP", "mfile entry past 4096 paths, ignored"); return; }
    if (v.key == "eem_reference/mission_reference.sqm" && !r.deleted && r.sha != m_refSha) { m_refSha = r.sha; m_refBy = r.by; m_refAt = e.num("at", 0); if (m_refAt <= 0) m_refAt = epochMsNow(); m_refSeen = std::chrono::steady_clock::now(); }
    m_remote[v.key] = r;
}

// Rebuilds the `mfile.status` string (field order: docs/dev/extension.md) and the refinfo copies.
// The game thread only ever reads these copies, so it never waits for a scan or a hash.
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
    std::string out = st + "|" + std::to_string(synced) + "|" + std::to_string(pending) + "|" + std::to_string(conflicts) + "|" + fld(mission) + "|" + fld(conflict) + "|" + conflictCode + "|" + (mfCodeOk() ? "1" : "0") + "|" + fld(m_bindDetail) + "|" + std::to_string(total);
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

// The mfile thread. Wakes on a frame or a command, or every 250 ms; walks the folder every 2 s.
// Started on first use, detached, never joined: it lives as long as the game process.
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
            } else if (c[0] == "allowCode") {
                // This PC's consent changed: code files held so far are reconciled now (or stay held).
                logLine("MFILE", std::string("code files on this PC: ") + (mfCodeOk() ? "accepted" : "refused") + (m_allowCode ? "" : " (the session does not share code)"));
                if (m_haveManifest && mfActive()) { mfScan(); mfReconcileAll(false); }
            } else if (c[0] == "reset") {
                m_gen = g_gen.load();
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
                    if (mfValidatePath(L.path).code && !mfCodeOk()) continue;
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
static bool mfIntercept(const std::string &msg, unsigned gen) {
    if (frameKind(msg).compare(0, 6, "mfile.") != 0) return false;
    mfEnsureThread();
    {
        std::lock_guard<std::mutex> lk(g_mfQMu);
        if (!genLive(gen)) return true;
        if (g_mfFrames.size() < 4096 && g_mfFrameBytes + msg.size() <= 64u * 1024 * 1024) { g_mfFrames.push_back(msg); g_mfFrameBytes += msg.size(); }
        else { g_st.dropMfile++; logLine("DROP", "mfile frame queue full bytes=" + std::to_string(msg.size())); }
    }
    g_mfCv.notify_all();
    // A short trace only: a data frame carries up to 171 KiB of base64.
    std::string k = frameKind(msg);
    size_t pp = msg.find("\"path\":\"");
    std::string p = pp == std::string::npos ? "" : msg.substr(pp + 8, std::min<size_t>(120, msg.find('"', pp + 8) - pp - 8));
    g_st.recvN++; g_st.recvB += msg.size();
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
    g_st.sendN++; g_st.sendB += f.size();
    if (frameKind(f).compare(0, 6, "mfile.") == 0) logLine("SEND", frameKind(f) + " bytes=" + std::to_string(f.size()));
    else logLine("SEND", f);
}
// An inbound frame for SQF. A refusal (kind error, *.refused) is logged at info with its code: the
// code is not a secret, and it is what a report needs.
static void logRecv(const std::string &f) {
    g_st.recvN++; g_st.recvB += f.size();
    std::string k = frameKind(f);
    if (k == "error" || (k.size() > 8 && k.compare(k.size() - 8, 8, ".refused") == 0)) {
        g_st.refusals++;
        std::string code;
        size_t a = f.find("\"code\":\"");
        if (a != std::string::npos) { a += 8; size_t b = f.find('"', a); if (b != std::string::npos && b - a < 64) code = f.substr(a, b - a); }
        logLine("WARN", "server refused kind=" + k + " code=" + code);
    }
    logLine("RECV", f);
}
// Every frame from the server goes through here: checked (inboundOk), then the extension's own kinds
// (session export, mfile), then the inbox SQF polls.
static void onInbound(const std::string &m, unsigned gen) {
    const char *why = "";
    if (!inboundOk(m, why)) {
        g_st.dropBad++;
        logLine("DROP", std::string("inbound frame refused (") + why + ") bytes=" + std::to_string(m.size()));
        return;
    }
    if (!genLive(gen)) return;
    if (!sxIntercept(m) && !mfIntercept(m, gen)) { pushInbox(m, &gen); logRecv(m); }
}

static void workerMain(unsigned gen) {
    // connect() must not wait for the previous worker: that wait blocked the game thread
    // for up to 2 s and Arma answered callExtension error 301. So the new worker waits
    // HERE, on its own thread, until the old one sees g_gen change and leaves, so that the same server
    // sees the old socket close before the new one joins. Three seconds, no more: the old one can sit in a
    // send its server reads one byte at a time, and that server must not decide where the player
    // goes next. It is harmless by then: every queue and flag below is closed to it (genLive).
    std::unique_lock<std::timed_mutex> workerLock(g_workerMu, std::chrono::seconds(3));
    if (!workerLock.owns_lock()) logLine("INFO", "the previous worker is still busy with its server, not waiting for it");
    if (g_gen.load() != gen) { logLine("INFO", "worker superseded before it started"); return; }
    g_workerAlive.store(true);
    auto live = [gen]() { return genLive(gen); };
    // The state SQF reads belongs to the current worker only.
    auto setUp = [gen](bool up, const std::string &err) {
        std::lock_guard<std::mutex> lk(g_mu);
        if (g_gen.load() == gen) { g_wsUp.store(up); g_lastErr = err; }
    };
    // Every failed attempt waits before the next one, on this thread only: 0.5 s doubling, +/- 20 %
    // jitter so a room full of clients does not knock on a restarted server in step. A refused
    // handshake with no wait at all logged 3,290 "handshake failed" lines in one real report.
    // That case caps at 30 s: something answers on the port and says no, and
    // asking faster will not change its mind. A port with nothing on it yet, or a dropped
    // connection, caps at 3 s as before: that is a local server still starting or restarting,
    // and the player is looking at "connecting". The wait is cut in 50 ms slices so
    // disconnect() or a newer connect() (g_gen) ends it at once. A socket that lived resets it.
    int fails = 0;
    auto retryWait = [&live, &fails](const char *why, int capMs) {
        int base = 500 << (std::min)(fails, 6);           // 0.5, 1, 2, 4, 8, 16, 32 s
        if (base > capMs) base = capMs;
        int ms = base * (80 + (int)(xrnd() % 41)) / 100;  // 80 % .. 120 %
        fails++;
        logLine("INFO", std::string("retry in ") + std::to_string(ms) + " ms (" + why + ", attempt " + std::to_string(fails) + ")");
        auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
        while (live() && std::chrono::steady_clock::now() < until) std::this_thread::sleep_for(std::chrono::milliseconds(50));
    };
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
                setUp(false, terr);
                g_st.connFails++; logLine("INFO", "wss connect failed: " + terr);
                retryWait("wss connect failed", 3000);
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
                setUp(false, "tcp connect failed to " + cfg.host + ":" + cfg.port);
                g_st.connFails++; logLine("INFO", "tcp connect failed, retry");
                retryWait("tcp connect failed", 3000);
                continue;
            }
            // Handshake. The reply is read one byte at a time up to the blank line, so no byte of
            // a first frame that follows right behind it is swallowed with the headers.
            uint8_t keyBytes[16];
            for (int i = 0; i < 16; i++) keyBytes[i] = (uint8_t)xrnd();
            std::string key = base64(keyBytes, 16);
            std::string req = "GET " + cfg.path + " HTTP/1.1\r\nHost: " + cfg.host + ":" + cfg.port +
                "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + key +
                "\r\nSec-WebSocket-Version: 13\r\n\r\n";
            if (!sendAll(s, req.data(), (int)req.size())) { closesocket(s); g_st.connFails++; retryWait("handshake not sent", 3000); continue; }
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
            if (!hsOk) { setUp(false, "websocket handshake refused"); logLine("INFO", "handshake failed: " + resp.substr(0, 120)); closesocket(s); g_st.connFails++; retryWait("handshake refused", 30000); continue; }
        }
        g_st.connects++;
        logLine("INFO", "websocket connected");
        const auto upAt = std::chrono::steady_clock::now();
        setUp(true, "");
        // Join / re-join. NEVER with an empty sessionId: a listening client has
        // no session, and the server answered that join with unknown-session on
        // every start. What is sent instead:
        //   * RECONNECT (this is not the first socket since connect()): the last
        //     session.join / session.list SQF sent, verbatim, so identity, caps
        //     and code are the same as the first time.
        //   * FIRST connection with a sessionId and nothing from SQF yet: a
        //     minimal join (out-of-engine harnesses that only call connect).
        //     SQF normally sends its own join right after connect(), which then
        //     goes out through the outbox. Not with "hold": SQF is asking the server about its seat
        //     first, and a join from here would be a new member in that seat's place.
        //   * FIRST connection, listen mode: nothing; SQF sends session.list.
        {
            std::string replay;
            bool mine = false;
            { std::lock_guard<std::mutex> lk(g_mu); mine = live(); if (mine) replay = withResumeToken(g_joinFrame, g_resumeToken); }
            std::string join;
            if (!mine) {}   // left during the handshake: g_joinFrame may be the next server's by now
            else if (!firstConn && !replay.empty()) join = replay;
            else if (firstConn && replay.empty() && !cfg.sessionId.empty() && !cfg.hold)
                join = "{\"v\":1,\"kind\":\"session.join\",\"sessionId\":\"" + jsonEscape(cfg.sessionId) +
                    "\",\"clientId\":\"" + jsonEscape(cfg.clientId) + "\",\"name\":\"" + jsonEscape(cfg.name) +
                    "\",\"caps\":[\"frag\",\"mfile\"],\"since\":0}";
            firstConn = false;
            if (!join.empty()) {
                if (tc) tlsSend(tc, join); else wsSendText(s, join);
                logSend(join);
            } else {
                logLine("INFO", "no join sent (listen mode, or the SQF join is already queued)");
            }
        }
        auto lastPing = std::chrono::steady_clock::now();
        bool drop = false;
        while (live() && !drop) {
            for (;;) {
                std::string frame;
                bool stale = false;
                { std::lock_guard<std::mutex> lk(g_mu);
                  if (!live() || g_outbox.empty()) break;   // superseded: the rest is for another server
                  frame = g_outbox.front(); g_outbox.pop_front();
                  auto t = g_outboxT.empty() ? std::chrono::steady_clock::now() : g_outboxT.front();
                  if (!g_outboxT.empty()) g_outboxT.pop_front();
                  stale = isStaleUiOpen(frame, t);
                  uint64_t waited = (uint64_t)std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - t).count();
                  g_st.latN++; g_st.latUs += waited; stMax(g_st.latMaxUs, waited); }
                if (stale) { g_st.dropStale++; logLine("DROP", "stale frame kind=" + frameKind(frame) + " (waited too long for a socket: ui 5 s, session.create/join 10 s) dropped"); continue; }
                if (!(tc ? tlsSend(tc, frame) : wsSendText(s, frame))) {
                    // The frame was popped: put it back at the front so the next socket sends it
                    // (the stale check still discards it if it waits too long). Unless that socket
                    // is another server's.
                    { std::lock_guard<std::mutex> lk(g_mu);
                      if (!sameServer(g_cfg, cfg)) logLine("DROP", "send failed, frame kind=" + frameKind(frame) + " dropped: the server changed");
                      else if (g_outbox.size() < 1000) { g_outbox.push_front(frame); g_outboxT.push_front(std::chrono::steady_clock::now()); }
                      else logLine("DROP", "send failed and outbox full, frame kind=" + frameKind(frame) + " dropped"); }
                    logLine("INFO", "send failed, frame kind=" + frameKind(frame));
                    drop = true; break;
                }
                logSend(frame);
            }
            if (drop || !live()) break;
            // ws:// pings by hand every 25 s; for wss:// WinHTTP does it (keepalive set in tlsOpen).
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
                onInbound(tmsg, gen);
                continue;
            }
            // At most 200 ms here (and in tlsRecv above): that is how long a frame SQF just sent
            // can wait for the next flush while the server is quiet.
            fd_set rf; FD_ZERO(&rf); FD_SET(s, &rf);
            timeval tv{0, 200000};
            int r = select(0, &rf, nullptr, nullptr, &tv);
            if (r < 0) break;
            if (r == 0) continue;
            std::string msg;
            if (!wsRecvText(s, msg, live)) break;
            if (msg.empty()) continue;   // a control frame: back to the outbox flush
            onInbound(msg, gen);
        }
        if (tc) tlsClose(tc); else closesocket(s);
        setUp(false, "connection to the server lost");
        g_st.disconnects++;
        logLine("INFO", "disconnected, retry");
        // The count resets only for a socket that lived: a server that accepts the handshake and
        // closes at once would otherwise be retried every 0.5 s for ever.
        if (std::chrono::steady_clock::now() - upAt > std::chrono::seconds(10)) fails = 0;
        retryWait("connection lost", 3000);
    }
    if (g_gen.load() == gen) { g_workerAlive.store(false); setUp(false, "connection to the server lost"); }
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
    if (n >= (size_t)outputSize) {
        n = (size_t)outputSize - 1;
        // Cut on a character boundary: never leave the first bytes of a multi-byte UTF-8 sequence at the end
        // (the engine then reads an invalid string). Back up over continuation bytes (10xxxxxx) to the lead
        // byte, and drop the lead too when its sequence does not fit whole.
        size_t k = n;
        while (k > 0 && (((unsigned char)s[k]) & 0xC0) == 0x80) k--;
        if (k < n) n = k;
    }
    memcpy(output, s.data(), n);
    output[n] = '\0';
}


// openConsole: opens the web console in the player's browser. The URL is built ONLY from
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
// Detached start: out of the game's process tree and job.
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
    bool tls = false;
    { std::lock_guard<std::mutex> lk(g_mu); host = g_cfg.host; port = g_cfg.port; tls = g_cfg.tls; }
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
    // The server's scheme: a wss server (a tunnel, a TLS proxy) serves its console over https, and an
    // http:// link to it would go out in clear or not answer at all.
    else { url = std::string(tls ? "https://" : "http://") + host + ":" + port + "/admin/#" + view; how = "server"; }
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

// console.passOpen: the web console on a host pass (console.pass, docs/dev/protocol.md "console-pass").
// SQF hands over the token the server just gave it, nothing else; the address is built here from the
// connection this DLL holds (scheme from its TLS flag, host and port as given to connect), like
// openConsole, so a mission script cannot make the game open another host. The token must have the
// server's exact shape (eemp_ + 64 lowercase hex) and is never written to the log, captured or not.
// Never the launcher: a pass is for the server's own /admin/. At most one open per 2 s.
//   EEM_OPEN_CAPTURE=<file> appends the URL to that file instead of opening it (ext_selftest.py).
static bool validPassToken(const std::string &t) {
    if (t.size() != 69 || t.compare(0, 5, "eemp_") != 0) return false;
    for (size_t i = 5; i < t.size(); i++)
        if (!((t[i] >= '0' && t[i] <= '9') || (t[i] >= 'a' && t[i] <= 'f'))) return false;
    return true;
}
static std::string openPass(const std::string &tokIn) {
    static std::mutex mu;
    static std::chrono::steady_clock::time_point last;
    static bool haveLast = false;
    std::string tok = trimQ(tokIn);
    if (!validPassToken(tok)) { logLine("INFO", "console.passOpen refused: not a pass token"); return "error:bad-token"; }
    std::string host, port;
    bool tls = false;
    { std::lock_guard<std::mutex> lk(g_mu); host = g_cfg.host; port = g_cfg.port; tls = g_cfg.tls; }
    if (host.empty()) return "error:not-connected";
    if (!validHost(host) || !validPort(port)) return "error:bad-server";
    {
        std::lock_guard<std::mutex> lk(mu);
        auto now = std::chrono::steady_clock::now();
        if (haveLast && now - last < std::chrono::seconds(2)) return "error:rate-limited";
        last = now; haveLast = true;
    }
    const std::string base = std::string(tls ? "https://" : "http://") + host + ":" + port + "/admin/";
    const std::string url = base + "#pass=" + tok;
    if (!isHttpUrl(url)) return "error:bad-scheme";
    char cap[MAX_PATH] = {0};
    if (GetEnvironmentVariableA("EEM_OPEN_CAPTURE", cap, sizeof(cap)) > 0) {
        FILE *f = nullptr;
        if (fopen_s(&f, cap, "ab") == 0 && f) { fprintf(f, "%s\n", url.c_str()); fclose(f); }
        logLine("INFO", "console.passOpen (captured) " + base + "#pass=<omitted>");
        return "server";
    }
    logLine("INFO", "console.passOpen " + base + "#pass=<omitted>");
    {
        int n = MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, nullptr, 0);
        if (n <= 0) return "error:bad-url";
        std::wstring w((size_t)n, L'\0');
        MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, &w[0], n);
        w.resize(wcslen(w.c_str()));
        startDetachedAsync(w, L"", true, "console.passOpen");
    }
    return "server";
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

// intent: the launch order is a small JSON object {serverUrl, sessionId|code, name, world, ...}
// written before the game starts. Lookup order (first file that exists wins):
//   1. EEM_INTENT_DIR\eem_launch.json            (test override)
//   2. %LOCALAPPDATA%\EEM\intents\<profile>.json (one file per Arma profile -name, so two
//      instances on one PC never race for one file; profile = the optional call argument)
//   3. %LOCALAPPDATA%\EEM\intents\default.json   (launch without -name)
// (Until 0.6.0 a legacy eem_launch.json next to this DLL and in %LOCALAPPDATA%\Arma 3 was read too. Nothing that
// ships writes those any more, and a file next to the DLL is whoever can write the mod folder: dropped.)
// Every file opened is size-capped, freshness-checked, validated and DELETED in the
// same call, so it is acted on exactly once and a crashed run cannot replay a stale
// join days later. SQF parses and validates the fields again. Both sides of this file are a
// contract (AGENTS.md 4.25): change a field here and the app's writer in the same change.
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
// The bundled local server (LAN host mode).
// server.start [port] / server.stop / server.status / server.token / server.addrs
// Runs <this DLL's folder>\bin\eem-server.exe (else bin\EEM.exe --eem-server, else the newest
// EEM.exe on the PC with the same flag; see srvStart) as a child process, bound to the LAN (--lan), data under %LOCALAPPDATA%\EEM\local-server.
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
static bool g_srvStopping = false;   // under g_srvMu: a stop is running on the hosting thread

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
/** A TCP connection to 127.0.0.1:port within ms, back in blocking mode; INVALID_SOCKET otherwise.
 *  These probes run on the game thread (server.*, tunnel.*, hosting.*). A blocking connect() to a
 *  closed loopback port is not refused at once on Windows: the stack retries the SYN after the
 *  RST and the call can sit there for about 2 s, a frozen Eden for every status poll while no
 *  server runs. SO_SNDTIMEO does not bound connect(), so the connect is non-blocking and waited
 *  for with select, as launcherAnswers already did.
 *  That still cost the whole wait on a closed port: 250 ms measured for every server.start (the
 *  free-port check) and for every 1 Hz status poll while our server was up but not yet listening.
 *  SIO_TCP_INITIAL_RTO with no SYN retransmission makes the RST count at once: a closed loopback
 *  port now fails in well under a millisecond, and the select timeout only bounds a stuck peer. */
static SOCKET loopConnect(int port, long ms) {
    ensureWSA();
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) return INVALID_SOCKET;
    {
        TCP_INITIAL_RTO_PARAMETERS rto{};
        rto.Rtt = TCP_INITIAL_RTO_UNSPECIFIED_RTT;
        rto.MaxSynRetransmissions = TCP_INITIAL_RTO_NO_SYN_RETRANSMISSIONS;
        DWORD got = 0;
        WSAIoctl(s, SIO_TCP_INITIAL_RTO, &rto, sizeof(rto), nullptr, 0, &got, nullptr, nullptr);   // best effort: older stacks keep the select bound
    }
    u_long nb = 1; ioctlsocket(s, FIONBIO, &nb);
    sockaddr_in a{}; a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bool ok = connect(s, (sockaddr *)&a, sizeof(a)) == 0;
    if (!ok && WSAGetLastError() == WSAEWOULDBLOCK) {
        fd_set wf, ef; FD_ZERO(&wf); FD_ZERO(&ef); FD_SET(s, &wf); FD_SET(s, &ef);
        timeval tv{0, ms * 1000};
        ok = select(0, nullptr, &wf, &ef, &tv) > 0 && FD_ISSET(s, &wf) && !FD_ISSET(s, &ef);
    }
    if (!ok) { closesocket(s); return INVALID_SOCKET; }
    nb = 0; ioctlsocket(s, FIONBIO, &nb);
    return s;
}
/** GET /v1/health on loopback: 250 ms to connect, 400 ms to answer. True only on an HTTP 200. */
static bool srvHealthy(int port) {
    SOCKET s = loopConnect(port, 250);
    if (s == INVALID_SOCKET) return false;
    DWORD to = 400;
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&to, sizeof(to));
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&to, sizeof(to));
    bool ok = false;
    {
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
    SOCKET s = loopConnect(port, 250);
    if (s == INVALID_SOCKET) return false;
    closesocket(s);
    return true;
}
static bool srvAlive() { return g_srvProc && WaitForSingleObject(g_srvProc, 0) == WAIT_TIMEOUT; }
static void srvClose() { if (g_srvProc) { CloseHandle(g_srvProc); g_srvProc = nullptr; } g_srvPid = 0; }

// hosting.json: one server and at most one tunnel per PC.
// Shared with the app (app-native/src/core/hosting.rs; same format
// and rules; EEM_EXTENSION_SPEC.md "Hosting").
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
/** hosting.json as it is on disk. hostRead() below adds the changes this game queued and has not written yet. */
static HostState hostReadFile() {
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
    const size_t at = txt.find_first_not_of(" \t\r\n");   // npos: a file of blanks only
    if (at == std::string::npos || txt[at] != '{' || !jfVal(txt, i, "", o, 0)) return h;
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
// hosting.lock, created exclusively and deleted on close. 50 tries 20 ms apart, so 1 s at most; a
// lock older than 5 s (50000000 in 100 ns units) belongs to a writer that crashed and is taken over.
// After 1 s it writes anyway: a stuck lock file must not freeze hosting for good.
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
/** Read, change, write under the lock: the app's fields (mode, shared, session) are never lost.
 *  Only the hosting thread calls this: HostLock can wait 1.5 s when the app holds the lock. */
static void hostUpdateNow(const std::function<void(HostState &)> &fn) {
    HostLock L;
    HostState h = hostReadFile();
    fn(h);
    hostWrite(h);
}

// The hosting thread: the one writer of hosting.json, and the place where a server stop waits.
// Measured on the game thread before it existed: 1.56 s for hosting.mode, server.start or tunnel.stop
// whenever the app held hosting.lock, and 0.35 s for a server.stop while joined to that server.
// Jobs run in order. A job is either a change of hosting.json (mut) or a longer piece of work (work,
// such as the server stop, which writes the file itself through hostUpdateNow). The front job stays in
// the queue until it is done, so hostRead() can lay every unwritten change over the file: the game reads
// what it asked for at once, the app sees it once the lock lets the write through.
// g_hjMu guards g_hjQ and g_hjRunning, nothing else, and is never held while a job runs.
// The thread pins the DLL (a module reference) and leaves through FreeLibraryAndExitThread after 5 s
// with nothing to do, so it can never run code from an unloaded DLL; the next job starts a new one.
struct HjJob { std::function<void(HostState &)> mut; std::function<void()> work; };
static std::mutex g_hjMu;
static std::condition_variable g_hjCv;
static std::deque<HjJob> g_hjQ;
static bool g_hjRunning = false;

struct PinnedArg { void (*fn)(); HMODULE mod; };
static DWORD WINAPI pinnedMain(LPVOID p) {
    PinnedArg a = *(PinnedArg *)p;
    delete (PinnedArg *)p;
    try { a.fn(); } catch (...) { logLine("ERROR", "a background thread stopped on an exception"); }
    FreeLibraryAndExitThread(a.mod, 0);
    return 0;
}
/** A thread that holds a reference on this DLL while it runs: unloading cannot pull the code from under it. */
static bool startPinnedThread(void (*fn)()) {
    HMODULE m = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, (LPCWSTR)&pinnedMain, &m)) return false;
    PinnedArg *a = new PinnedArg{ fn, m };
    HANDLE t = CreateThread(nullptr, 0, pinnedMain, a, 0, nullptr);
    if (!t) { delete a; FreeLibrary(m); return false; }
    CloseHandle(t);
    return true;
}
static void hjMain() {
    for (;;) {
        HjJob j;
        {
            std::unique_lock<std::mutex> lk(g_hjMu);
            if (!g_hjCv.wait_for(lk, std::chrono::seconds(5), [] { return !g_hjQ.empty(); })) { g_hjRunning = false; return; }
            j = g_hjQ.front();
        }
        try {
            if (j.mut) hostUpdateNow(j.mut);
            else if (j.work) j.work();
        } catch (...) { logLine("ERROR", "hosting: a job failed on an exception"); }
        { std::lock_guard<std::mutex> lk(g_hjMu); g_hjQ.pop_front(); }
    }
}
static void hjPush(HjJob j) {
    std::lock_guard<std::mutex> lk(g_hjMu);
    g_hjQ.push_back(std::move(j));
    if (!g_hjRunning) {
        g_hjRunning = startPinnedThread(hjMain);
        if (!g_hjRunning) logLine("ERROR", "hosting: cannot start the hosting thread, hosting.json not written");
    }
    g_hjCv.notify_all();
}
/** hosting.json as this game sees it: the file, then every change queued and not yet written, in order. */
static HostState hostRead() {
    HostState h = hostReadFile();
    std::lock_guard<std::mutex> lk(g_hjMu);
    for (auto &j : g_hjQ) if (j.mut) j.mut(h);
    return h;
}
/** Queue a change of hosting.json for the hosting thread; returns the state with it applied.
 *  The change must capture by value: it runs later, on another thread. */
static HostState hostUpdate(std::function<void(HostState &)> fn) {
    HjJob j; j.mut = std::move(fn);
    hjPush(std::move(j));
    return hostRead();
}
static bool hostMine(const HostState &h) { return h.owner == "game" && h.pid == GetCurrentProcessId(); }
static void hostClearRun(HostState &x) {
    x.owner.clear(); x.pid = 0;
    x.sState = "stopped"; x.port = 0; x.lan.clear(); x.tokenFile.clear();
    x.tState = "stopped"; x.tUrl.clear(); x.tErr.clear();
}
// Access denied means the process exists but we may not open it (an elevated app, say): alive.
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

// The cloudflared quick tunnel (tunnel.start / tunnel.stop / tunnel.status).
// The pin is COMPILED IN (cloudflared_pin.h, generated by tools/gen_cf_pin.cjs from the one pin file,
// installer/bi/setup/cloudflared.json): a pin read from a folder next to an exe is only as trusted as that folder.
// The program is %LOCALAPPDATA%\EEM\tools\cloudflared.exe or <trusted app>\tools\cloudflared.exe (appScan), and it
// runs only when its SHA-256 matches the pin. No download here: the app installs it. Fixed argv; the port is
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
// The cloudflared hash cache, shared with the EEM app (app-native/src/core/tunnel.rs; same file,
// same rules).
// %LOCALAPPDATA%\EEM\cloudflared.sha256.json = {"v":1,"entries":[{"path","size","mtimeMs"(int),"sha256"}]}, at most 8.
// The file's SHA-256 is stored, never a verdict: it is compared with the pin each time. A path whose size or
// mtime changed is hashed again, off the game thread. Written as a tmp file, then renamed.
struct TunHash { std::string path; unsigned long long size = 0; long long mtime = 0; std::string sha; };
static std::string tunCacheFile() { std::string h = eemHome(); return h.empty() ? "" : h + "\\cloudflared.sha256.json"; }
static std::string lowerAscii(std::string s) { for (auto &c : s) c = (char)tolower((unsigned char)c); return s; }
static bool tunStat(const std::string &p, unsigned long long &size, long long &mtimeMs) {
    WIN32_FILE_ATTRIBUTE_DATA d{};
    if (!GetFileAttributesExA(p.c_str(), GetFileExInfoStandard, &d)) return false;
    size = ((unsigned long long)d.nFileSizeHigh << 32) | d.nFileSizeLow;
    unsigned long long ft = ((unsigned long long)d.ftLastWriteTime.dwHighDateTime << 32) | d.ftLastWriteTime.dwLowDateTime;
    mtimeMs = (long long)((ft - 116444736000000000ULL) / 10000ULL);
    return true;
}
static std::vector<TunHash> tunCacheRead() {
    std::vector<TunHash> out;
    std::string f = tunCacheFile();
    if (f.empty()) return out;
    std::string t = readSmall(f, 65536);
    if (t.size() >= 3 && (unsigned char)t[0] == 0xEF && (unsigned char)t[1] == 0xBB && (unsigned char)t[2] == 0xBF) t.erase(0, 3);
    if (t.find("\"v\"") == std::string::npos) return out;
    { JsonFlat top; size_t i0 = 0; if (!jfVal(t, i0, "", top, 0)) return out; auto v = top.raw.find("v"); if (v == top.raw.end() || v->second != "1") return out; }
    size_t k = t.find("\"entries\"");
    if (k == std::string::npos) return out;
    k = t.find('[', k);
    if (k == std::string::npos) return out;
    size_t i = k + 1;
    while (i < t.size() && out.size() < 8) {
        jfWs(t, i);
        if (i >= t.size() || t[i] != '{') break;
        JsonFlat o;
        if (!jfVal(t, i, "", o, 1)) break;
        TunHash h;
        auto ps = o.str.find("path"), sh = o.str.find("sha256");
        auto sz = o.raw.find("size"), mt = o.raw.find("mtimeMs");
        if (ps != o.str.end() && sh != o.str.end() && sz != o.raw.end() && mt != o.raw.end() && ps->second.size() <= 400
            && sh->second.size() == 64 && charsIn(sh->second, 64, false, "0123456789abcdef")
            && charsIn(sz->second, 20, false, "0123456789") && charsIn(mt->second, 20, false, "0123456789-") && !sz->second.empty() && !mt->second.empty()) {
            h.path = ps->second; h.sha = sh->second;
            h.size = strtoull(sz->second.c_str(), nullptr, 10); h.mtime = strtoll(mt->second.c_str(), nullptr, 10);
            out.push_back(h);
        }
        jfWs(t, i);
        if (i < t.size() && t[i] == ',') { i++; continue; }
        break;
    }
    return out;
}
static void tunCacheWrite(const std::vector<TunHash> &all) {
    std::string f = tunCacheFile();
    if (f.empty()) return;
    size_t from = all.size() > 8 ? all.size() - 8 : 0;
    std::string j = "{\n  \"v\": 1,\n  \"entries\": [";
    for (size_t n = from; n < all.size(); n++) {
        const TunHash &h = all[n];
        j += std::string(n == from ? "\n" : ",\n") + "    { \"path\": \"" + jsonEscape(h.path) + "\", \"size\": " + std::to_string(h.size) +
             ", \"mtimeMs\": " + std::to_string(h.mtime) + ", \"sha256\": \"" + h.sha + "\" }";
    }
    j += "\n  ]\n}\n";
    std::string tmp = f + "." + std::to_string(GetCurrentProcessId()) + ".tmp";
    FILE *fp = nullptr;
    if (fopen_s(&fp, tmp.c_str(), "wb") != 0 || !fp) return;
    bool ok = fwrite(j.data(), 1, j.size(), fp) == j.size();
    fclose(fp);
    if (!ok || !MoveFileExA(tmp.c_str(), f.c_str(), MOVEFILE_REPLACE_EXISTING)) DeleteFileA(tmp.c_str());
}
/** "" and exe set when a verified cloudflared exists; else error:no-pin | error:not-installed | error:hash-mismatch,
 *  or "need-hash" when a candidate is not in the hash cache and allowHash is false (the caller hashes off-thread). */
static std::string tunLocate(std::string &exe, bool allowHash) {
    std::vector<std::string> pins, exes;
    std::string pin;
    std::string test = envVar("EEM_TUNNEL_TEST_DIR");
    if (!test.empty()) { pins.push_back(test + "\\cloudflared.json"); exes.push_back(test + "\\cloudflared.exe"); }
    else {
        pin = kCloudflaredPinSha256;
        std::string app = bestAppExe();
        size_t k = app.find_last_of("\\/");
        std::string ad = k == std::string::npos ? "" : app.substr(0, k);
        std::string h = eemHome();
        if (!h.empty()) exes.push_back(h + "\\tools\\cloudflared.exe");
        if (!ad.empty()) exes.push_back(ad + "\\tools\\cloudflared.exe");
    }
    for (auto &p : pins) {
        std::string t = readSmall(p, 16384);
        JsonFlat o; size_t i = 0;
        if (t.empty() || !jfVal(t, i, "", o, 0)) continue;
        auto it = o.str.find("sha256");
        if (it != o.str.end() && it->second.size() == 64 && charsIn(it->second, 64, false, "0123456789abcdef")) { pin = it->second; break; }
    }
    if (pin.empty()) return "error:no-pin";
    std::vector<TunHash> cache = tunCacheRead();
    bool any = false;
    for (auto &e : exes) {
        unsigned long long size = 0; long long mt = 0;
        if (!fileExists(e) || !tunStat(e, size, mt)) continue;
        any = true;
        std::string key = lowerAscii(e), sha;
        for (auto &c : cache) if (lowerAscii(c.path) == key && c.size == size && c.mtime == mt) { sha = c.sha; break; }
        if (sha.empty()) {
            if (!allowHash) return "need-hash";
            std::string data = readSmall(e, 256u * 1024u * 1024u);
            if (data.empty()) continue;
            sha = sha256hex(data);
            std::vector<TunHash> keep;
            for (auto &c : cache) if (lowerAscii(c.path) != key) keep.push_back(c);
            TunHash h; h.path = e; h.size = size; h.mtime = mt; h.sha = sha;
            keep.push_back(h);
            tunCacheWrite(keep);
            cache = keep;
            logLine("INFO", "tunnel: hashed " + e + " (cache updated)");
        }
        if (sha == pin) { exe = e; return ""; }
        logLine("INFO", "tunnel: " + e + " does not match the pinned SHA-256, not run");
    }
    return any ? "error:hash-mismatch" : "error:not-installed";
}
static void tunHostSet(const std::string &state, const std::string &url, const std::string &err) {
    hostUpdate([=](HostState &x) { if (hostMine(x)) { x.tState = state; x.tUrl = tunUrlOk(url) ? url : ""; x.tErr = err; } });
}
// The server is told the tunnel's address, so that it can prove a member's seat there (seat.prove). Off
// the caller's thread, one at a time, and each reads the state of that moment: whatever order they run
// in, the last one leaves what is true. A server of 0.7.0 answers 404, and nothing changes.
static int g_tunPort = 0;   // under g_tunMu: the server the tunnel leads to
static void tunTell() {
    startPinnedThread([]() {
        static std::mutex one;
        std::lock_guard<std::mutex> lo(one);
        std::string url; int port = 0;
        { std::lock_guard<std::mutex> lk(g_tunMu); port = g_tunPort; if (g_tunState == "up") url = g_tunUrl; }
        const std::string tok = srvToken();
        if (port <= 0 || tok.empty()) return;
        const std::string body = "{\"slot\":\"tunnel\",\"url\":\"" + jsonEscape(url) + "\"}";
        HINTERNET ses = WinHttpOpen(L"EEM/1", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
        if (ses) WinHttpSetTimeouts(ses, 2000, 2000, 5000, 5000);
        HINTERNET con = ses ? WinHttpConnect(ses, L"127.0.0.1", (INTERNET_PORT)port, 0) : nullptr;
        HINTERNET rq = con ? WinHttpOpenRequest(con, L"POST", L"/admin/api/address", nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0) : nullptr;
        DWORD status = 0, sl = sizeof(status);
        if (rq) {
            const std::string hs = "content-type: application/json\r\nx-eem-admin: " + tok + "\r\n";
            const std::wstring wh(hs.begin(), hs.end());
            if (WinHttpSendRequest(rq, wh.c_str(), (DWORD)-1L, (LPVOID)body.data(), (DWORD)body.size(), (DWORD)body.size(), 0) && WinHttpReceiveResponse(rq, nullptr))
                WinHttpQueryHeaders(rq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &sl, WINHTTP_NO_HEADER_INDEX);
        }
        if (rq) WinHttpCloseHandle(rq);
        if (con) WinHttpCloseHandle(con);
        if (ses) WinHttpCloseHandle(ses);
        logLine("INFO", std::string("tunnel: address ") + (url.empty() ? "taken back" : "told to the server") + ", HTTP " + std::to_string(status));
    });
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
        if (!url.empty()) { logLine("INFO", "tunnel: up"); tunHostSet("up", url, ""); tunTell(); }
        // keep reading: the child must never block on a full pipe
    }
    CloseHandle(rd);
    bool failed = false;
    {
        std::lock_guard<std::mutex> lk(g_tunMu);
        if (gen == g_tunGen && (g_tunState == "starting" || g_tunState == "up")) { g_tunState = "failed"; g_tunErr = "exited"; g_tunUrl.clear(); failed = true; }
    }
    if (failed) { logLine("INFO", "tunnel: cloudflared exited"); tunHostSet("failed", "", "exited"); tunTell(); }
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
static std::string tunSpawn(const std::string &exe, int port);
static std::string tunStart() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    int port = 0;
    if (g_srvStopping) return "error:stopping";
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
    if (g_tunProc && WaitForSingleObject(g_tunProc, 0) == WAIT_TIMEOUT) {
        tunTell();   // the server behind it may be a new one, which knows nothing of it
        return "already|" + g_tunUrl;
    }
    if (g_tunProc) { CloseHandle(g_tunProc); g_tunProc = nullptr; }
    std::string exe;
    std::string err = tunLocate(exe, false);
    if (err == "need-hash") {
        // Not in the hash cache (first start, or the file changed): hashed on a worker thread, the game
        // thread returns at once. tunnel.status reports "starting" meanwhile and "failed" on a mismatch.
        g_tunState = "starting"; g_tunUrl.clear(); g_tunErr.clear();
        g_tunStarted = GetTickCount64();
        unsigned gen = ++g_tunGen;
        tunHostSet("starting", "", "");
        logLine("INFO", "tunnel.start: verifying cloudflared off the game thread");
        std::thread([gen, port]() {
            std::string ex;
            std::string e2 = tunLocate(ex, true);
            std::lock_guard<std::mutex> lt2(g_tunMu);
            if (gen != g_tunGen || g_tunState != "starting" || g_tunProc) return;
            if (!e2.empty()) {
                g_tunState = "failed"; g_tunErr = e2.size() > 6 ? e2.substr(6) : e2;
                logLine("INFO", "tunnel.start " + e2);
                tunHostSet("failed", "", g_tunErr);
                return;
            }
            std::string r = tunSpawn(ex, port);
            if (r.rfind("starting|", 0) != 0) {
                g_tunState = "failed"; g_tunErr = r.size() > 6 ? r.substr(6) : r;
                logLine("INFO", "tunnel.start " + r);
                tunHostSet("failed", "", g_tunErr);
            }
        }).detach();
        return "starting|" + std::to_string(port);
    }
    if (!err.empty()) { logLine("INFO", "tunnel.start " + err); tunHostSet("failed", "", err.substr(6)); return err; }
    return tunSpawn(exe, port);
}
/** CreateProcessW for the server and the tunnel. ERROR_NO_SYSTEM_RESOURCES (1450) can pass by itself, so that
 *  one code is tried again, twice. The waits are on the game thread, hence short: 500 ms at the very worst.
 *  Every other code is final and comes back at once. Returns 0, or the last error. */
static DWORD spawnRetry(std::vector<wchar_t> &cl, DWORD flags, LPVOID env, LPCWSTR cwd, LPSTARTUPINFOW si,
                        PROCESS_INFORMATION *pi, const char *who) {
    for (int left = 2;; left--) {
        if (CreateProcessW(nullptr, cl.data(), nullptr, nullptr, TRUE, flags, env, cwd, si, pi)) return 0;
        DWORD e = GetLastError();
        if (e != ERROR_NO_SYSTEM_RESOURCES || left == 0) return e;
        logLine("INFO", std::string(who) + ": Windows is short of resources (1450), trying again");
        Sleep(250);
    }
}
/** Under g_tunMu: run the verified cloudflared against this game's server port. */
static std::string tunSpawn(const std::string &exe, int port) {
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
    DWORD cerr = spawnRetry(cl, EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr,
        cwd.empty() ? nullptr : cwd.c_str(), &si.StartupInfo, &pi, "tunnel.start");
    DeleteProcThreadAttributeList(al);
    CloseHandle(wr); CloseHandle(hnul);
    if (cerr) { CloseHandle(rd); logLine("INFO", "tunnel.start CreateProcess failed " + std::to_string(cerr)); return "error:spawn-" + std::to_string(cerr); }
    if (!AssignProcessToJobObject(job, pi.hProcess)) {
        DWORD e = GetLastError();
        TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); CloseHandle(rd);
        logLine("INFO", "tunnel.start AssignProcessToJobObject failed " + std::to_string(e));
        return "error:job-" + std::to_string(e);
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    g_tunProc = pi.hProcess;
    g_tunPort = port;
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
    if (was) { logLine("INFO", "tunnel.stop"); tunHostSet("stopped", "", ""); tunTell(); return "stopped"; }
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
    hostUpdate([=](HostState &x) { x.mode = mode; if (!url.empty()) x.shared = clean; });
    return "ok";
}
static std::string hostingSession(const std::string &idIn, const std::string &codeIn, const std::string &titleIn) {
    std::string id = trimQ(idIn), code = trimQ(codeIn), title = trimQ(titleIn);
    if (!charsIn(id, 64, true, "_-") || !charsIn(code, 16, true, nullptr) || title.size() > 80) return "error:bad-arg";
    for (char &c : title) if ((unsigned char)c < 0x20) c = ' ';
    hostUpdate([=](HostState &x) { x.sid = id; x.scode = code; x.stitle = title; });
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
// "adminToken":"@local" in a frame from SQF: the admin token of the server on THIS PC that the game
// owns or adopted, put in here so it never reaches SQF (server.token refuses it). Only when the
// socket is on that very server (loopback host, its port); otherwise the placeholder becomes "" and
// the server treats the frame as anyone's. Only on ui.query and session.list (any other kind gets "").
// The dock's ui.query "sessions" uses it,
// so the server's owner sees every session (docs/dev/protocol.md "Who sees a session in the list?").
// "" (and a DROP line) when the frame must not be sent at all: the placeholder more than once, so no
// single reading of the frame says which copy is the frame's own.
static std::string withAdminToken(const std::string &f) {
    static const std::string ph = "\"adminToken\":\"@local\"";
    static const std::string none = "\"adminToken\":\"\"";
    size_t at = f.find(ph);
    if (at == std::string::npos) return f;
    if (f.find(ph, at + 1) != std::string::npos) {
        logLine("DROP", "frame refused: the @local admin-token placeholder appears more than once");
        return std::string();
    }
    if (f.size() > 16384) return f.substr(0, at) + none + f.substr(at + ph.size());
    // Only the two listing frames: on any other kind the admin token is a key to admin overrides
    // (a join past a password, a kick), which SQF must not be able to borrow this way. The kind and
    // the placeholder are both read at the TOP level of the frame: {"x":{"kind":"ui.query"},
    // "kind":"session.join","adminToken":"@local"} is a join, and a placeholder inside a nested object
    // is not the frame's own adminToken. Either way it becomes "".
    JScan j(f);
    bool whole = j.whole();
    bool top = false;
    for (const auto &k : j.topKeys) if (k.first == "adminToken" && k.second == at) top = true;
    std::string fk = whole ? j.topKind() : "?";
    if (!top || (fk != "ui.query" && fk != "session.list")) return f.substr(0, at) + none + f.substr(at + ph.size());
    std::string host, port;
    { std::lock_guard<std::mutex> lk(g_mu); host = g_cfg.host; port = g_cfg.port; }
    int sp = 0;
    {
        std::lock_guard<std::mutex> lk(g_srvMu);
        if (g_srvProc) sp = g_srvPort; else if (!g_attOwner.empty() && g_attOwner != "other") sp = g_attPort;
    }
    std::string tok;
    if ((host == "127.0.0.1" || host == "localhost") && sp > 0 && port == std::to_string(sp)) {
        tok = srvTokenNow();
        if (tok.compare(0, 6, "error:") == 0 || !charsIn(tok, 128, true, "_-")) tok.clear();
    }
    return f.substr(0, at) + "\"adminToken\":\"" + tok + "\"" + f.substr(at + ph.size());
}

static std::string srvStart(const std::string &portArg) {
    std::lock_guard<std::mutex> lk(g_srvMu);
    int port = 8090;
    std::string pa = trimQ(portArg);
    if (!pa.empty()) { if (!validPort(pa)) return "error:bad-port"; port = atoi(pa.c_str()); if (port < 1024) return "error:bad-port"; }
    if (g_srvStopping) return "error:stopping";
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
    // No app in this mod (a game-folder @EEM, a test build): the installed app (never another mod's folder).
    if (!fileExists(exe)) { exe = bestAppExe(); lead = " --eem-server"; }
    if (!fileExists(exe)) { logLine("INFO", "server.start: no eem-server.exe or EEM.exe in this mod's bin folder and no installed EEM app; get EEM from the Steam Workshop or https://github.com/FreeProject089/EdenEditorMultiplayer/releases"); return "error:no-server-binary"; }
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
            if (_wcsnicmp(kv.c_str(), L"EEM_ADMIN_TOKEN=", 16) == 0 || _wcsnicmp(kv.c_str(), L"EEM_PORT=", 9) == 0 || _wcsnicmp(kv.c_str(), L"EEM_EMBEDDED=", 13) == 0 || _wcsnicmp(kv.c_str(), L"EEM_TUNNEL=", 11) == 0) continue;
            env += kv; env.push_back(L'\0');
        }
        FreeEnvironmentStringsW(blk);
    }
    env += widen("EEM_ADMIN_TOKEN=" + tok); env.push_back(L'\0');
    env += widen("EEM_PORT=" + std::to_string(port)); env.push_back(L'\0');
    // The server runs inside this game: the host leaving ends the session for the members (session.closed).
    env += L"EEM_EMBEDDED=1"; env.push_back(L'\0');
    // The game may open a cloudflared tunnel to this server later (tunnel.start), and the server reads
    // EEM_TUNNEL once at start: set here, so the cf-* headers cloudflared adds are believed (loopback
    // sockets only, server-rs limits.rs). One value, ours: an inherited EEM_TUNNEL is dropped above.
    env += L"EEM_TUNNEL=cloudflared"; env.push_back(L'\0');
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
    DWORD cerr = spawnRetry(cl, EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW | CREATE_SUSPENDED,
        (LPVOID)env.data(), cwd.c_str(), &si.StartupInfo, &pi, "server.start");
    DeleteProcThreadAttributeList(al);
    CloseHandle(hlog); CloseHandle(hnul);
    if (cerr) { logLine("INFO", "server.start CreateProcess failed " + std::to_string(cerr)); return "error:spawn-" + std::to_string(cerr); }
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
    hostUpdate([=](HostState &x) {
        x.owner = "game"; x.pid = GetCurrentProcessId();
        x.sState = "starting"; x.port = port; x.lan = lan; x.tokenFile = tokFile;
        x.tState = "stopped"; x.tUrl.clear(); x.tErr.clear();
    });
    return "starting|" + std::to_string(port) + "|" + std::to_string(g_srvPid);
}
/** The stop itself, on the hosting thread: tunnel, then the session leave, then the process. g_srvMu and
 *  g_tunMu are taken only to read or change memory, never across a wait, so the status polls stay fast
 *  while this runs. "stopped" is reported only once the process is gone and hosting.json says so. */
static void srvStopJob(HANDLE proc, int port, DWORD pid) {
    HANDLE tp = nullptr;
    {
        std::lock_guard<std::mutex> lt(g_tunMu);
        tp = g_tunProc; g_tunProc = nullptr;
        ++g_tunGen;   // the reader of the old cloudflared stops touching the state
    }
    if (tp) {
        if (WaitForSingleObject(tp, 0) == WAIT_TIMEOUT) { TerminateProcess(tp, 0); WaitForSingleObject(tp, 2000); logLine("INFO", "server.stop: tunnel stopped with the server"); }
        CloseHandle(tp);
    }
    { std::lock_guard<std::mutex> lt(g_tunMu); if (!g_tunProc) { g_tunState = "stopped"; g_tunUrl.clear(); g_tunErr.clear(); } }
    // When this game is joined to its own server, leave first: the server then sends session.closed
    // (host-left, kept) to the members before it is killed. A game that exits (Job object) cannot do
    // this; the members fall back on their 20 s watch.
    std::string sid; bool mine = false;
    {
        std::lock_guard<std::mutex> lk2(g_mu);
        mine = g_wsUp.load() && (g_cfg.host == "127.0.0.1" || g_cfg.host == "localhost") && g_cfg.port == std::to_string(port);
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
    TerminateProcess(proc, 0);
    bool gone = WaitForSingleObject(proc, 3000) == WAIT_OBJECT_0;
    CloseHandle(proc);
    if (gone) hostUpdateNow([](HostState &x) { if (hostMine(x)) hostClearRun(x); });
    std::lock_guard<std::mutex> lk(g_srvMu);
    g_srvStopping = false;
    if (!gone) { logLine("ERROR", "server.stop: pid " + std::to_string(pid) + " still runs 3 s after TerminateProcess; server.status says so"); return; }
    if (g_srvProc && g_srvPid == pid) srvClose();
    logLine("INFO", "server.stop pid=" + std::to_string(pid) + " done");
}
// stopping|port|pid: the stop runs on the hosting thread; server.status says "stopping|port|pid|no" until
// the process is gone, then "stopped|0|0|no". The game thread does not wait for it (a join cost 0.35 s,
// 1.5 s more with a busy hosting.lock, measured).
static std::string srvStop() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    if (!g_srvProc && !g_attOwner.empty()) {
        // Attached to a server this game did not start. The app's or another game's: it is not
        // stopped and this game stays attached (it still answers, and this game still uses it);
        // the dock says plainly who owns it and where to stop it ("error:not-owner|app" ->
        // dock.hs.byApp). Detaching here would leave the game saying "no server" while the
        // app's server keeps running. An unknown owner ("other") is only detached.
        std::string o = g_attOwner;
        if (o == "other") {
            attClear();
            logLine("INFO", "server.stop: detached from a server of unknown owner (not stopped)");
            return "not-running";
        }
        logLine("INFO", "server.stop: refused, the " + o + " owns this server (still attached, not stopped)");
        return "error:not-owner|" + o;
    }
    if (!g_srvProc) return "not-running";
    std::string head = std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid);
    if (g_srvStopping) return "stopping|" + head;
    if (!srvAlive()) {
        // It died on its own: nothing to wait for, so the cleanup is done here and the answer is final.
        logLine("INFO", "server.stop: pid " + std::to_string(g_srvPid) + " had already exited");
        srvClose();
        { std::lock_guard<std::mutex> lt(g_tunMu); tunKill(); }
        hostUpdate([](HostState &x) { if (hostMine(x)) hostClearRun(x); });
        return "not-running";
    }
    HANDLE dup = nullptr;
    if (!DuplicateHandle(GetCurrentProcess(), g_srvProc, GetCurrentProcess(), &dup, 0, FALSE, DUPLICATE_SAME_ACCESS)) return "error:stop-" + std::to_string(GetLastError());
    g_srvStopping = true;
    int port = g_srvPort; DWORD pid = g_srvPid;
    HjJob j; j.work = [dup, port, pid]() { srvStopJob(dup, port, pid); };
    hjPush(std::move(j));
    logLine("INFO", "server.stop pid=" + std::to_string(pid) + ": stopping on the hosting thread");
    return "stopping|" + head;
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
    if (g_srvStopping) return "stopping|" + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid) + "|no";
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


// app.open: the EEM desktop app (EEM.exe).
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
// The search below runs for app.find, app.open, tunnel.start and the server.start fallback, on the game
// thread. GetFileVersionInfo costs 90 to 210 ms the first time it reads an exe, so both are cached, under
// g_appMu: each exe's version, keyed on its path, size and modification time, and the candidate list,
// kept while the bundled and the installed exe keep their size and time.
// TRUST: only two places are ever candidates, the bin\ of the mod folder THIS DLL was loaded from and the
// installer's folder. Until 0.6.0 every <game>\!Workshop\<item> holding addons\eem.pbo was one too and
// the highest FileVersion won: any Workshop item a player subscribed to could supply the EEM.exe that
// app.open and server.start ran (with the admin token in its environment) and the cloudflared pin.
// The first search runs on a thread started when the engine loads the DLL (RVExtensionVersion), long
// before preStart and init3DEN ask; a call that comes first waits for it, which costs no more than before.
static std::mutex g_appMu;
struct AppStamp { std::string path; long long mtime; unsigned long long size; };
static std::map<std::string, std::pair<AppStamp, uint64_t>> g_appVer;   // lower-case path -> stamp, version
static std::vector<AppCand> g_appCands;
static std::vector<AppStamp> g_appKey;
static bool g_appValid = false;
static AppStamp appStamp(const std::string &p) {
    AppStamp s{ p, -1, 0 };
    WIN32_FILE_ATTRIBUTE_DATA d{};
    if (!p.empty() && GetFileAttributesExA(p.c_str(), GetFileExInfoStandard, &d)) {
        s.mtime = (long long)(((unsigned long long)d.ftLastWriteTime.dwHighDateTime << 32) | d.ftLastWriteTime.dwLowDateTime);
        s.size = d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? 0 : (((unsigned long long)d.nFileSizeHigh << 32) | d.nFileSizeLow);
    }
    return s;
}
static bool sameStamp(const AppStamp &a, const AppStamp &b) { return a.mtime == b.mtime && a.size == b.size && lowerA(a.path) == lowerA(b.path); }
/** Under g_appMu: exeVersion, read again only when the file changed. */
static uint64_t exeVersionCached(const std::string &exe) {
    AppStamp st = appStamp(exe);
    std::string k = lowerA(exe);
    auto it = g_appVer.find(k);
    if (it != g_appVer.end() && sameStamp(it->second.first, st)) return it->second.second;
    uint64_t v = exeVersion(exe);
    if (g_appVer.size() > 64) g_appVer.clear();
    g_appVer[k] = { st, v };
    return v;
}
/** Under g_appMu: what the cached list was built from, as it is now. */
static std::vector<AppStamp> appKeyNow(const std::vector<AppCand> &) {
    std::vector<AppStamp> key;
    std::string dir = dllDir();
    key.push_back(appStamp(dir.empty() ? "" : dir + "\\bin\\EEM.exe"));
    key.push_back(appStamp(findInstalledApp()));
    return key;
}
/** Every EEM.exe this game may start, in order of preference on a tie:
 *  bundled   <this DLL's mod folder>\bin\EEM.exe (the app of the mod the game loaded; the official
 *            Workshop item holds both, so a Steam install is "bundled")
 *  installed the installer's folder (registry InstallDir) or %LOCALAPPDATA%\Programs\EEM
 *  Nothing else: never another mod's folder (see TRUST above). Fixed names only: nothing here comes from
 *  SQF or the network. Under g_appMu. */
static std::vector<AppCand> appScan() {
    std::vector<AppCand> out;
    auto add = [&](const std::string &exe, const char *from) {
        if (exe.empty() || !fileExists(exe)) return;
        for (auto &c : out) if (lowerA(c.exe) == lowerA(exe)) return;
        out.push_back({ exe, from, exeVersionCached(exe) });
    };
    std::string dir = dllDir();
    if (!dir.empty()) add(dir + "\\bin\\EEM.exe", "bundled");
    add(findInstalledApp(), "installed");
    return out;
}
static std::vector<AppCand> appCandidates() {
    std::lock_guard<std::mutex> lk(g_appMu);
    if (g_appValid) {
        std::vector<AppStamp> now = appKeyNow(g_appCands);
        bool same = now.size() == g_appKey.size();
        for (size_t i = 0; same && i < now.size(); i++) same = sameStamp(now[i], g_appKey[i]);
        if (same) return g_appCands;
    }
    g_appCands = appScan();
    g_appKey = appKeyNow(g_appCands);
    g_appValid = true;
    return g_appCands;
}
static void appWarm() { appCandidates(); }
/** The newer of the two trusted EEM.exe (FileVersion); on a tie the bundled one wins, so the mod's own app is
 *  used unless the installed one is strictly newer. Only trusted places are compared (appScan). */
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

// History export.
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
    // Stays on the game thread although ShellExecute can take a few hundred ms with a cold
    // Explorer: the dock tells the player the folder did not open from this answer, and an "ok"
    // that only means "asked" would say it opened when it did not (AGENTS.md 4.21). It is a click,
    // not a per-frame call.
    HINSTANCE r = ShellExecuteA(nullptr, "open", dir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    return ((INT_PTR)r > 32) ? "ok" : "error:shell";
}

// IMPORT SESSION (0.7.0), the other half of "Export session". The file is the same one the export
// writes and the EEM app writes and reads: the server's history archive (kind "eem.history",
// docs/dev/protocol.md "History archive"). Megabytes again, so SQF never holds it: it names a file,
// this code reads it.
// import.list()          the .json files of the exports folder, newest first, 12 at most:
//                        JSON [{"name","bytes","at"}]
// import.inspect(file)   what the file holds, before anything is done: JSON {ok, path, title, world,
//                        session, entities, ops, versions, branches, exportedAt, bytes, mods:[{mod,
//                        class}], required:[name]} or {ok:false, error}. `mods` is read from the op
//                        log (each distinct "mod" of a create, with one class of it, at most 16) so
//                        the game can test the class: 0.7.0 archives carry no requiredMods; when the
//                        session block has them they are in `required`.
// import.start(file)     POST /admin/api/import with the file as the body (the server gives the new
//                        session an imp_ id). Only to the server on THIS PC that the game owns or
//                        adopted, with its admin token (never seen by SQF), and only when the socket
//                        is on it: "ok|started" | "error:no-admin" | "error:<reason>"
// import.status()        idle | running | done|<server answer JSON> | error:<reason>
// `file` is a bare name (in the exports folder) or a full path the player pasted; .json, 32 MB at
// most, read only.
static std::mutex g_imMu;
static std::string g_imState = "idle";
static std::atomic<bool> g_imBusy{false};
static void imSet(const std::string &v) { std::lock_guard<std::mutex> lk(g_imMu); g_imState = v; }
static std::string importPath(const std::string &in) {
    std::string f = trimQ(in);
    while (!f.empty() && (f.back() == ' ' || f.back() == '"')) f.pop_back();
    while (!f.empty() && (f.front() == ' ' || f.front() == '"')) f.erase(f.begin());
    if (f.empty() || f.size() > 400) return "";
    if (lowerA(f.size() >= 5 ? f.substr(f.size() - 5) : f) != ".json") return "";
    bool bare = f.find('\\') == std::string::npos && f.find('/') == std::string::npos && f.find(':') == std::string::npos;
    if (bare) {
        if (f.find("..") != std::string::npos) return "";
        std::string d = exportsDir(false);
        return d.empty() ? "" : d + "\\" + f;
    }
    if (f.size() < 4 || f[1] != ':' || (f[2] != '\\' && f[2] != '/')) return "";
    return f;
}
static bool importRead(const std::string &path, std::string &out, std::string &err) {
    FILE *fh = fopen(path.c_str(), "rb");
    if (!fh) { err = "no-file"; return false; }
    fseek(fh, 0, SEEK_END);
    long n = ftell(fh);
    fseek(fh, 0, SEEK_SET);
    if (n <= 0) { fclose(fh); err = "not-session"; return false; }
    if ((size_t)n > kExportMax) { fclose(fh); err = "too-large"; return false; }
    out.resize((size_t)n);
    size_t got = fread(&out[0], 1, (size_t)n, fh);
    fclose(fh);
    if (got != (size_t)n) { err = "read-failed"; return false; }
    if (out.size() >= 3 && (unsigned char)out[0] == 0xEF && (unsigned char)out[1] == 0xBB && (unsigned char)out[2] == 0xBF) out.erase(0, 3);
    return true;
}
// The end of the JSON value that starts at `i` (an object or array), strings skipped; npos if cut.
static size_t imValueEnd(const std::string &f, size_t i) {
    if (i >= f.size() || (f[i] != '{' && f[i] != '[')) return std::string::npos;
    int depth = 0; bool str = false;
    for (size_t k = i; k < f.size(); k++) {
        char c = f[k];
        if (str) { if (c == '\\') k++; else if (c == '"') str = false; continue; }
        if (c == '"') str = true;
        else if (c == '{' || c == '[') depth++;
        else if (c == '}' || c == ']') { if (--depth == 0) return k + 1; }
    }
    return std::string::npos;
}
// A string or number value of `key` inside f[a, b) (first match), unescaped well enough to show.
static std::string imField(const std::string &f, size_t a, size_t b, const char *key, size_t cap) {
    std::string part = f.substr(a, b - a);
    size_t v = jsonKeyValueAt(part, key);
    if (v == std::string::npos || v >= part.size()) return "";
    std::string o;
    if (part[v] == '"') {
        for (size_t k = v + 1; k < part.size() && part[k] != '"' && o.size() < cap; k++) {
            if (part[k] == '\\' && k + 1 < part.size()) { k++; char e = part[k]; o += (e == 'n' || e == 't' || e == 'r') ? ' ' : e; }
            else o += part[k];
        }
        return o;
    }
    for (size_t k = v; k < part.size() && o.size() < 24 && (isdigit((unsigned char)part[k]) || part[k] == '-' || part[k] == '.' || part[k] == 'e' || part[k] == 'E' || part[k] == '+'); k++) o += part[k];
    return o;
}
static size_t imCount(const std::string &f, size_t a, size_t b) {
    // Top-level elements of the array f[a, b).
    if (a >= b || f[a] != '[') return 0;
    size_t n = 0; int depth = 0; bool str = false, any = false;
    for (size_t k = a; k < b; k++) {
        char c = f[k];
        if (str) { if (c == '\\') k++; else if (c == '"') str = false; continue; }
        if (c == '"') { str = true; if (depth == 1) any = true; }
        else if (c == '{' || c == '[') { depth++; if (depth == 2) any = true; }
        else if (c == '}' || c == ']') depth--;
        else if (c == ',' && depth == 1) n++;
        else if (depth == 1 && c != ' ' && c != '\n' && c != '\r' && c != '\t') any = true;
    }
    return any ? n + 1 : 0;
}
static std::string importInspect(const std::string &arg0) {
    std::string path = importPath(arg0);
    if (path.empty()) return "{\"ok\":false,\"error\":\"bad-path\"}";
    std::string f, err;
    if (!importRead(path, f, err)) return "{\"ok\":false,\"error\":\"" + err + "\"}";
    size_t kv = jsonKeyValueAt(f.substr(0, std::min<size_t>(f.size(), 4096)), "kind");
    if (f.empty() || f[0] != '{' || kv == std::string::npos || f.compare(kv, 13, "\"eem.history\"") != 0) return "{\"ok\":false,\"error\":\"not-session\"}";
    std::string head = f.substr(0, std::min<size_t>(f.size(), 4096));
    if (imField(head, 0, head.size(), "v", 4) != "1" || imField(head, 0, head.size(), "format", 4) != "1") return "{\"ok\":false,\"error\":\"version\"}";
    size_t sv = jsonKeyValueAt(f, "session");
    size_t se = imValueEnd(f, sv);
    if (sv == std::string::npos || se == std::string::npos) return "{\"ok\":false,\"error\":\"not-session\"}";
    std::string title = imField(f, sv, se, "title", 64), world = imField(f, sv, se, "world", 64), sid = imField(f, sv, se, "id", 64);
    if (world.empty()) world = imField(f, sv, se, "map", 64);
    // The panel's Public/Private choice starts on the file's (0.7.0); anything else reads as "".
    std::string vis = imField(f, sv, se, "visibility", 16);
    if (vis != "public" && vis != "private") vis.clear();
    std::string exportedAt = imField(head, 0, head.size(), "exportedAt", 32);
    // stats is the archive's last block: searched from the end, the op log cannot shadow it.
    size_t st = f.rfind("\"stats\":{");
    std::string entities = "-1", ops = "0";
    if (st != std::string::npos) {
        size_t sb = st + 8, sx = imValueEnd(f, sb);
        if (sx != std::string::npos) { entities = imField(f, sb, sx, "entities", 12); ops = imField(f, sb, sx, "ops", 12); }
    }
    if (entities.empty()) entities = "-1";
    if (ops.empty()) ops = "0";
    size_t bv = jsonKeyValueAt(f, "branches"), be = imValueEnd(f, bv);
    size_t pv = jsonKeyValueAt(f, "snapshots"), pe = imValueEnd(f, pv);
    size_t branches = (be == std::string::npos) ? 1 : imCount(f, bv, be) + 1;
    size_t versions = (pe == std::string::npos) ? 0 : imCount(f, pv, pe);
    // Mods: each distinct non-empty "mod" string, with the closest "class" before it (same payload).
    std::vector<std::pair<std::string, std::string>> mods;
    size_t ov = jsonKeyValueAt(f, "ops");
    if (ov != std::string::npos && ov > se) {
        size_t at = ov;
        while (mods.size() < 16 && (at = f.find("\"mod\":\"", at)) != std::string::npos) {
            size_t v = at + 7, e = f.find('"', v);
            if (e == std::string::npos) break;
            std::string m = f.substr(v, std::min<size_t>(e - v, 64));
            at = e;
            if (m.empty() || !charsIn(m, 64, true, "_-@. ")) continue;
            bool seen = false;
            for (auto &p : mods) if (p.first == m) seen = true;
            if (seen) continue;
            size_t from = (v > 2048) ? v - 2048 : 0;
            size_t c = f.rfind("\"class\":\"", v);
            std::string cls;
            if (c != std::string::npos && c >= from) {
                size_t cv = c + 9, ce = f.find('"', cv);
                if (ce != std::string::npos && ce < v) cls = f.substr(cv, std::min<size_t>(ce - cv, 64));
            }
            if (!charsIn(cls, 64, true, "_")) cls.clear();
            mods.push_back({m, cls});
        }
    }
    std::string req;
    size_t rv = jsonKeyValueAt(f.substr(sv, se - sv), "requiredMods");
    if (rv != std::string::npos) {
        std::string blk = f.substr(sv + rv, std::min<size_t>(se - sv - rv, 8192));
        size_t at = 0; int n = 0;
        while (n < 32 && (at = blk.find("\"name\":\"", at)) != std::string::npos) {
            size_t v = at + 8, e = blk.find('"', v);
            if (e == std::string::npos) break;
            std::string m = blk.substr(v, std::min<size_t>(e - v, 64));
            at = e;
            if (m.empty() || !charsIn(m, 64, true, "_-@. ")) continue;
            req += std::string(n ? "," : "") + "\"" + jsonEscape(m) + "\""; n++;
        }
    }
    std::string mj;
    for (size_t i = 0; i < mods.size(); i++) mj += std::string(i ? "," : "") + "{\"mod\":\"" + jsonEscape(mods[i].first) + "\",\"class\":\"" + jsonEscape(mods[i].second) + "\"}";
    return "{\"ok\":true,\"path\":\"" + jsonEscape(path) + "\",\"title\":\"" + jsonEscape(title) + "\",\"world\":\"" + jsonEscape(world) +
        "\",\"session\":\"" + jsonEscape(sid) + "\",\"entities\":" + entities + ",\"ops\":" + ops + ",\"versions\":" + std::to_string(versions) +
        ",\"branches\":" + std::to_string(branches) + ",\"exportedAt\":\"" + jsonEscape(exportedAt) + "\",\"bytes\":" + std::to_string(f.size()) +
        ",\"visibility\":\"" + vis + "\",\"mods\":[" + mj + "],\"required\":[" + req + "]}";
}
static std::string importList() {
    std::string dir = exportsDir(false);
    if (dir.empty()) return "[]";
    struct It { std::string name; unsigned long long bytes; FILETIME at; };
    std::vector<It> all;
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA((dir + "\\*.json").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
            std::string n = fd.cFileName;
            if (n.size() > 120 || n.find('"') != std::string::npos) continue;
            all.push_back({n, ((unsigned long long)fd.nFileSizeHigh << 32) | fd.nFileSizeLow, fd.ftLastWriteTime});
        } while (FindNextFileA(h, &fd) && all.size() < 500);
        FindClose(h);
    }
    std::sort(all.begin(), all.end(), [](const It &a, const It &b) { return CompareFileTime(&a.at, &b.at) > 0; });
    std::string o = "[";
    for (size_t i = 0; i < all.size() && i < 12; i++) {
        SYSTEMTIME u, l; FileTimeToSystemTime(&all[i].at, &u); SystemTimeToTzSpecificLocalTime(nullptr, &u, &l);
        char ts[32]; sprintf_s(ts, "%04d-%02d-%02d %02d:%02d", l.wYear, l.wMonth, l.wDay, l.wHour, l.wMinute);
        o += std::string(i ? "," : "") + "{\"name\":\"" + jsonEscape(all[i].name) + "\",\"bytes\":" + std::to_string(all[i].bytes) + ",\"at\":\"" + ts + "\"}";
    }
    return o + "]";
}
static void importWorker(std::string path, std::string host, std::string port, std::string tok) {
    std::string body, err;
    if (!importRead(path, body, err)) { imSet("error:" + err); g_imBusy.store(false); return; }
    HINTERNET ses = WinHttpOpen(L"EEM/1", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    HINTERNET con = ses ? WinHttpConnect(ses, widen(host).c_str(), (INTERNET_PORT)atoi(port.c_str()), 0) : nullptr;
    HINTERNET rq = con ? WinHttpOpenRequest(con, L"POST", L"/admin/api/import", nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0) : nullptr;
    std::string ans;
    DWORD status = 0, sl = sizeof(status);
    if (ses) WinHttpSetTimeouts(ses, 10000, 10000, 60000, 60000);
    if (!rq) err = "server-unreachable";
    if (err.empty()) {
        std::wstring wh = widen("content-type: application/json\r\nx-eem-admin: " + tok + "\r\n");
        if (!WinHttpSendRequest(rq, wh.c_str(), (DWORD)-1L, (LPVOID)body.data(), (DWORD)body.size(), (DWORD)body.size(), 0) || !WinHttpReceiveResponse(rq, nullptr)) err = "server-unreachable";
    }
    if (err.empty()) {
        WinHttpQueryHeaders(rq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &sl, WINHTTP_NO_HEADER_INDEX);
        while (ans.size() < 8192) {
            DWORD avail = 0, got = 0;
            if (!WinHttpQueryDataAvailable(rq, &avail) || avail == 0) break;
            std::vector<char> buf(std::min<DWORD>(avail, 8192));
            if (!WinHttpReadData(rq, buf.data(), (DWORD)buf.size(), &got) || got == 0) break;
            ans.append(buf.data(), got);
        }
        if (status == 403 || status == 401) err = "not-allowed";
    }
    if (rq) WinHttpCloseHandle(rq);
    if (con) WinHttpCloseHandle(con);
    if (ses) WinHttpCloseHandle(ses);
    for (auto &ch : ans) if (ch == '\r' || ch == '\n') ch = ' ';
    if (!err.empty()) { logLine("INFO", "import failed: " + err); imSet("error:" + err); }
    else if (ans.empty() || ans[0] != '{') { logLine("INFO", "import: no JSON answer, HTTP " + std::to_string(status)); imSet("error:http-" + std::to_string(status)); }
    else { logLine("INFO", "import answered HTTP " + std::to_string(status) + " bytes=" + std::to_string(body.size())); imSet("done|" + ans); }
    g_imBusy.store(false);
}
static std::string importStart(const std::string &arg0) {
    std::string path = importPath(arg0);
    if (path.empty()) return "error:bad-path";
    std::string host, port;
    { std::lock_guard<std::mutex> lk(g_mu); host = g_cfg.host; port = g_cfg.port; }
    int sp = 0;
    {
        std::lock_guard<std::mutex> lk(g_srvMu);
        if (g_srvProc) sp = g_srvPort; else if (!g_attOwner.empty() && g_attOwner != "other") sp = g_attPort;
    }
    if (!((host == "127.0.0.1" || host == "localhost") && sp > 0 && port == std::to_string(sp))) return "error:no-admin";
    std::string tok = srvTokenNow();
    if (tok.compare(0, 6, "error:") == 0 || !charsIn(tok, 128, true, "_-")) return "error:no-admin";
    bool expected = false;
    if (!g_imBusy.compare_exchange_strong(expected, true)) return "error:busy";
    imSet("running");
    std::thread(importWorker, path, host, port, tok).detach();
    return "ok|started";
}
static std::string importStatus() { std::lock_guard<std::mutex> lk(g_imMu); return g_imState; }
// SESSION FILE OVER THE SOCKET (0.7.0, server feature `sessionImport`). The same history archive as
// export.start / import.start, but through the game's own WebSocket instead of HTTP: it reaches a
// REMOTE server (through a tunnel too), and an import needs no admin token. The megabytes never
// pass through SQF: this code reads, cuts, hashes and sends the file, and assembles and writes an
// export. SQF only sees the small frames (session.import.inspect, session.imported) and sends the
// commit itself. Wire: docs/dev/protocol.md "History archive".
//   import.put(file)    reads the file and uploads it as session.import {action:"put", i, n, size,
//                       sha256, data} chunks of at most 128 KiB of text, cut on UTF-8 boundaries,
//                       each sent on the ack of the one before (four in flight). The answer to the
//                       last chunk (session.import.inspect) goes to SQF.
//                       -> "ok|started|<bytes>|<chunks>" | "error:<reason>"
//                       import.status then says uploading|<acked>|<n>, sent|<n> or error:<code>.
//   import.cut(file)    test hook, nothing sent: "<bytes>|<sha256>|<chunks>|<largest chunk>|<utf8 ok 0/1>"
//   export.socket(sid)  session.export {part} for the json archive, then (3.1 s later, the server's
//                       one export per 3 s) the md summary; parts assembled, bytes and sha256 checked,
//                       written as .part and renamed, in the exports folder under a name built here
//                       (never the frame's filename). export.status as for export.start.
// While a job runs, its answers are taken off the socket before SQF (sxIntercept): session.import.ack
// during an upload, session.exported (whole, or as the `frag` frames of a client that asked for
// them, reassembled here) during an export. Everything else goes on to SQF untouched.
static const size_t kSxChunk = 128u * 1024u;               // server: IMPORT_CHUNK = MFILE_CHUNK
static const size_t kSxImportMax = 24u * 1024u * 1024u;    // server: archive::MAX_BYTES
static std::mutex g_sxMu;
static std::condition_variable g_sxCv;
static std::deque<std::string> g_sxFrames;
static size_t g_sxBytes = 0;                                // bytes held in g_sxFrames
static unsigned g_sxGen = 0;                                // the connection the running job belongs to
static std::atomic<int> g_sxMode{0};                        // 0 none, 1 import upload, 2 export
struct SxFrag { size_t n = 0, got = 0, bytes = 0; std::vector<std::string> parts; std::vector<char> have; };
static std::map<std::string, SxFrag> g_sxFrag;

static void sxPush(const std::string &f) {
    { std::lock_guard<std::mutex> lk(g_sxMu);
      // The server answers one request at a time, 4 MiB at most: more than this is not an answer.
      if (g_sxFrames.size() < 256 && g_sxBytes + f.size() <= 16u * 1024u * 1024u) { g_sxFrames.push_back(f); g_sxBytes += f.size(); }
      else logLine("DROP", "session file answer past the queue cap, bytes=" + std::to_string(f.size())); }
    g_sxCv.notify_all();
}
static bool sxIntercept(const std::string &msg) {
    int mode = g_sxMode.load();
    if (mode == 0) return false;
    std::string k = frameKind(msg);
    if (mode == 1 && k == "session.import.ack") { sxPush(msg); logLine("RECV", k + " bytes=" + std::to_string(msg.size())); return true; }
    if (mode != 2) return false;
    if (k == "session.exported") { sxPush(msg); logLine("RECV", k + " bytes=" + std::to_string(msg.size())); return true; }
    if (k != "frag" || msg.size() > 16384) return false;
    Jv j;
    if (!jparse(msg, j)) return false;
    std::string id = j.str("fragId"), part = j.str("part");
    long long i = j.num("i", -1), n = j.num("n", -1);
    std::string whole;
    {
        std::lock_guard<std::mutex> lk(g_sxMu);
        auto it = g_sxFrag.find(id);
        if (it == g_sxFrag.end()) {
            // Only a message that starts as a session.exported is ours; any other goes to fn_fragFeed.
            static const std::string pre = "{\"v\":1,\"kind\":\"session.exported\"";
            if (i != 0 || n < 1 || n > 1024 || part.compare(0, pre.size(), pre) != 0 || g_sxFrag.size() >= 4) return false;
            SxFrag f; f.n = (size_t)n; f.parts.resize(f.n); f.have.assign(f.n, 0);
            it = g_sxFrag.emplace(id, std::move(f)).first;
        }
        SxFrag &f = it->second;
        if (i < 0 || (size_t)i >= f.n || f.have[(size_t)i]) { g_sxFrag.erase(it); logLine("DROP", "export frag out of order, message dropped"); return true; }
        f.have[(size_t)i] = 1; f.got++; f.bytes += part.size();
        f.parts[(size_t)i] = std::move(part);
        if (f.bytes > 4u * 1024u * 1024u) { g_sxFrag.erase(it); logLine("DROP", "export frag message past 4 MiB, dropped"); return true; }
        if (f.got < f.n) return true;
        for (auto &p : f.parts) whole += p;
        g_sxFrag.erase(it);
    }
    sxPush(whole);
    logLine("RECV", "session.exported (from frag) bytes=" + std::to_string(whole.size()));
    return true;
}
// Still the connection the job started on, and up. Another server's socket does not count.
static bool sxUp() { return g_wsUp.load() && g_gen.load() == g_sxGen; }
// Waits for the next intercepted frame: false on timeout or when the socket went down.
static bool sxNext(std::string &out, int seconds) {
    auto until = std::chrono::steady_clock::now() + std::chrono::seconds(seconds);
    std::unique_lock<std::mutex> lk(g_sxMu);
    while (g_sxFrames.empty()) {
        if (!sxUp()) return false;
        if (g_sxCv.wait_until(lk, (std::min)(until, std::chrono::steady_clock::now() + std::chrono::milliseconds(250))) == std::cv_status::timeout && std::chrono::steady_clock::now() >= until) return false;
    }
    out = std::move(g_sxFrames.front());
    g_sxFrames.pop_front();
    g_sxBytes -= out.size();
    return true;
}
static void sxReset(int mode) {
    std::lock_guard<std::mutex> lk(g_sxMu);
    g_sxFrames.clear(); g_sxBytes = 0;
    g_sxFrag.clear();
    if (mode != 0) g_sxGen = g_gen.load();   // called on the game thread, like connect(), when a job starts
    g_sxMode.store(mode);
}
// Chunk boundaries of at most `max` bytes, never inside a UTF-8 sequence (a chunk is a JSON string).
static std::vector<size_t> sxCuts(const std::string &t, size_t max) {
    std::vector<size_t> c{0};
    size_t at = 0;
    while (at < t.size()) {
        size_t end = (std::min)(at + max, t.size());
        while (end > at && end < t.size() && (((unsigned char)t[end]) & 0xC0) == 0x80) end--;
        if (end == at) end = (std::min)(at + max, t.size());   // no boundary in reach: not UTF-8 anyway
        c.push_back(end);
        at = end;
    }
    if (c.size() == 1) c.push_back(0);
    return c;
}
static bool sxUtf8Ok(const std::string &s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = (unsigned char)s[i];
        size_t n = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 0;
        if (n == 0 || i + n > s.size()) return false;
        for (size_t k = 1; k < n; k++) if ((((unsigned char)s[i + k]) & 0xC0) != 0x80) return false;
        i += n;
    }
    return true;
}
// The file, read and checked as import.inspect does it, ready to send: "" or the reason.
static std::string sxLoad(const std::string &arg0, std::string &path, std::string &body) {
    path = importPath(arg0);
    if (path.empty()) return "bad-path";
    std::string err;
    if (!importRead(path, body, err)) return err;
    if (body.size() > kSxImportMax) return "too-large";
    std::string head = body.substr(0, std::min<size_t>(body.size(), 4096));
    size_t kv = jsonKeyValueAt(head, "kind");
    if (body.empty() || body[0] != '{' || kv == std::string::npos || head.compare(kv, 13, "\"eem.history\"") != 0) return "not-session";
    if (!sxUtf8Ok(body)) return "not-session";
    return "";
}
static std::string importCut(const std::string &arg0) {
    std::string path, body;
    std::string e = sxLoad(arg0, path, body);
    if (!e.empty()) return "error:" + e;
    std::vector<size_t> c = sxCuts(body, kSxChunk);
    size_t big = 0; bool ok = true;
    for (size_t k = 0; k + 1 < c.size(); k++) { big = (std::max)(big, c[k + 1] - c[k]); if (!sxUtf8Ok(body.substr(c[k], c[k + 1] - c[k]))) ok = false; }
    return std::to_string(body.size()) + "|" + sha256hex(body) + "|" + std::to_string(c.size() - 1) + "|" + std::to_string(big) + "|" + (ok ? "1" : "0");
}
static void importPutWorker(std::string body, std::vector<size_t> cuts, std::string sha) {
    size_t n = cuts.size() - 1, sent = 0, acked = 0;
    std::string head = "{\"v\":1,\"kind\":\"session.import\",\"action\":\"put\",\"n\":" + std::to_string(n) + ",\"size\":" + std::to_string(body.size()) + ",\"sha256\":\"" + sha + "\"";
    auto send = [&](size_t i) {
        pushOutbox(head + ",\"i\":" + std::to_string(i) + ",\"data\":\"" + jsonEscape(body.substr(cuts[i], cuts[i + 1] - cuts[i])) + "\"}", &g_sxGen);
    };
    std::string err;
    // Chunk 0 alone: it is the one the server refuses (busy, rate, storage) before any data is kept.
    send(0); sent = 1;
    // Until every chunk is out and every ack but the last one's is in (the last is answered with
    // session.import.inspect, which SQF reads): a stray ok-ack must not reach SQF after the job.
    while (err.empty() && (sent < n || acked + 1 < n)) {
        std::string f;
        if (!sxNext(f, 30)) { err = sxUp() ? "timeout" : "socket-closed"; break; }
        Jv j;
        if (!jparse(f, j)) continue;
        const Jv *ok = j.get("ok");
        if (!(ok && ok->t == Jv::Bool && ok->b)) { err = j.str("error"); if (err.empty()) err = "refused"; break; }
        acked = (std::max)(acked, (size_t)j.num("i", 0) + 1);
        imSet("uploading|" + std::to_string(acked) + "|" + std::to_string(n));
        while (sent < n && sent < acked + 4) { send(sent); sent++; }
    }
    if (!err.empty()) {
        // The chunks still in flight are answered import-bad-chunk once the server dropped the
        // upload: two seconds of those are swallowed here, so SQF reads the real reason only.
        auto until = std::chrono::steady_clock::now() + std::chrono::seconds(2);
        std::string f;
        while (std::chrono::steady_clock::now() < until && sxNext(f, 1)) {}
        logLine("INFO", "import upload refused: " + err);
        sxReset(0);
        imSet("error:" + err);
    } else {
        // The last chunk's answer is session.import.inspect: SQF reads it (fn_sessImport "inspected").
        sxReset(0);
        logLine("INFO", "import upload sent bytes=" + std::to_string(body.size()) + " chunks=" + std::to_string(n));
        imSet("sent|" + std::to_string(n));
    }
    g_imBusy.store(false);
}
static std::string importPut(const std::string &arg0) {
    if (!g_wsUp.load()) return "error:not-connected";
    std::string path, body;
    std::string e = sxLoad(arg0, path, body);
    if (!e.empty()) return "error:" + e;
    if (g_sxMode.load() != 0) return "error:busy";
    bool expected = false;
    if (!g_imBusy.compare_exchange_strong(expected, true)) return "error:busy";
    std::vector<size_t> cuts = sxCuts(body, kSxChunk);
    std::string sha = sha256hex(body);
    if (sha.size() != 64) { g_imBusy.store(false); return "error:read-failed"; }
    sxReset(1);
    imSet("uploading|0|" + std::to_string(cuts.size() - 1));
    std::string ans = "ok|started|" + std::to_string(body.size()) + "|" + std::to_string(cuts.size() - 1);
    std::thread(importPutWorker, std::move(body), std::move(cuts), sha).detach();
    return ans;
}

// One archive (json or md) in parts into `file`: "" on success, else the reason.
static std::string sxExportOne(const std::string &sid, const char *fmt, const std::string &file, size_t &bytes) {
    std::string base = "{\"v\":1,\"kind\":\"session.export\",\"sessionId\":\"" + jsonEscape(sid) + "\",\"format\":\"" + fmt + "\",\"part\":";
    pushOutbox(base + "0}", &g_sxGen);
    std::string text, sha;
    long long parts = -1, want = 0, total = -1;
    while (want != parts) {
        std::string f;
        if (!sxNext(f, 60)) return sxUp() ? "timeout" : "socket-closed";
        Jv j;
        if (!jparse(f, j)) return "bad-answer";
        if (j.str("sessionId") != sid) continue;
        const Jv *ok = j.get("ok");
        if (!(ok && ok->t == Jv::Bool && ok->b)) { std::string e = j.str("error"); return e.empty() ? "refused" : e; }
        long long p = j.num("part", -1), n = j.num("parts", -1), b = j.num("bytes", -1);
        std::string s = j.str("sha256");
        const Jv *d = j.get("data");
        if (!d || d->t != Jv::Str || p != want || n < 1 || n > 1024 || b < 0) return "bad-part";
        if (want == 0) { parts = n; total = b; sha = s; if ((size_t)total > kExportMax) return "too-large"; text.reserve((size_t)total); }
        else if (n != parts || b != total || s != sha) return "bad-part";
        text += d->s;
        if (text.size() > (size_t)total) return "bad-size";
        want++;
        if (want < parts) pushOutbox(base + std::to_string(want) + "}", &g_sxGen);
    }
    if (text.size() != (size_t)total) return "bad-size";
    if (sha256hex(text) != sha) return "bad-sha";
    std::string part = file + ".part";
    FILE *fh = fopen(part.c_str(), "wb");
    if (!fh) return "cannot-write";
    bool w = text.empty() || fwrite(text.data(), 1, text.size(), fh) == text.size();
    fclose(fh);
    if (!w || !MoveFileExA(part.c_str(), file.c_str(), MOVEFILE_REPLACE_EXISTING)) { DeleteFileA(part.c_str()); return "cannot-write"; }
    bytes = text.size();
    return "";
}
static void exportSockWorker(std::string sid) {
    std::string dir = exportsDir(true);
    std::string e;
    std::string jp, mp;
    size_t jb = 0, mb = 0;
    if (dir.empty()) e = "no-localappdata";
    if (e.empty()) {
        SYSTEMTIME st; GetLocalTime(&st);
        char stamp[32];
        sprintf_s(stamp, "%04d%02d%02d-%02d%02d%02d", st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
        std::string jn = sid + "-" + stamp + ".json", mn = sid + "-" + stamp + ".md";
        if (!exportNameOk(jn) || !exportNameOk(mn)) e = "bad-name";
        jp = dir + "\\" + jn; mp = dir + "\\" + mn;
    }
    if (e.empty()) e = sxExportOne(sid, "json", jp, jb);
    if (e.empty()) {
        // One export per 3 s per session and member on the server: the summary waits for it. A
        // summary that fails leaves the archive, the file that matters, and says so in the log.
        Sleep(3100);
        std::string me = sxExportOne(sid, "md", mp, mb);
        if (!me.empty()) { logLine("INFO", "export summary failed: " + me + " (the archive is written)"); mp.clear(); }
    }
    sxReset(0);
    if (!e.empty()) { logLine("INFO", "export over the socket failed: " + e); exSet("error:" + e); }
    else { logLine("INFO", "export over the socket done " + jp + " bytes=" + std::to_string(jb)); exSet("done|" + jp + "|" + std::to_string(jb) + "|" + mp); }
    g_exBusy.store(false);
}
static std::string exportSocket(const std::string &sidIn) {
    std::string sid = trimQ(sidIn);
    if (!idOk(sid)) return "error:bad-session-id";
    if (!g_wsUp.load()) return "error:not-connected";
    if (g_sxMode.load() != 0) return "error:busy";
    bool expected = false;
    if (!g_exBusy.compare_exchange_strong(expected, true)) return "error:busy";
    sxReset(2);
    exSet("running");
    std::thread(exportSockWorker, sid).detach();
    return "ok|started";
}


// "Report a problem": one zip with the logs, secrets masked.
// report.bundle(includeDumps, settings, armaBuild, mods, versions[, options])  -> "ok|started" | "error:<reason>"
//                   options: "dumps=1;mission=1;perf=1;missionDir=<path>" (rpParseOpts)
// report.plan(options)  what a bundle would take, before anything is written
// report.put(name, part) / report.reset()   the eem/*.json parts and the names to mask, from SQF
// report.status()   idle | running | done|<zip path>|<bytes>|<entries> | error:<reason>
// report.open()     opens Explorer with the zip selected (or the folder)
// report.dir()      %LOCALAPPDATA%\EEM\reports
// report.redact(text)   the redaction of one text (test hook; same rules as the bundle)
// crash.pending()   "" | the text of crash-pending.txt (a previous game session did not end cleanly)
// crash.ack()       deletes crash-pending.txt
//
// The app builds the same bundle (app-native/src/core/report.rs and eem-common/src/report.rs).
// Layout and redaction rules are the same on purpose. The shared vectors,
// tests/report_redaction.fixtures.json and tests/fixtures/report_scrub_v2.json, are run against this
// DLL by extension/ext_selftest.py and against the Rust side by its own tests. Change one side,
// change the other.
//
// WHAT IT WILL WRITE, AND WHERE. A staging folder under %TEMP% (removed afterwards) and ONE zip
// named EEM-report-<YYYYMMDD-HHMMSS>.zip in %LOCALAPPDATA%\EEM\reports. Names are built here, never
// taken from SQF; SQF supplies only text that ends up INSIDE files. The zip is made by the system
// tar.exe (bsdtar, Windows 10 1803+): no compression code in this DLL.
//
// REDACTION is always on, for every text file: the ten rules of kRpRules, applied line by line by
// rpLine. Crash dumps are never added unless includeDumps = 1, and then they go in raw and
// REDACTION.txt says so in capitals. The mission folder only goes in when the user ticks it.
// LAYOUT and priority: rpCandidates, in that order (hosting/, crash/, logs/rpt/, logs/extension.log,
// logs/server.log, ...). Caps: 48 MB of text (kRpTextCap; the newest RPT always goes in), 256 MB of
// dumps, 16 MB of mission, 8 MB per file. What did not fit is listed in SKIPPED.txt. The ten newest
// zips are kept, older ones are deleted. (The old v1 layout was logs/arma/... with a 512 MB cap.)
static std::mutex g_rpMu;
static std::string g_rpState = "idle";
static std::atomic<bool> g_rpBusy{false};
static void rpSet(const std::string &v) { std::lock_guard<std::mutex> lk(g_rpMu); g_rpState = v; }

struct RpCounts { int secret = 0, bearer = 0, userinfo = 0, hex = 0, user = 0, code = 0, steam = 0, ip = 0, tunnel = 0, omitted = 0; };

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

// true, false, null or a number at l[p], ending at a JSON delimiter.
static bool rpJsonLit(const std::string &l, size_t p) {
    size_t e = p;
    for (const char *w : { "true", "false", "null" }) { size_t n = strlen(w); if (l.compare(p, n, w) == 0) { e = p + n; break; } }
    if (e == p) { if (p < l.size() && l[p] == '-') e++; size_t d = e; while (e < l.size() && ((l[e] >= '0' && l[e] <= '9') || l[e] == '.')) e++; if (e == d) return false; }
    return e >= l.size() || l[e] == ',' || l[e] == '}' || l[e] == ']' || rpWs(l[e]);
}
// Masks the value after a secret key. A hand-written mirror of r_kv in eem-common/src/report.rs (no
// <regex> here), plus one exception the old launcher's RE_KV did not have: a JSON key that only ends in a secret word.
// "pass" and "pwd" (same list as eem-common's Scrubber::r_kv) are short words: they count only at the start
// of a word (not after a letter or digit: "bypass=", "compass:") and an all-digit value after them is a
// count, not a secret ("DONE pass=334 fail=3", the autotest's last line).
static std::string rpKeyValue(const std::string &l, RpCounts &c) {
    static const char *keys[] = { "token", "password", "passwd", "passphrase", "secret", "ticket", "authorization", "pass", "pwd" };
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        size_t klen = 0; bool shortKey = false;
        for (const char *k : keys) { if (rpIs(l, i, k)) { klen = strlen(k); shortKey = klen <= 4; break; } }
        if (klen && shortKey && i > 0 && ((l[i - 1] >= '0' && l[i - 1] <= '9') || (l[i - 1] >= 'a' && l[i - 1] <= 'z') || (l[i - 1] >= 'A' && l[i - 1] <= 'Z'))) klen = 0;
        if (!klen) { out += l[i++]; continue; }
        size_t p = i + klen;
        if (p < l.size() && l[p] == '\\') p++;
        if (p < l.size() && rpQuote(l[p])) p++;
        size_t sepStart = p;
        while (p < l.size() && rpWs(l[p])) p++;
        if (!(p < l.size() && (l[p] == ':' || l[p] == '='))) { out += l[i++]; continue; }
        const char sep = l[p];
        p++;
        while (p < l.size() && rpWs(l[p])) p++;
        if (p < l.size() && l[p] == '\\') p++;
        bool quoted = false;
        if (p < l.size() && rpQuote(l[p])) { p++; quoted = true; }
        // A JSON key that only ends in a secret word ("has_password":true, "refuse.bad-resume-token":4,
        // "server.token":{...}): an unquoted literal, number, object or array after ':' is not a secret.
        if (!quoted && sep == ':' && p < l.size() && (l[p] == '{' || l[p] == '[' || rpJsonLit(l, p))) { out += l[i++]; continue; }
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
        if (shortKey) { bool digits = true; for (size_t q = v; q < e; q++) if (l[q] < '0' || l[q] > '9') digits = false; if (digits) { out += l[i++]; continue; } }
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
// The v2 scrub rules. Vectors: tests/fixtures/report_scrub_v2.json; the Rust twin is eem-common/src/report.rs.
struct RpScrub { std::vector<std::string> lits, names, hexLits; std::string user; std::string salt; RpCounts c; };
// Known secrets (token files, resume token, join codes) are masked as literals, and so are their ENCODINGS:
// hex of their bytes (lower and upper case) and base64 at the three byte alignments (the stable middle of the
// encoding, standard and URL-safe alphabet), so a secret inside a base64 blob ("token=<secret>" encoded) or
// written as hex is caught too. A secret that is itself hex (16+ digits) is also caught when split by single
// separators (- space : _ .), e.g. printed in groups. SAME expansion as eem-common report.rs expand_secrets;
// vectors: tests/fixtures/report_secrets.json. Call once after lits is filled.
static void rpPrepareLits(RpScrub &s) {
    static const char *HX = "0123456789abcdef", *HXU = "0123456789ABCDEF";
    std::vector<std::string> all;
    auto add = [&](const std::string &v) { if (v.size() >= 4 && std::find(all.begin(), all.end(), v) == all.end()) all.push_back(v); };
    s.hexLits.clear();
    for (const std::string &sec : s.lits) {
        if (sec.size() < 4) continue;
        add(sec);
        if (sec.size() >= 16) {
            bool hex = true; for (char ch : sec) if (!rpHexC(ch)) hex = false;
            std::string low; for (char ch : sec) low += rpLow(ch);
            if (hex && std::find(s.hexLits.begin(), s.hexLits.end(), low) == s.hexLits.end()) s.hexLits.push_back(low);
        }
        if (sec.size() < 8) continue;
        std::string hl, hu;
        for (unsigned char ch : sec) { hl += HX[ch >> 4]; hl += HX[ch & 15]; hu += HXU[ch >> 4]; hu += HXU[ch & 15]; }
        add(hl); add(hu);
        for (size_t k = 0; k < 3; k++) {
            std::string buf(k, '\0'); buf += sec;
            std::string enc = base64((const uint8_t *)buf.data(), buf.size());
            size_t a = (8 * k + 5) / 6, b = (8 * (k + sec.size())) / 6;
            if (b <= a || b - a < 8) continue;
            std::string core = enc.substr(a, b - a);
            add(core);
            std::string url = core; for (char &ch : url) { if (ch == '+') ch = '-'; else if (ch == '/') ch = '_'; }
            add(url);
        }
    }
    std::stable_sort(all.begin(), all.end(), [](const std::string &x, const std::string &y) { return x.size() > y.size(); });
    s.lits = all;
}
// A known hex secret written in groups: a chain of hex runs joined by ONE separator each (- space : _ .), whose
// digits (any case) contain the secret, becomes ***. Every run is a whole token (no letter or digit touches it),
// so the words around it are left alone ("id <hex> <hex> end").
static std::string rpSplitHex(const std::string &l, const RpScrub &s, RpCounts &c) {
    if (s.hexLits.empty()) return l;
    auto alnum = [](char ch) { return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'); };
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if (!rpHexC(l[i]) || (i > 0 && alnum(l[i - 1]))) { out += l[i++]; continue; }
        size_t j = i, goodEnd = 0; int seps = 0, sepsGood = 0; std::string joined, joinedGood;
        for (;;) {
            size_t k = j;
            while (k < l.size() && rpHexC(l[k])) k++;
            if (k < l.size() && alnum(l[k])) break;           // not a whole token: the chain ends before it
            for (size_t q = j; q < k; q++) joined += rpLow(l[q]);
            goodEnd = k; sepsGood = seps; joinedGood = joined;
            if (k + 1 < l.size() && (l[k] == '-' || l[k] == ' ' || l[k] == ':' || l[k] == '_' || l[k] == '.') && rpHexC(l[k + 1])) { seps++; j = k + 1; continue; }
            break;
        }
        bool hit = false;
        if (goodEnd && sepsGood > 0) for (const std::string &h : s.hexLits) if (joinedGood.find(h) != std::string::npos) { hit = true; break; }
        if (hit) { out += "***"; c.secret++; i = goodEnd; continue; }
        out += l[i++];
    }
    return out;
}
static bool rpAlnum(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
static bool rpDigit(char c) { return c >= '0' && c <= '9'; }
// A join code: code / joinCode / inviteCode, separator, then 4..12 letters or digits with an
// upper-case letter or a digit, not followed by - _ . (error codes are lower-case words with dashes).
static std::string rpCode(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        bool atw = i == 0 || !rpWord(l[i - 1]);
        size_t k = 0;
        if (atw) { if (rpIs(l, i, "joincode")) k = 8; else if (rpIs(l, i, "invitecode")) k = 10; else if (rpIs(l, i, "code")) k = 4; }
        if (!k || (i + k < l.size() && rpWord(l[i + k]))) { out += l[i++]; continue; }
        size_t p = i + k;
        if (p < l.size() && rpQuote(l[p])) p++;
        while (p < l.size() && l[p] == ' ') p++;
        if (p < l.size() && (l[p] == ':' || l[p] == '=')) { p++; while (p < l.size() && l[p] == ' ') p++; }
        if (p < l.size() && rpQuote(l[p])) p++;
        size_t s = p, e = p;
        while (e < l.size() && rpAlnum(l[e])) e++;
        bool strong = false;
        for (size_t q = s; q < e; q++) if ((l[q] >= 'A' && l[q] <= 'Z') || rpDigit(l[q])) strong = true;
        size_t n = e - s;
        if (n >= 4 && n <= 12 && strong && p > i + k && !(e < l.size() && (l[e] == '-' || l[e] == '_' || l[e] == '.'))) {
            out.append(l, i, s - i); out += "***"; c.code++; i = e; continue;
        }
        out += l[i++];
    }
    return out;
}
static std::string rpUserWord(const std::string &l, const std::string &u, RpCounts &c, const char *as = "%USER%") {
    if (u.size() < 3) return l;
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if ((i == 0 || !rpWord(l[i - 1])) && rpIs(l, i, lowerA(u).c_str()) && !(i + u.size() < l.size() && rpWord(l[i + u.size()]))) {
            out += as; c.user++; i += u.size(); continue;
        }
        out += l[i++];
    }
    return out;
}
static std::string rpSteam(const std::string &l, const std::string &salt, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if (rpDigit(l[i]) && (i == 0 || !rpDigit(l[i - 1]))) {
            size_t j = i;
            while (j < l.size() && rpDigit(l[j])) j++;
            if (j - i == 17 && l.compare(i, 7, "7656119") == 0) { out += "steam:" + sha256hexRaw(salt + l.substr(i, 17)).substr(0, 8); c.steam++; }
            else out.append(l, i, j - i);
            i = j; continue;
        }
        out += l[i++];
    }
    return out;
}
static std::string rpTunnel(const std::string &l, RpCounts &c) {
    static const char *SUF = ".trycloudflare.com";
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        if ((i == 0 || !(rpWord(l[i - 1]) || l[i - 1] == '-' || l[i - 1] == '.')) && (rpWord(l[i]) || l[i] == '-')) {
            size_t j = i;
            while (j < l.size() && (rpWord(l[j]) || l[j] == '-')) j++;
            if (rpIs(l, j, SUF) && l.compare(i, j - i, "<tunnel>") != 0) { out += "<tunnel>"; c.tunnel++; i = j; continue; }
            out.append(l, i, j - i); i = j; continue;
        }
        out += l[i++];
    }
    return out;
}
static std::string rpIp4(const std::string &l, RpCounts &c) {
    // Mod versions are four-part too: "<file>.pbo - 1.15.1.36" in the RPT mod list, and any line that
    // says "version" (CBA VERSIONING, "ACE is version 3.21.3.115").
    const bool lineVersion = lowerA(l).find("version") != std::string::npos;
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        bool startOk = i == 0 || !(rpAlnum(l[i - 1]) || l[i - 1] == '.' || l[i - 1] == '_');
        if (rpDigit(l[i]) && startOk) {
            size_t j = i;
            while (j < l.size() && (rpDigit(l[j]) || l[j] == '.')) j++;
            std::string run = l.substr(i, j - i);
            bool endOk = !(j < l.size() && (rpAlnum(l[j]) || l[j] == '_'));
            std::string core = (run.size() > 1 && run.back() == '.') ? run.substr(0, run.size() - 1) : run;
            int o[4]; int np = 0; bool quad = true; size_t a = 0;
            for (;;) {
                size_t d = core.find('.', a);
                std::string part = core.substr(a, d == std::string::npos ? std::string::npos : d - a);
                if (part.empty() || part.size() > 3 || np >= 4) { quad = false; break; }
                o[np++] = atoi(part.c_str());
                if (o[np - 1] > 255) quad = false;
                if (d == std::string::npos) break;
                a = d + 1;
            }
            if (np != 4) quad = false;
            std::string before = lowerA(l.substr(i >= 12 ? i - 12 : 0, i >= 12 ? 12 : i));
            bool pboList = before.size() >= 5 && before.compare(before.size() - 5, 5, "bo - ") == 0 && before.find('.') != std::string::npos;
            if (quad && endOk && !lineVersion && !pboList) {
                const char *cls = nullptr;
                if (o[0] == 127 || (o[0] == 0 && o[1] == 0 && o[2] == 0 && o[3] == 0) || o[0] >= 224) cls = nullptr;
                else if (o[0] == 10 || (o[0] == 172 && o[1] >= 16 && o[1] < 32) || (o[0] == 192 && o[1] == 168) || (o[0] == 169 && o[1] == 254) || (o[0] == 100 && o[1] >= 64 && o[1] < 128)) cls = "<lan-ip>";
                else cls = "<public-ip>";
                if (cls) { out += cls; c.ip++; } else out += core;
                out += run.substr(core.size());
            } else out += run;
            i = j; continue;
        }
        if (rpAlnum(l[i]) || l[i] == '_') { size_t j = i; while (j < l.size() && (rpAlnum(l[j]) || l[j] == '_')) j++; out.append(l, i, j - i); i = j; continue; }
        out += l[i++];
    }
    return out;
}
static std::string rpIp6(const std::string &l, RpCounts &c) {
    std::string out;
    size_t i = 0;
    while (i < l.size()) {
        bool startOk = i == 0 || !(rpWord(l[i - 1]) || l[i - 1] == ':');
        if ((rpHexC(l[i]) || l[i] == ':') && startOk) {
            size_t j = i;
            while (j < l.size() && (rpHexC(l[j]) || l[j] == ':')) j++;
            std::string run = l.substr(i, j - i);
            bool endOk = !(j < l.size() && (rpWord(l[j]) || l[j] == '.'));
            int colons = 0; for (char ch : run) if (ch == ':') colons++;
            bool dbl = run.find("::") != std::string::npos;
            bool groups = true; size_t g = 0;
            for (size_t q = 0; q <= run.size(); q++) { if (q == run.size() || run[q] == ':') { if (q - g > 4) groups = false; g = q + 1; } }
            if (endOk && groups && colons >= 2 && (dbl || colons >= 5) && run.size() >= 3) {
                std::string low = lowerA(run);
                if (low == "::1" || low == "::") out += run;
                else {
                    bool lan = low.compare(0, 3, "fe8") == 0 || low.compare(0, 3, "fe9") == 0 || low.compare(0, 3, "fea") == 0 || low.compare(0, 3, "feb") == 0 || low.compare(0, 2, "fc") == 0 || low.compare(0, 2, "fd") == 0;
                    out += lan ? "<lan-ip6>" : "<ip6>"; c.ip++;
                }
            } else out += run;
            i = j; continue;
        }
        if (rpWord(l[i])) { size_t j = i; while (j < l.size() && rpWord(l[j])) j++; out.append(l, i, j - i); i = j; continue; }
        out += l[i++];
    }
    return out;
}
static std::string rpLine(std::string l, RpScrub &s) {
    for (const std::string &lit : s.lits) {
        size_t at = 0; bool hit = false;
        while ((at = l.find(lit, at)) != std::string::npos) { l.replace(at, lit.size(), "***"); at += 3; hit = true; }
        if (hit) s.c.secret++;
    }
    l = rpSplitHex(l, s, s.c);
    l = rpKeyValue(l, s.c);
    l = rpCode(l, s.c);
    l = rpBearer(l, s.c);
    l = rpUserinfo(l, s.c);
    l = rpHex(l, s.c);
    l = rpUsers(l, s.c);
    l = rpUserWord(l, s.user, s.c);
    // Names the game hands over (profile, Steam, display name, peers): whole word, any case.
    for (const std::string &n : s.names) if (n.size() >= 4) l = rpUserWord(l, n, s.c, "<name>");
    l = rpSteam(l, s.salt, s.c);
    l = rpTunnel(l, s.c);
    l = rpIp4(l, s.c);
    l = rpIp6(l, s.c);
    return l;
}
static std::string rpText(const std::string &t, RpScrub &s) {
    std::string out;
    out.reserve(t.size());
    size_t i = 0;
    while (i <= t.size()) {
        size_t nl = t.find('\n', i);
        size_t end = nl == std::string::npos ? t.size() : nl;
        out += rpLine(t.substr(i, end - i), s);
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

// The v2 bundle: schema eem-report/2 (docs/dev/diagnostics.md), same layout as eem-common report::build.
static const char *kRpRules[][2] = {
    { "secret-key", "value after token / password / passwd / passphrase / secret / ticket / authorization, and the literal token files" },
    { "join-code", "the code after code / joinCode / inviteCode (4 to 12 letters or digits, not an error code)" },
    { "bearer", "value after \"Bearer\"" },
    { "url-userinfo", "user:password@ part of a URL" },
    { "long-hex", "runs of 32 or more hex digits (admin tokens, resume tokens, hashes)" },
    { "user-name", "the Windows account name, in Users\\<name> paths and anywhere else as a whole word" },
    { "steam-id", "17-digit Steam ids, replaced by steam:<8 hex> (salted per report: same id, same tag, inside one report only)" },
    { "ip", "IPv4 and IPv6 addresses, replaced by their class <lan-ip> / <public-ip> / <lan-ip6> / <ip6>; loopback kept" },
    { "tunnel-host", "the random name of a trycloudflare.com tunnel (anyone with it can join)" },
    { "omitted", "engine error blocks of code that is not EEM's: the expression is left out, the file and line kept" }
};
static const size_t kRpFileCap = 8u * 1024u * 1024u;
static const uint64_t kRpTextCap = 48ull * 1024ull * 1024ull;
static const uint64_t kRpDumpCap = 256ull * 1024ull * 1024ull;
static const uint64_t kRpMissionCap = 16ull * 1024ull * 1024ull;
static const char *kRpParts[] = { "state", "errors", "counters", "perf", "unsynced", "mods", "extension" };
static std::map<std::string, std::string> g_rpParts;   // eem/<name>.json handed over by SQF (report.put)
static std::vector<std::string> g_rpNames;             // report.put "names": people's names to mask (whole word, any case), never written
static std::vector<std::string> g_rpSecrets;           // report.put "secrets": literal secrets (join codes) to mask with their encodings, never written

static bool rpPartOk(const std::string &n) { for (const char *p : kRpParts) if (n == p) return true; return false; }

static bool rpKeepLine(const std::string &l) {
    if (l.find("[EEM") != std::string::npos) return true;
    std::string low = lowerA(l);
    if (low.find("extension") != std::string::npos && low.find("eem") != std::string::npos) return true;
    if (low.find("battleye") != std::string::npos) return true;
    static const char *M[] = { "Error in expression", "Error position:", "Error Undefined", "Error Type", "Error Zero divisor", "Error Missing",
        "Error Generic error", "Error Foreign error", "Error Reserved variable", "Error Local variable", "Error Invalid number",
        "Suspending not allowed", "Warning Message:", "XML parsing error", "Out of memory", "EXCEPTION" };
    for (const char *m : M) if (l.find(m) != std::string::npos) return true;
    return false;
}
static bool rpEemFile(const std::string &l) {
    std::string low = lowerA(l);
    return low.find("\\eem\\") != std::string::npos || low.find("eem_fnc_") != std::string::npos || low.find("/eem/") != std::string::npos;
}
// Keeps the header (first 200 lines), EEM lines, engine errors (foreign code: type, file and line
// only) and extension load lines. Someone else's mod code stays out of an EEM report.
static std::string rpTrimRpt(const std::string &text, size_t &omitted) {
    std::vector<std::string> lines;
    { std::string body = (!text.empty() && text.back() == '\n') ? text.substr(0, text.size() - 1) : text;
      size_t a = 0;
      for (;;) { size_t nl = body.find('\n', a); std::string ln = body.substr(a, nl == std::string::npos ? std::string::npos : nl - a);
          if (!ln.empty() && ln.back() == '\r') ln.pop_back(); lines.push_back(ln); if (nl == std::string::npos) break; a = nl + 1; } }
    std::string out; size_t run = 0; omitted = 0;
    auto push = [&](const std::string &s) { out += s; out += '\n'; };
    auto flush = [&]() { if (run) { push("[EEM report: " + std::to_string(run) + " lines omitted]"); run = 0; } };
    size_t i = 0;
    while (i < lines.size()) {
        const std::string &l = lines[i];
        if (i < 200) { push(l); i++; continue; }
        if (l.find("Error in expression") != std::string::npos) {
            size_t last = (std::min)(i + 1, lines.size() - 1);
            for (size_t j = i; j < lines.size() && j < i + 40; j++) if (lines[j].find("File ") != std::string::npos && lines[j].find(", line ") != std::string::npos) { last = j; break; }
            flush();
            bool eem = false;
            for (size_t j = i; j <= last; j++) if (rpEemFile(lines[j])) eem = true;
            if (eem) { for (size_t j = i; j <= last; j++) push(lines[j].substr(0, 400)); }
            else {
                push(l.substr(0, l.find("Error in expression")) + "Error in expression <omitted: not EEM code>");
                for (size_t j = i + 1; j <= last; j++) {
                    const std::string &b = lines[j];
                    size_t t0 = b.find_first_not_of(' ');
                    size_t sp = t0 == std::string::npos ? std::string::npos : b.find(' ', t0);
                    size_t as = sp == std::string::npos ? std::string::npos : b.find_first_not_of(' ', sp);
                    std::string after = as == std::string::npos ? std::string() : b.substr(as);
                    if (after.compare(0, 6, "Error ") == 0 && after.compare(0, 14, "Error position") != 0 && after.compare(0, 19, "Error in expression") != 0) push(b.substr(0, 200));
                    else if (b.find("File ") != std::string::npos && b.find(", line ") != std::string::npos) push(b);
                    else omitted++;
                }
            }
            i = last + 1; continue;
        }
        if (rpKeepLine(l)) { flush(); push(l); } else { run++; omitted++; }
        i++;
    }
    flush();
    if (!out.empty()) out.pop_back();
    return out;
}
static std::string rpJs(const Jv *v) {
    if (!v) return "null";
    switch (v->t) {
        case Jv::Bool: return v->b ? "true" : "false";
        case Jv::Num: { char b[40]; if (v->n == (double)(long long)v->n) sprintf_s(b, "%lld", (long long)v->n); else sprintf_s(b, "%g", v->n); return b; }
        case Jv::Str: return "\"" + jsonEscape(v->s) + "\"";
        default: return "null";
    }
}
static std::string rpScrubStr(RpScrub &sc, const std::string &s) { return "\"" + jsonEscape(rpLine(s, sc)) + "\""; }
static std::string rpProjectHosting(const std::string &raw, RpScrub &sc) {
    Jv h; if (!jparse(raw, h) || h.t != Jv::Obj) return "{\"unreadable\":true}\n";
    std::string o = "{";
    for (const char *k : { "v", "owner", "pid", "mode", "updatedAt" }) o += std::string(o.size() > 1 ? "," : "") + "\"" + k + "\":" + rpJs(h.get(k));
    if (const Jv *s = h.get("server")) {
        std::string lan;
        if (const Jv *a = s->get("lanAddrs")) if (a->t == Jv::Arr) for (auto &x : a->a) lan += (lan.empty() ? "" : ",") + rpScrubStr(sc, x.t == Jv::Str ? x.s : "");
        o += ",\"server\":{\"state\":" + rpJs(s->get("state")) + ",\"port\":" + rpJs(s->get("port")) + ",\"lanAddrs\":[" + lan + "],\"tokenFile\":" + (s->str("tokenFile").empty() ? "false" : "true") + "}";
    }
    if (const Jv *t = h.get("tunnel")) o += ",\"tunnel\":{\"state\":" + rpJs(t->get("state")) + ",\"error\":" + rpJs(t->get("error")) + ",\"url\":" + rpScrubStr(sc, t->str("url")) + "}";
    if (const Jv *t = h.get("shared")) o += ",\"shared\":{\"url\":" + rpScrubStr(sc, t->str("url")) + "}";
    if (const Jv *t = h.get("session")) o += std::string(",\"session\":{\"id\":") + (t->str("id").empty() ? "false" : "true") + ",\"code\":" + (t->str("code").empty() ? "false" : "true") + ",\"title\":" + (t->str("title").empty() ? "false" : "true") + "}";
    return o + "}\n";
}
static std::string rpProjectIntent(const std::string &raw, RpScrub &sc) {
    Jv h; if (!jparse(raw, h) || h.t != Jv::Obj) return "{\"unreadable\":true}\n";
    std::string o = "{";
    for (const char *k : { "role", "world", "autoEden", "lang", "maxPlayers", "visibility", "missionProfile" }) if (h.get(k)) o += std::string(o.size() > 1 ? "," : "") + "\"" + k + "\":" + rpJs(h.get(k));
    o += std::string(o.size() > 1 ? "," : "") + "\"serverUrl\":" + rpScrubStr(sc, h.str("serverUrl"));
    for (const char *k : { "name", "title", "mission", "password", "code", "ticket", "sessionId", "color" }) {
        const Jv *v = h.get(k);
        bool present = v && !(v->t == Jv::Null || (v->t == Jv::Str && v->s.empty()));
        o += std::string(",\"has_") + k + "\":" + (present ? "true" : "false");
    }
    return o + "}\n";
}

struct RpOpts { bool dumps = false, mission = false, perf = false; std::string missionDir, settings, armaBuild, mods, versions; };
enum RpKind { RK_RPT, RK_LOG, RK_TAIL, RK_HOSTING, RK_INTENT, RK_TEXT, RK_DUMP, RK_MISSION };
struct RpCand { std::string src, zip; RpKind kind; uint64_t size; bool must; };

// The mission folder from SQF is only read when it is a mission folder of an Arma profile.
static bool rpMissionDirOk(const std::string &d) {
    std::string low = lowerA(d);
    for (char &c : low) if (c == '/') c = '\\';
    if (low.find("..") != std::string::npos) return false;
    if (low.find("\\missions\\") == std::string::npos && low.find("\\mpmissions\\") == std::string::npos) return false;
    return fileExists(d + "\\mission.sqm");
}
// Dot entries are skipped, as the mission-file watcher does: .eem-backup grows with every sync that
// replaced a file, and walking a 20000-file one cost report.plan 21 ms on the game thread (measured;
// 4 ms without it). Capped at 4000 entries like the watcher, so no folder can make the walk unbounded.
static void rpWalk(const std::string &dir, const std::string &rel, std::vector<RpCand> &out, int depth, int *budget = nullptr) {
    int local = 4000;
    if (!budget) budget = &local;
    if (depth > 6) return;
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA((dir + "\\*").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        std::string n = fd.cFileName;
        if (n.empty() || n[0] == '.' || (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) continue;
        if (--*budget < 0) { if (*budget == -1) logLine("INFO", "report: the mission folder has more than 4000 entries, the rest is not listed"); break; }
        std::string r = rel.empty() ? n : rel + "/" + n;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) rpWalk(dir + "\\" + n, r, out, depth + 1, budget);
        else out.push_back({ dir + "\\" + n, "mission/" + r, RK_MISSION, ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow, false });
    } while (FindNextFileA(h, &fd));
    FindClose(h);
}
static uint64_t rpNowFt() { FILETIME f; GetSystemTimeAsFileTime(&f); return ((uint64_t)f.dwHighDateTime << 32) | f.dwLowDateTime; }
// The order is the priority: when the text cap is reached the rest is left out (and listed).
static std::vector<RpCand> rpCandidates(const RpOpts &o) {
    std::vector<RpCand> c;
    std::string la = envVar("LOCALAPPDATA"), tmpd = envVar("TEMP");
    std::string eem = la + "\\EEM", armaDir = la + "\\Arma 3";
    std::string data = envVar("EEM_DATA");
    if (data.empty()) { std::string up = envVar("USERPROFILE"); if (!up.empty()) data = up + "\\EEM\\data"; }
    auto push = [&](const std::string &src, const std::string &zip, RpKind k) {
        WIN32_FILE_ATTRIBUTE_DATA ad;
        if (!GetFileAttributesExA(src.c_str(), GetFileExInfoStandard, &ad) || (ad.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return;
        bool must = k == RK_RPT && std::none_of(c.begin(), c.end(), [](const RpCand &x) { return x.kind == RK_RPT; });
        c.push_back({ src, zip, k, ((uint64_t)ad.nFileSizeHigh << 32) | ad.nFileSizeLow, must });
    };
    uint64_t now = rpNowFt();
    std::vector<RpFile> all = rpListExt(armaDir, { ".rpt" }), rpts;
    for (const RpFile &f : all) if (now - f.mtime <= 7ull * 24ull * 3600ull * 10000000ull && rpts.size() < 3) rpts.push_back(f);
    if (rpts.empty() && !all.empty()) rpts.push_back(all[0]);
    push(eem + "\\hosting.json", "hosting/hosting.json", RK_HOSTING);
    { auto v = rpListExt(eem + "\\intents", { ".json" }); for (size_t i = 0; i < v.size() && i < 10; i++) push(v[i].path, "hosting/intents/" + v[i].name, RK_INTENT); }
    push(eem + "\\crash-pending.txt", "crash/crash-marker.txt", RK_TEXT);
    { auto v = rpListExt(eem + "\\crash", { ".json", ".txt" }); for (size_t i = 0; i < v.size() && i < 5; i++) push(v[i].path, "crash/" + v[i].name, RK_TEXT); }
    if (!rpts.empty()) push(rpts[0].path, "logs/rpt/" + rpts[0].name, RK_RPT);
    push(tmpd + "\\EEM_traffic.log", "logs/extension.log", RK_LOG);
    if (!data.empty() && fileExists(data + "\\eem-server.log")) push(data + "\\eem-server.log", "logs/server.log", RK_TAIL);
    else push(eem + "\\local-server\\eem-server.log", "logs/server.log", RK_TAIL);
    // The native app's own log (app-native/src/core/applog.rs), as the app's report names it.
    if (!data.empty()) push(data + "\\eem-app.log", "logs/app.log", RK_LOG);
    { auto v = rpListExt(eem + "\\logs", { ".log" }); for (size_t i = 0; i < v.size() && i < 4; i++) push(v[i].path, "logs/eem/" + v[i].name, RK_LOG); }
    for (size_t i = 1; i < rpts.size(); i++) push(rpts[i].path, "logs/rpt/" + rpts[i].name, RK_RPT);
    push(tmpd + "\\EEM_traffic.log.1", "logs/extension.log.1", RK_LOG);
    if (!data.empty()) { push(data + "\\eem-app.log.1", "logs/app.log.1", RK_LOG); push(data + "\\launch-intents.log", "logs/launch-intents.log", RK_LOG); }
    // The 0.6 launcher's log, if a PC still has one: kept under its own name, as the app does.
    if (!data.empty()) { push(data + "\\eem-launcher.log", "logs/launcher-0.6.log", RK_LOG); push(data + "\\eem-launcher.log.1", "logs/launcher-0.6.log.1", RK_LOG); }
    push(eem + "\\install.log", "logs/install.log", RK_LOG);
    if (o.mission && !o.missionDir.empty() && rpMissionDirOk(o.missionDir)) rpWalk(o.missionDir, "", c, 0);
    if (o.dumps) {
        std::vector<RpFile> dl = rpNewest(armaDir, ".mdmp", ".bidmp", 10);
        for (const RpFile &d : dl) if (now - d.mtime <= 24ull * 3600ull * 10000000ull) c.push_back({ d.path, "dumps/" + d.name, RK_DUMP, d.size, false });
    }
    return c;
}
static bool rpMissionText(const std::string &zip) {
    std::string low = lowerA(zip);
    for (const char *e : { ".sqm", ".sqf", ".sqs", ".hpp", ".h", ".cpp", ".ext", ".fsm", ".txt", ".json", ".xml", ".inc" }) { size_t L = strlen(e); if (low.size() >= L && low.compare(low.size() - L, L, e) == 0) return true; }
    return false;
}
// report.plan: what a build would take, before anything is written (JSON; the sizes are the sources').
static std::string reportPlan(const RpOpts &o) {
    // [[path, sourceBytes, note, taken 1|0], ...]: JSON, and parseSimpleArray input for SQF. Bounded
    // to 8000 characters (the engine's output buffer is 10240); a last row says how many were cut.
    std::string out;
    uint64_t text = 0, dump = 0, mission = 0;
    int cut = 0;
    auto row = [&](const std::string &path, uint64_t bytes, const char *note, bool take) {
        std::string r = "[\"" + jsonEscape(path) + "\"," + std::to_string(bytes) + ",\"" + note + "\"," + (take ? "1" : "0") + "]";
        if (out.size() + r.size() > 8000) { cut++; return; }
        out += (out.empty() ? "" : ",") + r;
    };
    { std::lock_guard<std::mutex> lk(g_rpMu); for (auto &p : g_rpParts) row("eem/" + p.first + ".json", p.second.size(), "from the game", true); }
    for (const RpCand &c : rpCandidates(o)) {
        const char *note = c.kind == RK_RPT ? "trimmed to EEM lines and engine errors" : c.kind == RK_TAIL ? "last 5000 lines" : (c.kind == RK_HOSTING || c.kind == RK_INTENT) ? "selected fields only" : c.kind == RK_DUMP ? "raw, cannot be masked" : c.kind == RK_MISSION ? "your mission (opt-in)" : "";
        uint64_t est = (c.kind == RK_RPT || c.kind == RK_LOG) ? (std::min<uint64_t>)(c.size, kRpFileCap) : c.size;
        uint64_t *pool = c.kind == RK_DUMP ? &dump : c.kind == RK_MISSION ? &mission : &text;
        uint64_t lim = c.kind == RK_DUMP ? kRpDumpCap : c.kind == RK_MISSION ? kRpMissionCap : (c.must ? UINT64_MAX : kRpTextCap);
        if (c.kind == RK_MISSION && !rpMissionText(c.zip)) { row(c.zip, c.size, "not a text file", false); continue; }
        if (lim != UINT64_MAX && *pool + est > lim) { row(c.zip, c.size, "over the size cap", false); continue; }
        *pool += est;
        row(c.zip, c.size, note, true);
    }
    if (o.mission && !rpMissionDirOk(o.missionDir)) row("mission/", 0, "not a saved mission folder", false);
    if (cut) out += ",[\"(" + std::to_string(cut) + " more files)\",0,\"\",1]";
    return "[" + out + "]";
}

struct RpItem { std::string path; uint64_t bytes; std::string note; };
static std::string rpItems(const std::vector<RpItem> &v) {
    std::string o;
    for (const RpItem &f : v) o += std::string(o.empty() ? "" : ",") + "{\"path\":\"" + jsonEscape(f.path) + "\",\"bytes\":" + std::to_string(f.bytes) + ",\"note\":\"" + jsonEscape(f.note) + "\"}";
    return o;
}

static void reportWorker(RpOpts o) {
    std::string la = envVar("LOCALAPPDATA");
    std::string tmpd = envVar("TEMP");
    if (la.empty() || tmpd.empty()) { rpSet("error:no-localappdata"); g_rpBusy.store(false); return; }
    std::string stage = tmpd + "\\eem-report-" + std::to_string(GetCurrentProcessId()) + "-" + rpStamp();
    rpRmTree(stage);
    if (!rpMkdirs(stage)) { rpSet("error:stage"); g_rpBusy.store(false); return; }
    RpScrub sc;
    for (const char *f : { "\\EEM\\local-server.token", "\\EEM\\admin.token" }) { std::string t; bool tr; if (rpReadTail(la + f, 256, t, tr)) { while (!t.empty() && rpWs(t.back())) t.pop_back(); if (t.size() >= 6) sc.lits.push_back(t); } }
    { std::lock_guard<std::mutex> lk(g_mu); if (g_resumeToken.size() >= 6) sc.lits.push_back(g_resumeToken); }
    // The join code of the hosted session (hosting.json) and what SQF handed over (report.put "secrets": the
    // join codes it holds): masked anywhere, prose included ("join with K7Q2ZP").
    { HostState h = hostLive(); if (h.scode.size() >= 4) sc.lits.push_back(h.scode); }
    { std::lock_guard<std::mutex> lk(g_rpMu); for (auto &x : g_rpSecrets) sc.lits.push_back(x); }
    rpPrepareLits(sc);
    sc.user = envVar("USERNAME");
    { UCHAR rb[8]; static const char *H = "0123456789abcdef";
      if (BCryptGenRandom(nullptr, rb, 8, BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0) { for (UCHAR b : rb) { sc.salt += H[b >> 4]; sc.salt += H[b & 15]; } }
      else sc.salt = std::to_string(GetTickCount64()); }
    std::vector<RpItem> files, skipped;
    auto put = [&](const std::string &name, const std::string &body, const std::string &note) {
        std::string f = stage + "\\" + name;
        for (char &ch : f) if (ch == '/') ch = '\\';
        if (rpWrite(f, body)) files.push_back({ name, body.size(), note });
    };
    std::map<std::string, std::string> parts;
    { std::lock_guard<std::mutex> lk(g_rpMu); parts = g_rpParts; sc.names = g_rpNames; }
    // Longest first: a name that contains another is masked whole.
    std::sort(sc.lits.begin(), sc.lits.end(), [](const std::string &a, const std::string &b) { return a.size() > b.size(); });
    std::sort(sc.names.begin(), sc.names.end(), [](const std::string &a, const std::string &b) { return a.size() > b.size(); });
    // SQF of 0.6 sends key=value settings and a mod list instead of eem/*.json.
    if (!parts.count("state") && !o.settings.empty()) parts["state"] = rpKvJson(o.settings);
    if (!parts.count("mods") && !o.mods.empty()) {
        std::string m = "[";
        size_t i = 0;
        while (i <= o.mods.size()) {
            size_t nl = o.mods.find('\n', i);
            std::string ln = o.mods.substr(i, (nl == std::string::npos ? o.mods.size() : nl) - i);
            if (!ln.empty()) m += std::string(m.size() > 1 ? "," : "") + "{\"name\":\"" + jsonEscape(ln) + "\"}";
            if (nl == std::string::npos) break;
            i = nl + 1;
        }
        parts["mods"] = m + "]";
    }
    for (auto &p : parts) if (rpPartOk(p.first)) put("eem/" + p.first + ".json", rpText(p.second, sc), "from the game");
    uint64_t text = 0, dump = 0, mission = 0;
    bool textFull = false;
    if (o.mission && !rpMissionDirOk(o.missionDir)) skipped.push_back({ "mission/", 0, "left out: not a saved mission folder (missions or mpmissions, with mission.sqm)" });
    for (const RpCand &c : rpCandidates(o)) {
        if (c.kind == RK_DUMP) {
            if (dump + c.size > kRpDumpCap) { skipped.push_back({ c.zip, c.size, "over the 256 MB dump cap" }); continue; }
            std::string dst = stage + "\\" + c.zip; for (char &ch : dst) if (ch == '/') ch = '\\';
            rpMkdirs(stage + "\\dumps");
            if (CopyFileA(c.src.c_str(), dst.c_str(), FALSE)) { dump += c.size; files.push_back({ c.zip, c.size, "raw, not masked" }); }
            else skipped.push_back({ c.zip, c.size, "unreadable" });
            continue;
        }
        if (c.kind == RK_MISSION) {
            if (!rpMissionText(c.zip)) { skipped.push_back({ c.zip, c.size, "not a text file" }); continue; }
            if (mission + c.size > kRpMissionCap) { skipped.push_back({ c.zip, c.size, "over the 16 MB mission cap" }); continue; }
            std::string t; bool tr = false;
            if (!rpReadTail(c.src, (size_t)kRpMissionCap, t, tr)) continue;
            mission += c.size;
            put(c.zip, rpText(t, sc), "");
            continue;
        }
        if (textFull && !c.must) { skipped.push_back({ c.zip, c.size, "left out: the text cap was reached by newer files" }); continue; }
        std::string raw; bool tr = false;
        if (!rpReadTail(c.src, c.kind == RK_RPT ? 64u * 1024u * 1024u : kRpFileCap * 2, raw, tr)) { skipped.push_back({ c.zip, c.size, "unreadable" }); continue; }
        std::string note, body;
        if (c.kind == RK_RPT) { size_t om = 0; body = rpTrimRpt(raw, om); note = "trimmed, " + std::to_string(om) + " lines omitted"; }
        else if (c.kind == RK_TAIL) body = rpLastLines(raw, 5000);
        else if (c.kind == RK_HOSTING) body = rpProjectHosting(raw, sc);
        else if (c.kind == RK_INTENT) body = rpProjectIntent(raw, sc);
        else body = raw;
        if (body.size() > kRpFileCap) { body = "[EEM report: only the last " + std::to_string(kRpFileCap) + " bytes were kept]\n" + body.substr(body.size() - kRpFileCap); note += note.empty() ? "end kept" : ", end kept"; }
        std::string t = rpText(body, sc);
        if (!c.must && text + t.size() > kRpTextCap) { textFull = true; skipped.push_back({ c.zip, c.size, "left out: over the 48 MB text cap" }); continue; }
        text += t.size();
        put(c.zip, t, note);
    }
    {
        std::string dl; uint64_t now = rpNowFt(); int nd = 0;
        for (const RpFile &d : rpNewest(la + "\\Arma 3", ".mdmp", ".bidmp", 50)) if (now - d.mtime <= 24ull * 3600ull * 10000000ull) { dl += d.name + "\t" + std::to_string(d.size) + " bytes\n"; nd++; }
        put("crash/dumps.txt", nd ? dl + (o.dumps ? "(included under dumps/)\n" : "(not included: tick \"include crash dumps\" to add them)\n") : std::string("no .mdmp / .bidmp in the last 24 h\n"), "");
    }
    const int counts[10] = { sc.c.secret, sc.c.code, sc.c.bearer, sc.c.userinfo, sc.c.hex, sc.c.user, sc.c.steam, sc.c.ip, sc.c.tunnel, sc.c.omitted };
    {
        std::string red = "EEM redaction report (schema eem-report/2)\n\nApplied to every text file of this archive:\n";
        for (int i = 0; i < 10; i++) red += std::string(" - ") + kRpRules[i][0] + ": " + kRpRules[i][1] + "  (" + std::to_string(counts[i]) + " replaced)\n";
        red += "Never included: passwords, tokens, join codes, the mission and its code (unless \"include the mission\" was ticked), other players' addresses.\n";
        red += o.dumps ? "WARNING: dumps/ holds raw crash dumps. They are NOT redacted and can contain memory (paths, names, tokens).\n" : "Crash dumps are listed by name only; none are included.\n";
        if (o.mission) red += "mission/ holds a copy of the mission folder's text files (ticked by the user), masked like the logs.\n";
        put("REDACTION.txt", red, "");
    }
    if (!skipped.empty()) {
        std::string sk = "EEM report: files left out of this archive (path, source bytes, reason)\n\n";
        for (const RpItem &r : skipped) sk += r.path + "\t" + std::to_string(r.bytes) + "\t" + r.note + "\n";
        put("SKIPPED.txt", sk, "");
    }
    put("README.txt", "This archive was made by EEM \"Report a problem\" (eden).\nmanifest.json says what is in it and which versions were running; REDACTION.txt what was masked.\nRead it with: node tools/report_read.cjs <this zip>\nNothing was uploaded: the file only exists on your disk. Send it to the person who asked for it.\n", "");
    {
        // versions: key=value lines from SQF; game.* go to "game", language to "language", the rest to "eem".
        std::string eemV = std::string("\"extension\":\"") + kExtVersion + "\"", game, lang;
        size_t i = 0;
        while (i < o.versions.size()) {
            size_t nl = o.versions.find('\n', i);
            std::string ln = o.versions.substr(i, (nl == std::string::npos ? o.versions.size() : nl) - i);
            i = nl == std::string::npos ? o.versions.size() : nl + 1;
            size_t eq = ln.find('=');
            if (eq == std::string::npos || eq == 0) continue;
            std::string k = ln.substr(0, eq), v = rpLine(ln.substr(eq + 1), sc);
            if (k.compare(0, 5, "game.") == 0) game += std::string(game.empty() ? "" : ",") + "\"" + jsonEscape(k.substr(5)) + "\":\"" + jsonEscape(v) + "\"";
            else if (k == "language") lang = v;
            else if (k != "extension") eemV += ",\"" + jsonEscape(k) + "\":\"" + jsonEscape(v) + "\"";
        }
        if (game.empty() && !o.armaBuild.empty()) game = "\"build\":\"" + jsonEscape(o.armaBuild) + "\"";
        std::string osv = "\"name\":\"Windows\"";
        { typedef LONG (WINAPI *RtlGetVersionFn)(OSVERSIONINFOEXW *);
          HMODULE nt = GetModuleHandleW(L"ntdll.dll");
          RtlGetVersionFn fn = nt ? (RtlGetVersionFn)GetProcAddress(nt, "RtlGetVersion") : nullptr;
          OSVERSIONINFOEXW ov; ZeroMemory(&ov, sizeof(ov)); ov.dwOSVersionInfoSize = sizeof(ov);
          if (fn && fn(&ov) == 0) osv += ",\"version\":\"" + std::to_string(ov.dwMajorVersion) + "." + std::to_string(ov.dwMinorVersion) + "\",\"build\":\"" + std::to_string(ov.dwBuildNumber) + "\""; }
        osv += ",\"arch\":\"x64\"";
        SYSTEMTIME ut; GetSystemTime(&ut);
        char iso[32]; sprintf_s(iso, "%04d-%02d-%02dT%02d:%02d:%02dZ", ut.wYear, ut.wMonth, ut.wDay, ut.wHour, ut.wMinute, ut.wSecond);
        // Same rule as the app (app-native/src/core/sys.rs utc_offset_min): the standard bias counts
        // outside daylight time too, and an unreadable zone is +00:00 rather than a garbage bias.
        TIME_ZONE_INFORMATION tzi; DWORD tzr = GetTimeZoneInformation(&tzi);
        long bias = (tzr == TIME_ZONE_ID_INVALID) ? 0 : -(tzi.Bias + (tzr == TIME_ZONE_ID_DAYLIGHT ? tzi.DaylightBias : tzi.StandardBias));
        char tz[16]; sprintf_s(tz, "%c%02ld:%02ld", bias < 0 ? '-' : '+', labs(bias) / 60, labs(bias) % 60);
        std::string rc;
        for (int k = 0; k < 10; k++) if (counts[k]) rc += std::string(rc.empty() ? "" : ",") + "\"" + kRpRules[k][0] + "\":" + std::to_string(counts[k]);
        std::string man = std::string("{\"schema\":\"eem-report/2\",\"createdUtc\":\"") + iso + "\",\"tz\":\"" + tz + "\",\"builtBy\":\"eden\",\"eem\":{" + eemV + "},\"game\":{" + game + "},\"os\":{" + osv +
            "},\"language\":\"" + jsonEscape(lang) + "\",\"options\":{\"dumps\":" + (o.dumps ? "true" : "false") + ",\"mission\":" + (o.mission ? "true" : "false") + ",\"perfCapture\":" + (o.perf ? "true" : "false") +
            "},\"eden\":" + (g_rpParts.empty() ? "false" : "true") + ",\"textCapBytes\":" + std::to_string(kRpTextCap) + ",\"files\":[" + rpItems(files) + "],\"skipped\":[" + rpItems(skipped) + "],\"redaction\":{" + rc + "}}\n";
        put("manifest.json", rpText(man, sc), "");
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
    { std::vector<std::string> tops;
      for (const RpItem &f : files) { size_t k = f.path.find('/'); std::string t = k == std::string::npos ? f.path : f.path.substr(0, k); if (std::find(tops.begin(), tops.end(), t) == tops.end()) tops.push_back(t); }
      for (const std::string &t : tops) cmd += " \"" + t + "\""; }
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
    std::vector<RpFile> old = rpNewest(outDir, ".zip", nullptr, 1000);
    for (size_t i = 10; i < old.size(); i++) DeleteFileA(old[i].path.c_str());
    WIN32_FILE_ATTRIBUTE_DATA ad; uint64_t zs = 0;
    if (GetFileAttributesExA(zip.c_str(), GetFileExInfoStandard, &ad)) zs = ((uint64_t)ad.nFileSizeHigh << 32) | ad.nFileSizeLow;
    std::string list;
    for (size_t i = 0; i < files.size() && list.size() < 6000; i++) list += (i ? "," : "") + files[i].path;
    rpSet("done|" + zip + "|" + std::to_string(zs) + "|" + list);
    logLine("INFO", "report built " + zip + " files=" + std::to_string(files.size()) + " skipped=" + std::to_string(skipped.size()));
    g_rpBusy.store(false);
}

static std::string reportStart(const RpOpts &o) {
    bool expected = false;
    if (!g_rpBusy.compare_exchange_strong(expected, true)) return "error:busy";
    rpSet("running");
    std::thread(reportWorker, o).detach();
    return "ok|started";
}
// report.put(name, part): appends one piece of eem/<name>.json (SQF hands large texts over in pieces).
static std::string reportPut(const std::string &name, const std::string &part) {
    if (name != "names" && name != "secrets" && !rpPartOk(name)) return "error:bad-name";
    if (g_rpBusy.load()) return "error:busy";
    std::lock_guard<std::mutex> lk(g_rpMu);
    if (name == "secrets") {
        size_t i = 0;
        while (i < part.size() && g_rpSecrets.size() < 32) {
            size_t nl = part.find('\n', i);
            std::string v = part.substr(i, (nl == std::string::npos ? part.size() : nl) - i);
            i = nl == std::string::npos ? part.size() : nl + 1;
            while (!v.empty() && rpWs(v.back())) v.pop_back();
            if (v.size() >= 4 && v.size() <= 128) g_rpSecrets.push_back(v);
        }
        return "ok|" + std::to_string(g_rpSecrets.size());
    }
    if (name == "names") {
        size_t i = 0;
        while (i < part.size() && g_rpNames.size() < 200) {
            size_t nl = part.find('\n', i);
            std::string v = part.substr(i, (nl == std::string::npos ? part.size() : nl) - i);
            i = nl == std::string::npos ? part.size() : nl + 1;
            while (!v.empty() && rpWs(v.back())) v.pop_back();
            if (v.size() >= 4 && v.size() <= 128) g_rpNames.push_back(v);
        }
        return "ok|" + std::to_string(g_rpNames.size());
    }
    std::string &d = g_rpParts[name];
    if (d.size() + part.size() > 4u * 1024u * 1024u) return "error:too-big";
    d += part;
    return "ok|" + std::to_string(d.size());
}
// "dumps=1;mission=1;perf=1;missionDir=<path>": the 6th argument of report.bundle, the 1st of report.plan.
static void rpParseOpts(const std::string &s, RpOpts &o) {
    size_t i = 0;
    while (i < s.size()) {
        // missionDir is last and takes the rest: a folder name may hold a ';'.
        if (s.compare(i, 11, "missionDir=") == 0) { o.missionDir = s.substr(i + 11); break; }
        size_t e = s.find(';', i);
        std::string kv = s.substr(i, (e == std::string::npos ? s.size() : e) - i);
        i = e == std::string::npos ? s.size() : e + 1;
        size_t eq = kv.find('=');
        if (eq == std::string::npos) continue;
        std::string k = kv.substr(0, eq), v = kv.substr(eq + 1);
        if (k == "dumps") o.dumps = v == "1"; else if (k == "mission") o.mission = v == "1"; else if (k == "perf") o.perf = v == "1"; else if (k == "missionDir") o.missionDir = v;
    }
    while (!o.missionDir.empty() && (o.missionDir.back() == '\\' || o.missionDir.back() == '/')) o.missionDir.pop_back();
    std::string low = lowerA(o.missionDir);
    if (low.size() > 12 && low.compare(low.size() - 11, 11, "mission.sqm") == 0) {
        o.missionDir = o.missionDir.substr(0, o.missionDir.size() - 11);
        while (!o.missionDir.empty() && (o.missionDir.back() == '\\' || o.missionDir.back() == '/')) o.missionDir.pop_back();
    }
}

static std::string reportStatus() { std::lock_guard<std::mutex> lk(g_rpMu); return g_rpState; }
static std::string reportOpen() {
    std::string st = reportStatus();
    std::string zip;
    if (st.compare(0, 5, "done|") == 0) { size_t e = st.find('|', 5); zip = st.substr(5, e == std::string::npos ? std::string::npos : e - 5); }
    // Synchronous on purpose, as export.open: the answer must say whether the folder opened.
    HINSTANCE r;
    // explorer.exe by its full path in the Windows folder, never by bare name: a bare name is looked
    // up in the game's folder and the current directory first, where anything called explorer.exe
    // would run (the app does the same, app-native sys.rs).
    char wind[MAX_PATH] = {0};
    UINT wl = GetSystemWindowsDirectoryA(wind, MAX_PATH);
    std::string explorer = (wl > 0 && wl < MAX_PATH) ? std::string(wind) + "\\explorer.exe" : std::string();
    if (!zip.empty() && fileExists(zip) && !explorer.empty() && fileExists(explorer)) { std::string arg = "/select,\"" + zip + "\""; r = ShellExecuteA(nullptr, "open", explorer.c_str(), arg.c_str(), nullptr, SW_SHOWNORMAL); }
    else { std::string d = rpReportsDir(true); if (d.empty()) return "error:no-localappdata"; r = ShellExecuteA(nullptr, "open", d.c_str(), nullptr, nullptr, SW_SHOWNORMAL); }
    return ((INT_PTR)r > 32) ? "ok" : "error:shell";
}

// The crash marker.
// At the first call the extension writes %LOCALAPPDATA%\EEM\sessions\<pid>.run ("pid", creation time).
// A clean exit (DLL_PROCESS_DETACH) deletes it. At the next start every marker whose process is
// gone (or is a different process reusing the pid) is a session that did not end cleanly: it is
// folded into %LOCALAPPDATA%\EEM\crash-pending.txt, which the dock and the EEM app offer and
// `crash.ack` / the app delete. A crash and a "kill from Task Manager" look the same here.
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

// stats and log.level. Per-function call timings: at most 64 names, so a caller inventing names
// cannot grow the table.
struct CallStat { uint64_t n = 0, us = 0, maxUs = 0; };
static std::mutex g_callMu;
static std::map<std::string, CallStat> g_calls;
static const uint64_t g_t0 = GetTickCount64();
static void callNote(const std::string &fn, uint64_t us) {
    std::lock_guard<std::mutex> lk(g_callMu);
    if (g_calls.size() >= 64 && !g_calls.count(fn)) return;
    CallStat &c = g_calls[fn.size() > 32 ? fn.substr(0, 32) : fn];
    c.n++; c.us += us; if (us > c.maxUs) c.maxUs = us;
}
// stats([reset]) -> one JSON object (docs/dev/diagnostics.md). reset=1 zeroes the maxima and the call
// table after reading, so a reader polling once a minute gets per-window maxima.
static std::string statsJson(bool reset) {
    size_t inN = 0, inB = 0, outN = 0;
    { std::lock_guard<std::mutex> lk(g_mu); inN = g_inbox.size(); inB = g_inboxBytes; outN = g_outbox.size(); }
    auto u = [](std::atomic<uint64_t> &a) { return std::to_string(a.load()); };
    const char *lv[] = { "error", "warn", "info", "debug", "trace" };
    std::string o = "{\"v\":1,\"ext\":\"" + std::string(kExtVersion) + "\",\"uptimeS\":" + std::to_string((GetTickCount64() - g_t0) / 1000) +
        ",\"logLevel\":\"" + lv[(std::max)(0, (std::min)(4, g_logLevel.load()))] + "\",\"ws\":\"" + (g_wsUp.load() ? "up" : (g_run.load() ? "down" : "stopped")) + "\"" +
        ",\"net\":{\"sendN\":" + u(g_st.sendN) + ",\"sendB\":" + u(g_st.sendB) + ",\"recvN\":" + u(g_st.recvN) + ",\"recvB\":" + u(g_st.recvB) + "}" +
        ",\"queues\":{\"inbox\":" + std::to_string(inN) + ",\"inboxB\":" + std::to_string(inB) + ",\"outbox\":" + std::to_string(outN) + "}" +
        ",\"drops\":{\"inbox\":" + u(g_st.dropInbox) + ",\"outbox\":" + u(g_st.dropOutbox) + ",\"stale\":" + u(g_st.dropStale) + ",\"mfile\":" + u(g_st.dropMfile) + ",\"bad\":" + u(g_st.dropBad) + "}" +
        ",\"conn\":{\"connects\":" + u(g_st.connects) + ",\"fails\":" + u(g_st.connFails) + ",\"disconnects\":" + u(g_st.disconnects) + ",\"refusals\":" + u(g_st.refusals) + "}" +
        ",\"sendWait\":{\"n\":" + u(g_st.latN) + ",\"avgUs\":" + std::to_string(g_st.latN.load() ? g_st.latUs.load() / g_st.latN.load() : 0) + ",\"maxUs\":" + u(g_st.latMaxUs) + "}" +
        ",\"hash\":{\"n\":" + u(g_st.hashN) + ",\"us\":" + u(g_st.hashUs) + ",\"bytes\":" + u(g_st.hashB) + ",\"maxUs\":" + u(g_st.hashMaxUs) + "}" +
        ",\"log\":{\"lines\":" + u(g_st.logLines) + ",\"skipped\":" + u(g_st.logSkipped) + "},\"calls\":{";
    {
        std::lock_guard<std::mutex> lk(g_callMu);
        bool first = true;
        for (auto &kv : g_calls) {
            if (o.size() > 9000) break;
            std::string k; for (char ch : kv.first) if (rpAlnum(ch) || ch == '.' || ch == '_') k += ch;
            o += std::string(first ? "" : ",") + "\"" + k + "\":{\"n\":" + std::to_string(kv.second.n) + ",\"avgUs\":" + std::to_string(kv.second.n ? kv.second.us / kv.second.n : 0) + ",\"maxUs\":" + std::to_string(kv.second.maxUs) + "}";
            first = false;
        }
        if (reset) g_calls.clear();
    }
    if (reset) { g_st.latMaxUs.store(0); g_st.hashMaxUs.store(0); }
    return o + "}}";
}
static std::string logLevelSet(const std::string &v) {
    const char *lv[] = { "error", "warn", "info", "debug", "trace" };
    for (int i = 0; i < 5; i++) if (v == lv[i]) { g_logLevel.store(i); logLine("INFO", std::string("log level ") + lv[i]); return lv[i]; }
    return std::string("error:levels are error|warn|info|debug|trace (now ") + lv[(std::max)(0, (std::min)(4, g_logLevel.load()))] + ")";
}

BOOL WINAPI DllMain(HINSTANCE, DWORD reason, LPVOID) {
    // Clean exit: the process (or the loader) unloads the DLL and the marker goes. A crash
    // never gets here, which is the whole signal.
    if (reason == DLL_PROCESS_DETACH) markerClear();
    return TRUE;
}

// ADDONS FROM THE GAME (0.7.x): "Add an addon" in the panel and in the main-menu window.
// An addon is a MOD FOLDER: <folder>\addons\*.pbo, one of them declaring CfgEEMCompat, with an optional
// addon.json at its root. It is exactly what the EEM app imports (app-native/src/core/addon_import.rs and
// compat.rs): the names, caps and checks below are ported from there, so one folder looks the same to both.
// The contract (folder, fields, caps, refusal codes) is written down in docs/dev/mod-compat.md, "Addons
// folder"; change both or neither.
//
// What the game cannot do, and this code does not pretend to: load a PBO it did not start with. Arma reads
// mods from -mod= at start, so every addon added here ends in "restart the game with it in the mod list".
// Nothing in an addon is RUN here either: a PBO is read for its header and one config entry, a zip is
// unpacked after every name in it has been checked, and that is all.
//   addons.dir()        -> %LOCALAPPDATA%\EEM\addons (made on first use) | "error:no-localappdata"
//   addons.open()       -> "ok" | "error:shell" | "error:no-localappdata"   Explorer on that folder
//   addons.check()      -> "ok|started" | "error:busy"   unpacks the .zip files dropped there, then reads every item
//   addons.add(path)    -> "ok|started" | "error:busy" | "error:bad-path"   copies a folder or unpacks a .zip
//                          from a pasted path (Arma has no file picker) into the folder, then checks
//   addons.status()     -> "idle" | "running" | "done|<json>" | "error:<reason>"
//                          json: {"dir","rows":[row...],"more":n,"hasAdd":bool,"add":row}
//                          row: {"folder","from":"folder|zip","ok","new","reason","detail","id","name","version",
//                                "authors":[],"target","workshopId","url","source","role","minEem","code","files",
//                                "bytes","onLine"}
// Refusal codes (row.reason): not-found, not-addon, is-eem, too-large, bad-zip, unsafe-name, exists, link,
// bad-name, io. `code` is true when a PBO holds scripts or a config that starts them: once the game loads
// that mod, the ENGINE runs them, whatever EEM decides. `onLine` is true when this game was started with the
// folder on its -mod= line (a -par file is not read).
// The commands that write or open something are refused while an Eden preview runs (preview.state).

static const uint64_t kAdMaxFiles = 20000;                       // addon_import.rs MAX_FILES
static const uint64_t kAdMaxBytes = 2ull * 1024 * 1024 * 1024;   // addon_import.rs MAX_BYTES
static const uint64_t kAdZipMax = 512ull * 1024 * 1024;          // addon_import.rs MAX_ZIP
static const uint64_t kAdUnpackedMax = 1024ull * 1024 * 1024;    // update.rs MAX_UNPACKED (read_zip)
static const size_t kAdZipEntries = 20000;                       // update.rs MAX_ENTRIES
static const size_t kAdPboHeaderMax = 4u * 1024 * 1024;          // compat.rs PBO_HEADER_MAX
static const uint64_t kAdConfigMax = 16ull * 1024 * 1024;        // compat.rs CONFIG_MAX
static const size_t kAdPboScan = 400;                            // compat.rs: at most 400 PBOs looked at
static const size_t kAdItems = 64;                               // items of the folder read per check

struct AdRow {
    std::string folder, from = "folder", reason, detail, id, name, version, target, workshopId, url, source, role, minEem;
    std::vector<std::string> authors;
    bool ok = false, isNew = false, code = false, onLine = false;
    uint64_t files = 0, bytes = 0;
};
static std::mutex g_adMu;
static std::string g_adState = "idle";        // idle | running | done | error:<reason>
static std::vector<AdRow> g_adRows;
static AdRow g_adAdd;
static bool g_adHasAdd = false;
static std::string g_adDir;
static std::atomic<bool> g_adBusy{false};

static std::wstring adHome() {
    wchar_t b[32768];
    DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", b, 32768);
    std::wstring la;
    if (n > 0 && n < 32768) la.assign(b, n);
    else {
        n = GetEnvironmentVariableW(L"USERPROFILE", b, 32768);
        if (n == 0 || n >= 32768) return L"";
        la = std::wstring(b, n) + L"\\AppData\\Local";
    }
    std::wstring d = la + L"\\EEM";
    CreateDirectoryW(d.c_str(), nullptr);
    d += L"\\addons";
    CreateDirectoryW(d.c_str(), nullptr);
    DWORD a = GetFileAttributesW(d.c_str());
    return (a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY)) ? d : L"";
}
static std::wstring adLower(std::wstring s) { if (!s.empty()) CharLowerBuffW(&s[0], (DWORD)s.size()); return s; }
static bool adIsDir(const std::wstring &p) { DWORD a = GetFileAttributesW(p.c_str()); return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY); }
static bool adIsFile(const std::wstring &p) { DWORD a = GetFileAttributesW(p.c_str()); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }
static std::wstring adBase(const std::wstring &p) { size_t k = p.find_last_of(L"\\/"); return k == std::wstring::npos ? p : p.substr(k + 1); }
static std::wstring adParent(const std::wstring &p) { size_t k = p.find_last_of(L"\\/"); return k == std::wstring::npos ? L"" : p.substr(0, k); }
static std::string adClip(const std::string &s, size_t n) {
    if (s.size() <= n) return s;
    size_t k = n;
    while (k > 0 && (((unsigned char)s[k]) & 0xC0) == 0x80) k--;   // never cut a UTF-8 sequence
    return s.substr(0, k);
}
// Text that ends up in a row: no control characters, bounded.
static std::string adText(const std::string &s, size_t n) {
    std::string o;
    for (char c : s) o += ((unsigned char)c < 0x20) ? ' ' : c;
    return adClip(o, n);
}

// "@Name" from a folder or zip name: letters, digits, `_ - .` only, so it is safe on a -mod= line
// (addon_import.rs folder_name: trim '@', map, 60 characters, trim '.' and '_', "@addon" when empty).
static std::wstring adFolderName(const std::wstring &raw) {
    size_t i = 0;
    while (i < raw.size() && raw[i] == L'@') i++;
    std::wstring s;
    size_t chars = 0;
    for (; i < raw.size() && chars < 60; i++, chars++) {
        wchar_t c = raw[i];
        if (c >= 0xD800 && c < 0xDC00 && i + 1 < raw.size()) i++;   // one character, one '_', as in Rust
        bool keep = (c >= L'0' && c <= L'9') || (c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z') || c == L'_' || c == L'-' || c == L'.';
        s += keep ? c : L'_';
    }
    size_t a = 0, b = s.size();
    while (a < b && (s[a] == L'.' || s[a] == L'_')) a++;
    while (b > a && (s[b - 1] == L'.' || s[b - 1] == L'_')) b--;
    s = s.substr(a, b - a);
    return L"@" + (s.empty() ? std::wstring(L"addon") : s);
}
// A zip entry name that writes exactly the file it names, inside the folder it is written to
// (eem-common names.rs segments, which the app's addon_import.rs uses): at most 1024 bytes, not
// absolute, one trailing '/' for a folder, every segment winSegmentOk. Refused up front as
// unsafe-name, never discovered later as a failed write.
static bool adSegments(const std::string &name, std::vector<std::string> &segs) {
    segs.clear();
    if (name.empty() || name.size() > 1024 || name[0] == '/') return false;
    std::string n = name;
    if (n.back() == '/') n.pop_back();
    size_t i = 0;
    for (;;) {
        size_t k = n.find('/', i);
        std::string s = n.substr(i, k == std::string::npos ? std::string::npos : k - i);
        if (!winSegmentOk(s)) return false;
        segs.push_back(s);
        if (k == std::string::npos) break;
        i = k + 1;
    }
    return true;
}
// The same path once Windows folds case (addons/x.pbo and addons/X.PBO are one file): the
// invariant uppercase of the whole path, "" when it is not UTF-8.
static std::wstring adFolded(const std::string &path) {
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(), (int)path.size(), nullptr, 0);
    if (n <= 0) return std::wstring();
    std::wstring w((size_t)n, L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path.data(), (int)path.size(), &w[0], n);
    int m = LCMapStringEx(LOCALE_NAME_INVARIANT, LCMAP_UPPERCASE, w.c_str(), n, nullptr, 0, nullptr, nullptr, 0);
    if (m <= 0) return w;
    std::wstring u((size_t)m, L'\0');
    LCMapStringEx(LOCALE_NAME_INVARIANT, LCMAP_UPPERCASE, w.c_str(), n, &u[0], m, nullptr, nullptr, 0);
    return u;
}
// A path that can stand on a -mod= line (mods.rs arg_safe).
static bool adArgSafe(const std::string &s) {
    if (s.empty() || s.size() >= 400) return false;
    for (char c : s) if (c == ';' || c == '"' || c == '\r' || c == '\n' || c == '\0' || c == '<' || c == '>' || c == '|' || c == '&' || c == '`' || c == '$') return false;
    return true;
}

static uint32_t adCrc32(const uint8_t *p, size_t n) {
    static uint32_t t[256];
    static bool init = false;
    if (!init) { for (uint32_t i = 0; i < 256; i++) { uint32_t c = i; for (int k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1; t[i] = c; } init = true; }
    uint32_t c = 0xFFFFFFFFu;
    for (size_t i = 0; i < n; i++) c = t[(c ^ p[i]) & 0xFF] ^ (c >> 8);
    return c ^ 0xFFFFFFFFu;
}

// INFLATE (RFC 1951), the canonical-Huffman decoder of zlib's contrib/puff rewritten here: the app uses
// miniz_oxide, the game has no such library and rule 3 allows none. Slow (one bit at a time) but small and
// easy to check; addon zips are a few MB. Every read is bounds-checked, and the output stops at `limit`.
struct AdInf { const uint8_t *in = nullptr; size_t len = 0, pos = 0; uint32_t buf = 0; int cnt = 0; std::string *out = nullptr; size_t limit = 0; bool err = false; };
struct AdHuff { short count[16]; short symbol[288]; };
static int adBits(AdInf &s, int need) {
    uint32_t v = s.buf;
    while (s.cnt < need) {
        if (s.pos >= s.len) { s.err = true; return 0; }
        v |= (uint32_t)s.in[s.pos++] << s.cnt;
        s.cnt += 8;
    }
    s.buf = need >= 32 ? 0 : (v >> need);
    s.cnt -= need;
    return (int)(v & ((need >= 32) ? 0xFFFFFFFFu : ((1u << need) - 1)));
}
static int adDecode(AdInf &s, const AdHuff &h) {
    int code = 0, first = 0, index = 0;
    for (int len = 1; len <= 15; len++) {
        code |= adBits(s, 1);
        if (s.err) return -1;
        int count = h.count[len];
        if (code - count < first) return h.symbol[index + (code - first)];
        index += count; first += count; first <<= 1; code <<= 1;
    }
    return -10;
}
static int adBuild(AdHuff &h, const short *length, int n) {
    for (int l = 0; l <= 15; l++) h.count[l] = 0;
    for (int s = 0; s < n; s++) { if (length[s] < 0 || length[s] > 15) return -1; h.count[length[s]]++; }
    if (h.count[0] == n) return 0;
    int left = 1;
    for (int l = 1; l <= 15; l++) { left <<= 1; left -= h.count[l]; if (left < 0) return left; }
    short offs[16]; offs[1] = 0;
    for (int l = 1; l < 15; l++) offs[l + 1] = (short)(offs[l] + h.count[l]);
    for (int s = 0; s < n; s++) if (length[s] != 0) h.symbol[offs[length[s]]++] = (short)s;
    return left;
}
static bool adCodes(AdInf &s, const AdHuff &lc, const AdHuff &dc) {
    static const short lbase[29] = {3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
    static const short lext[29] = {0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
    static const short dbase[30] = {1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
    static const short dext[30] = {0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
    std::string &o = *s.out;
    for (;;) {
        int sym = adDecode(s, lc);
        if (sym < 0 || s.err) return false;
        if (sym == 256) return true;
        if (sym < 256) {
            if (o.size() >= s.limit) return false;
            o += (char)sym;
            continue;
        }
        sym -= 257;
        if (sym >= 29) return false;
        size_t len = (size_t)lbase[sym] + (size_t)adBits(s, lext[sym]);
        int ds = adDecode(s, dc);
        if (ds < 0 || ds >= 30 || s.err) return false;
        size_t dist = (size_t)dbase[ds] + (size_t)adBits(s, dext[ds]);
        if (s.err || dist > o.size() || o.size() + len > s.limit) return false;
        size_t from = o.size() - dist;
        for (size_t k = 0; k < len; k++) o += o[from + k];   // overlapping copies are the point
    }
}
static bool adInflate(const uint8_t *in, size_t len, size_t limit, std::string &out) {
    AdInf s; s.in = in; s.len = len; s.out = &out; s.limit = limit;
    out.clear();
    out.reserve(limit < (64u << 20) ? limit : (64u << 20));
    int last = 0;
    do {
        last = adBits(s, 1);
        int type = adBits(s, 2);
        if (s.err) return false;
        if (type == 0) {
            s.buf = 0; s.cnt = 0;   // a stored block starts on a byte boundary
            if (s.pos + 4 > s.len) return false;
            unsigned n = s.in[s.pos] | (s.in[s.pos + 1] << 8);
            unsigned nn = s.in[s.pos + 2] | (s.in[s.pos + 3] << 8);
            s.pos += 4;
            if (n != (~nn & 0xFFFF) || s.pos + n > s.len || out.size() + n > limit) return false;
            out.append((const char *)s.in + s.pos, n);
            s.pos += n;
        } else if (type == 1) {
            static AdHuff flc, fdc;
            static bool built = false;
            if (!built) {
                short l[288];
                for (int i = 0; i < 144; i++) l[i] = 8;
                for (int i = 144; i < 256; i++) l[i] = 9;
                for (int i = 256; i < 280; i++) l[i] = 7;
                for (int i = 280; i < 288; i++) l[i] = 8;
                adBuild(flc, l, 288);
                for (int i = 0; i < 30; i++) l[i] = 5;
                adBuild(fdc, l, 30);
                built = true;
            }
            if (!adCodes(s, flc, fdc)) return false;
        } else if (type == 2) {
            static const short order[19] = {16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
            int nlen = adBits(s, 5) + 257, ndist = adBits(s, 5) + 1, ncode = adBits(s, 4) + 4;
            if (s.err || nlen > 286 || ndist > 30) return false;
            short lengths[320];
            for (int i = 0; i < 320; i++) lengths[i] = 0;
            for (int i = 0; i < ncode; i++) lengths[order[i]] = (short)adBits(s, 3);
            if (s.err) return false;
            AdHuff lc, dc;
            if (adBuild(lc, lengths, 19) != 0) return false;
            int idx = 0;
            while (idx < nlen + ndist) {
                int sym = adDecode(s, lc);
                if (sym < 0 || s.err) return false;
                if (sym < 16) { lengths[idx++] = (short)sym; continue; }
                short rep = 0; int n = 0;
                if (sym == 16) { if (idx == 0) return false; rep = lengths[idx - 1]; n = 3 + adBits(s, 2); }
                else if (sym == 17) n = 3 + adBits(s, 3);
                else n = 11 + adBits(s, 7);
                if (s.err || idx + n > nlen + ndist) return false;
                while (n--) lengths[idx++] = rep;
            }
            if (lengths[256] == 0) return false;
            int e = adBuild(lc, lengths, nlen);
            if (e < 0 || (e > 0 && nlen - lc.count[0] != 1)) return false;
            e = adBuild(dc, lengths + nlen, ndist);
            if (e < 0 || (e > 0 && ndist - dc.count[0] != 1)) return false;
            if (!adCodes(s, lc, dc)) return false;
        } else return false;
    } while (!last);
    return true;
}

// Whether a config declares CfgEEMCompat as a whole word, not only CfgEEMCompatOfficial (compat.rs declares).
static bool adDeclares(const std::string &cfg) {
    static const char *pat = "CfgEEMCompat";
    const size_t pl = 12;
    auto ident = [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
    for (size_t i = cfg.find(pat); i != std::string::npos; i = cfg.find(pat, i + 1)) {
        char next = i + pl < cfg.size() ? cfg[i + pl] : '\0';
        if (!ident(next) && (i == 0 || !ident(cfg[i - 1]))) return true;
    }
    return false;
}
// One PBO: does it declare CfgEEMCompat (an uncompressed config.bin / config.cpp, as the app reads it),
// and does it carry scripts (a .sqf / .sqs / .fsm entry, or a config that names CfgFunctions, event
// handlers or CBA's Extended_ init classes)? `code` is a warning for the person, not a gate EEM controls.
struct AdPbo { bool compat = false, code = false; };
static AdPbo adPbo(const std::wstring &file) {
    AdPbo r;
    HANDLE h = CreateFileW(file.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return r;
    LARGE_INTEGER sz; if (!GetFileSizeEx(h, &sz) || sz.QuadPart <= 0) { CloseHandle(h); return r; }
    const size_t cap = (size_t)std::min<long long>(sz.QuadPart, (long long)kAdPboHeaderMax);
    struct E { std::string name; uint32_t packing, size; };
    std::vector<E> ents;
    std::string head;
    size_t p = 0;
    // The header is read in growing pieces (64 KB first, 4 MB at most): most are a few KB, and reading
    // 4 MB of each of 400 PBOs would be 1.6 GB for nothing. 0 parsed, 1 needs more bytes, 2 broken.
    auto parse = [&]() -> int {
        ents.clear(); p = 0;
        auto cstr = [&](std::string &o) -> int { size_t z = head.find('\0', p); if (z == std::string::npos) return 1; o = head.substr(p, z - p); p = z + 1; return 0; };
        auto u32 = [&](uint32_t &v) -> int { if (p + 4 > head.size()) return 1; v = (uint8_t)head[p] | ((uint8_t)head[p + 1] << 8) | ((uint8_t)head[p + 2] << 16) | ((uint32_t)(uint8_t)head[p + 3] << 24); p += 4; return 0; };
        for (;;) {
            std::string name; uint32_t v[5];
            if (cstr(name)) return 1;
            for (int k = 0; k < 5; k++) if (u32(v[k])) return 1;
            if (name.empty()) {
                if (v[0] == 0x56657273u) { std::string kv; for (;;) { if (cstr(kv)) return 1; if (kv.empty()) break; } continue; }
                return 0;
            }
            ents.push_back({name, v[0], v[4]});
            if (ents.size() > 100000) return 2;
        }
    };
    int st = 1;
    for (size_t want = std::min<size_t>(cap, 64 * 1024); st == 1; want = std::min<size_t>(cap, want * 4)) {
        size_t have = head.size();
        head.resize(want);
        DWORD got = 0;
        if (want > have && (!ReadFile(h, &head[have], (DWORD)(want - have), &got, nullptr) || got != want - have)) { CloseHandle(h); return r; }
        st = parse();
        if (st == 1 && want >= cap) st = 2;
    }
    if (st != 0) { CloseHandle(h); return r; }
    uint64_t pos = p;
    bool cfgDone = false;
    for (auto &e : ents) {
        std::string low = lowerA(e.name);
        size_t L = low.size();
        if ((L > 4 && (low.compare(L - 4, 4, ".sqf") == 0 || low.compare(L - 4, 4, ".sqs") == 0 || low.compare(L - 4, 4, ".fsm") == 0)) || (L > 5 && low.compare(L - 5, 5, ".sqfc") == 0)) r.code = true;
        // As in the app: the first uncompressed config.bin / config.cpp under 16 MB decides; a compressed
        // one is skipped, so such a mod is simply not seen as an addon.
        if (!cfgDone && (low == "config.bin" || low == "config.cpp") && e.packing == 0 && (uint64_t)e.size <= kAdConfigMax) {
            cfgDone = true;
            std::string cfg(e.size, '\0');
            LARGE_INTEGER at; at.QuadPart = (long long)pos;
            DWORD g2 = 0;
            if (e.size == 0 || (SetFilePointerEx(h, at, nullptr, FILE_BEGIN) && ReadFile(h, &cfg[0], e.size, &g2, nullptr) && g2 == e.size)) {
                r.compat = adDeclares(cfg);
                if (cfg.find("CfgFunctions") != std::string::npos || cfg.find("EventHandlers") != std::string::npos || cfg.find("Extended_PreInit") != std::string::npos || cfg.find("Extended_PostInit") != std::string::npos) r.code = true;
            }
        }
        pos += e.size;
    }
    CloseHandle(h);
    return r;
}

// Files and bytes under a folder, links not followed; stops counting past the caps.
static void adCount(const std::wstring &dir, uint64_t &files, uint64_t &bytes, int depth) {
    if (depth > 32 || files > kAdMaxFiles || bytes > kAdMaxBytes) return;
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        std::wstring n = fd.cFileName;
        if (n == L"." || n == L"..") continue;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) continue;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) adCount(dir + L"\\" + n, files, bytes, depth + 1);
        else { files++; bytes += ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow; }
    } while (FindNextFileW(h, &fd) && files <= kAdMaxFiles && bytes <= kAdMaxBytes);
    FindClose(h);
}
static bool adReadSmall(const std::wstring &f, size_t cap, std::string &out) {
    HANDLE h = CreateFileW(f.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER sz;
    bool ok = GetFileSizeEx(h, &sz) && sz.QuadPart >= 0 && (uint64_t)sz.QuadPart < cap;
    if (ok) {
        out.assign((size_t)sz.QuadPart, '\0');
        DWORD got = 0;
        ok = sz.QuadPart == 0 || (ReadFile(h, &out[0], (DWORD)sz.QuadPart, &got, nullptr) && got == (DWORD)sz.QuadPart);
    }
    CloseHandle(h);
    if (ok && out.size() >= 3 && (unsigned char)out[0] == 0xEF && (unsigned char)out[1] == 0xBB && (unsigned char)out[2] == 0xBF) out.erase(0, 3);
    return ok;
}
// An https link on one of the allowed hosts (or a subdomain), else "" (compat.rs safe_link).
static std::string adLink(const std::string &u, std::initializer_list<const char *> hosts) {
    if (u.size() > 200 || u.compare(0, 8, "https://") != 0) return "";
    for (char c : u) if ((unsigned char)c <= 0x20 || c == '"' || c == '\\' || c == '<' || c == '>') return "";
    // No userinfo: in https://github.com:x@evil.example/ the host is evil.example, and cutting at ':'
    // read it as github.com. No '@' anywhere, and a ':' after the host only as a port (digits up to
    // the path).
    if (u.find('@') != std::string::npos) return "";
    size_t e = u.find_first_of("/:?#", 8);
    if (e != std::string::npos && u[e] == ':') {
        size_t d = e + 1, q = d;
        while (q < u.size() && u[q] >= '0' && u[q] <= '9') q++;
        if (q == d || q - d > 5 || (q < u.size() && u[q] != '/' && u[q] != '?' && u[q] != '#')) return "";
    }
    std::string host = lowerA(u.substr(8, e == std::string::npos ? std::string::npos : e - 8));
    for (const char *hh : hosts) {
        std::string w = hh;
        if (host == w || (host.size() > w.size() && host.compare(host.size() - w.size() - 1, w.size() + 1, "." + w) == 0)) return u;
    }
    return "";
}
static std::string adDigits(const std::string &s) { for (char c : s) if (c < '0' || c > '9') return ""; return s.size() >= 5 && s.size() <= 20 ? s : ""; }
// Who and what, from addon.json (under 256 KB, needs a name), else meta.cpp, else the folder name (compat.rs
// scan_folder and addon_of).
static void adDetails(const std::wstring &dir, AdRow &r) {
    std::string t;
    Jv j;
    if (adReadSmall(dir + L"\\addon.json", 256 * 1024, t) && jparse(t, j) && j.t == Jv::Obj) {
        std::string name = j.str("name"); if (name.empty()) name = j.str("title");
        if (!name.empty()) {
            r.name = adText(name, 80);
            r.id = adText(j.str("id"), 40);
            r.version = adText(j.str("version"), 20);
            r.target = adText(j.str("target"), 80);
            std::string ws = j.str("workshopId"); if (ws.empty()) ws = j.str("workshop_id");
            r.workshopId = adDigits(ws);
            std::string su = j.str("steamUrl"); if (su.empty()) su = j.str("url");
            r.url = adLink(su, {"steamcommunity.com", "github.com"});
            if (r.url.empty() && !r.workshopId.empty()) r.url = "https://steamcommunity.com/sharedfiles/filedetails/?id=" + r.workshopId;
            r.source = adLink(j.str("source"), {"github.com"});
            std::string role = j.str("role"); r.role = (role == "editor" || role == "content") ? role : "";
            r.minEem = adText(j.str("minEem"), 20);
            const Jv *au = j.get("authors");
            if (au && au->t == Jv::Arr) for (auto &x : au->a) if (x.t == Jv::Str && r.authors.size() < 8) r.authors.push_back(adText(x.s, 60));
            return;
        }
    }
    std::string meta;
    adReadSmall(dir + L"\\meta.cpp", 64 * 1024, meta);
    auto field = [&](const char *key) -> std::string {
        size_t i = 0;
        while (i < meta.size()) {
            size_t e = meta.find('\n', i);
            std::string l = meta.substr(i, e == std::string::npos ? std::string::npos : e - i);
            i = e == std::string::npos ? meta.size() : e + 1;
            size_t a = l.find_first_not_of(" \t\r");
            if (a == std::string::npos || l.compare(a, strlen(key), key) != 0) continue;
            size_t q = l.find_first_not_of(" \t", a + strlen(key));
            if (q == std::string::npos || l[q] != '=') continue;
            std::string v = l.substr(q + 1);
            while (!v.empty() && (v.back() == '\r' || v.back() == ' ' || v.back() == ';' || v.back() == '\t')) v.pop_back();
            while (!v.empty() && (v.front() == ' ' || v.front() == '\t')) v.erase(v.begin());
            if (v.size() >= 2 && v.front() == '"' && v.back() == '"') v = v.substr(1, v.size() - 2);
            return v;
        }
        return "";
    };
    r.name = adText(field("name"), 80);
    r.workshopId = adDigits(field("publishedid"));
    if (!r.workshopId.empty()) r.url = "https://steamcommunity.com/sharedfiles/filedetails/?id=" + r.workshopId;
    if (r.name.empty()) { std::string f = narrow(adBase(dir)); size_t k = 0; while (k < f.size() && f[k] == '@') k++; r.name = adText(f.substr(k), 80); }
}
// Is this folder on the game's own -mod= line? Paths are made absolute against the game's current folder,
// as Arma does; a -par file is not read, so a mod loaded through one is reported as not on the line.
static bool adOnLine(const std::wstring &dir) {
    int n = 0;
    LPWSTR *av = CommandLineToArgvW(GetCommandLineW(), &n);
    if (!av) return false;
    std::wstring want = adLower(dir);
    while (!want.empty() && (want.back() == L'\\' || want.back() == L'/')) want.pop_back();
    bool hit = false;
    for (int i = 1; i < n && !hit; i++) {
        std::wstring a = av[i];
        if (a.size() < 5 || adLower(a.substr(0, 5)) != L"-mod=") continue;
        std::wstring v = a.substr(5);
        size_t s = 0;
        while (s <= v.size() && !hit) {
            size_t e = v.find(L';', s);
            std::wstring one = v.substr(s, e == std::wstring::npos ? std::wstring::npos : e - s);
            while (!one.empty() && (one.front() == L'"' || one.front() == L' ')) one.erase(one.begin());
            while (!one.empty() && (one.back() == L'"' || one.back() == L' ' || one.back() == L'\\' || one.back() == L'/')) one.pop_back();
            if (!one.empty()) {
                wchar_t full[MAX_PATH * 4];
                DWORD k = GetFullPathNameW(one.c_str(), MAX_PATH * 4, full, nullptr);
                if (k > 0 && k < MAX_PATH * 4) {
                    std::wstring f = adLower(std::wstring(full, k));
                    while (!f.empty() && (f.back() == L'\\' || f.back() == L'/')) f.pop_back();
                    if (f == want) hit = true;
                }
            }
            if (e == std::wstring::npos) break;
            s = e + 1;
        }
    }
    LocalFree(av);
    return hit;
}
// One folder, read where it is. `nameRule`: the folder's own name must be fit for a -mod= line (an item of
// the addons folder); a folder about to be copied gets a new name, so the rule is skipped for it.
static AdRow adCheckFolder(const std::wstring &dir, bool nameRule) {
    AdRow r;
    r.folder = adText(narrow(adBase(dir)), 120);
    if (!adIsDir(dir)) { r.reason = "not-found"; return r; }
    if (isReparse(dir)) { r.reason = "link"; r.detail = "a link or junction: it could point anywhere on the disk"; return r; }
    if (nameRule && !adArgSafe(narrow(dir))) { r.reason = "bad-name"; r.detail = "the name or path has a character a -mod= line cannot carry (; \" < > | & ` $)"; return r; }
    adCount(dir, r.files, r.bytes, 0);
    if (r.files > kAdMaxFiles || r.bytes > kAdMaxBytes) { r.reason = "too-large"; r.detail = "over 20000 files or 2 GB"; return r; }
    std::wstring ad = dir + L"\\addons";
    if (isReparse(ad)) { r.reason = "link"; r.detail = "addons is a link or junction"; return r; }
    std::vector<std::wstring> pbos;
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW((ad + L"\\*.pbo").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (fd.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) continue;
            pbos.push_back(fd.cFileName);
        } while (FindNextFileW(h, &fd) && pbos.size() < 100000);
        FindClose(h);
    }
    for (auto &p : pbos) if (adLower(p) == L"eem.pbo") { r.reason = "is-eem"; r.detail = "this is EEM itself, not an addon for it"; return r; }
    bool compat = false;
    for (size_t i = 0; i < pbos.size() && i < kAdPboScan; i++) {
        AdPbo x = adPbo(ad + L"\\" + pbos[i]);
        compat = compat || x.compat;
        r.code = r.code || x.code;
    }
    if (!compat) { r.reason = "not-addon"; r.detail = pbos.empty() ? "no addons\\*.pbo" : "no PBO declares CfgEEMCompat (or its config is compressed)"; return r; }
    adDetails(dir, r);
    r.ok = true;
    return r;
}
static bool adRmTree(const std::wstring &dir, int depth = 0) {
    if (depth > 40) return false;
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            std::wstring n = fd.cFileName;
            if (n == L"." || n == L"..") continue;
            std::wstring p = dir + L"\\" + n;
            // A link is removed, never followed: what it points at is not ours.
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) { if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) RemoveDirectoryW(p.c_str()); else DeleteFileW(p.c_str()); continue; }
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) adRmTree(p, depth + 1);
            else { SetFileAttributesW(p.c_str(), FILE_ATTRIBUTE_NORMAL); DeleteFileW(p.c_str()); }
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    return RemoveDirectoryW(dir.c_str()) != 0;
}
static bool adMkdirs(const std::wstring &d) {
    if (d.empty() || adIsDir(d)) return true;
    std::wstring parent = adParent(d);
    if (!parent.empty() && parent != d && !adMkdirs(parent)) return false;
    return CreateDirectoryW(d.c_str(), nullptr) || GetLastError() == ERROR_ALREADY_EXISTS;
}
static bool adWriteFile(const std::wstring &p, const char *data, size_t n) {
    HANDLE h = CreateFileW(p.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return false;
    size_t done = 0;
    bool ok = true;
    while (ok && done < n) {
        DWORD chunk = (DWORD)std::min<size_t>(n - done, 1u << 30), w = 0;
        ok = WriteFile(h, data + done, chunk, &w, nullptr) && w == chunk;
        done += w;
    }
    CloseHandle(h);
    return ok;
}
static std::wstring adStaging(const std::wstring &root) {
    char hx[16]; sprintf_s(hx, "%08x", xrnd());
    return root + L"\\.import-" + widen(hx);
}
// Copy a folder tree (links skipped, caps counted again while copying: the source may change under us).
static bool adCopyTree(const std::wstring &from, const std::wstring &to, uint64_t &files, uint64_t &bytes, std::string &why, int depth) {
    if (depth > 32) { why = "too-large"; return false; }
    if (!CreateDirectoryW(to.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) { why = "io"; return false; }
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW((from + L"\\*").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) return true;
    bool ok = true;
    do {
        std::wstring n = fd.cFileName;
        if (n == L"." || n == L"..") continue;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) continue;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { ok = adCopyTree(from + L"\\" + n, to + L"\\" + n, files, bytes, why, depth + 1); continue; }
        uint64_t sz = ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
        if (++files > kAdMaxFiles || (bytes += sz) > kAdMaxBytes) { why = "too-large"; ok = false; continue; }
        if (!CopyFileW((from + L"\\" + n).c_str(), (to + L"\\" + n).c_str(), TRUE)) { why = "io"; ok = false; }
    } while (ok && FindNextFileW(h, &fd));
    FindClose(h);
    return ok;
}

// A zip, unpacked into root\<@name>. The mod folder is the shallowest folder holding addons\*.pbo (the zip's
// root itself when it holds addons\ directly); every name is checked before anything is written, and the
// result is checked as an addon before it is moved in. The zip itself is left where it is.
static AdRow adUnzip(const std::wstring &zip, const std::wstring &root) {
    AdRow r;
    r.from = "zip";
    r.folder = adText(narrow(adBase(zip)), 120);
    auto fail = [&](const char *why, const std::string &detail) { r.ok = false; r.reason = why; r.detail = adText(detail, 120); return r; };
    LARGE_INTEGER sz;
    HANDLE h = CreateFileW(zip.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return fail("not-found", "");
    if (!GetFileSizeEx(h, &sz)) { CloseHandle(h); return fail("io", "cannot read its size"); }
    if ((uint64_t)sz.QuadPart > kAdZipMax) { CloseHandle(h); return fail("too-large", "the zip is over 512 MB"); }
    std::string b((size_t)sz.QuadPart, '\0');
    DWORD got = 0;
    size_t done = 0;
    while (done < b.size()) {
        DWORD chunk = (DWORD)std::min<size_t>(b.size() - done, 1u << 28);
        if (!ReadFile(h, &b[done], chunk, &got, nullptr) || got == 0) break;
        done += got;
    }
    CloseHandle(h);
    if (done != b.size()) return fail("io", "cannot read it");
    const uint8_t *u = (const uint8_t *)b.data();
    const size_t N = b.size();
    auto u16 = [&](size_t i, uint32_t &v) { if (i + 2 > N) return false; v = u[i] | (u[i + 1] << 8); return true; };
    auto u32 = [&](size_t i, uint32_t &v) { if (i + 4 > N) return false; v = u[i] | (u[i + 1] << 8) | (u[i + 2] << 16) | ((uint32_t)u[i + 3] << 24); return true; };
    size_t eocd = std::string::npos;
    if (N >= 22) for (size_t i = N - 22 + 1; i-- > (N > 22 + 65535 ? N - 22 - 65535 : 0);) { uint32_t s; if (u32(i, s) && s == 0x06054b50u) { eocd = i; break; } }
    if (eocd == std::string::npos) return fail("bad-zip", "no end record (not a zip, or cut short)");
    uint32_t count, at;
    if (!u16(eocd + 10, count) || !u32(eocd + 16, at)) return fail("bad-zip", "end record");
    if (count == 0xFFFF || at == 0xFFFFFFFFu) return fail("bad-zip", "zip64 is not supported");
    if (count > kAdZipEntries) return fail("too-large", "over 20000 entries");
    struct Ent { std::vector<std::string> segs; uint32_t method, crc, csize, usize, off; bool dir; };
    std::vector<Ent> ents;
    uint64_t total = 0;
    size_t p = at;
    for (uint32_t k = 0; k < count; k++) {
        uint32_t sig, flags, method, crc, cs, us, nl, xl, cl, ext, off;
        if (!u32(p, sig) || sig != 0x02014b50u) return fail("bad-zip", "central directory");
        if (!u16(p + 8, flags) || !u16(p + 10, method) || !u32(p + 16, crc) || !u32(p + 20, cs) || !u32(p + 24, us) || !u16(p + 28, nl) || !u16(p + 30, xl) || !u16(p + 32, cl) || !u32(p + 38, ext) || !u32(p + 42, off)) return fail("bad-zip", "entry");
        if (p + 46 + nl > N) return fail("bad-zip", "name");
        std::string name((const char *)u + p + 46, nl);
        p += 46 + (size_t)nl + xl + cl;
        if (nl > 0 && MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, name.data(), (int)name.size(), nullptr, 0) == 0) return fail("bad-zip", "a name is not UTF-8");
        if (flags & 1) return fail("bad-zip", "encrypted");
        if (cs == 0xFFFFFFFFu || us == 0xFFFFFFFFu || off == 0xFFFFFFFFu) return fail("bad-zip", "zip64 is not supported");
        Ent e; e.method = method; e.crc = crc; e.csize = cs; e.usize = us; e.off = off;
        e.dir = !name.empty() && name.back() == '/';
        if (!adSegments(name, e.segs)) return fail("unsafe-name", name);
        if (((ext >> 16) & 0xF000) == 0xA000) return fail("link", "a link inside the zip: " + name);
        if (!e.dir) {
            if (method != 0 && method != 8) return fail("bad-zip", "compression method " + std::to_string(method) + ": " + name);
            total += us;
            if (total > kAdUnpackedMax) return fail("too-large", "over 1 GB unpacked");
        }
        ents.push_back(std::move(e));
    }
    // Two files Windows sees as one (addons/x.pbo, addons/X.PBO): the second would quietly replace
    // the first, so the zip does not write what it lists. Refused, like a bad name.
    {
        std::set<std::wstring> seen;
        for (auto &e : ents) {
            if (e.dir) continue;
            std::string joined;
            for (size_t q = 0; q < e.segs.size(); q++) { if (q) joined += '/'; joined += e.segs[q]; }
            if (!seen.insert(adFolded(joined)).second) return fail("unsafe-name", joined + " (another entry once case is folded)");
        }
    }
    // The mod folder: the shallowest prefix with .../addons/<x>.pbo.
    std::vector<std::string> base;
    bool found = false;
    for (auto &e : ents) {
        if (e.dir) continue;
        size_t n = e.segs.size();
        if (n < 2) continue;
        std::string a = lowerA(e.segs[n - 2]), f = lowerA(e.segs[n - 1]);
        if (a != "addons" || f.size() < 4 || f.compare(f.size() - 4, 4, ".pbo") != 0) continue;
        if (!found || n - 2 < base.size()) { base.assign(e.segs.begin(), e.segs.end() - 2); found = true; }
    }
    if (!found) return fail("not-addon", "no addons/*.pbo in the zip");
    std::wstring stem = adBase(zip);
    if (stem.size() > 4 && adLower(stem.substr(stem.size() - 4)) == L".zip") stem = stem.substr(0, stem.size() - 4);
    std::wstring name = adFolderName(base.empty() ? stem : widen(base.back()));
    r.folder = narrow(name);
    std::wstring target = root + L"\\" + name;
    if (GetFileAttributesW(target.c_str()) != INVALID_FILE_ATTRIBUTES) return fail("exists", "a folder " + narrow(name) + " is already there");
    std::wstring stage = adStaging(root), dest = stage + L"\\" + name;
    std::string why;
    std::string data;
    for (auto &e : ents) {
        if (e.dir || e.segs.size() <= base.size() || !std::equal(base.begin(), base.end(), e.segs.begin())) continue;
        uint32_t sig, lnl, lxl;
        if (!u32(e.off, sig) || sig != 0x04034b50u || !u16((size_t)e.off + 26, lnl) || !u16((size_t)e.off + 28, lxl)) { why = "local header"; break; }
        size_t start = (size_t)e.off + 30 + lnl + lxl;
        if (start > N || e.csize > N - start) { why = "cut short"; break; }
        if (e.method == 0) data.assign((const char *)u + start, e.csize);
        else if (!adInflate(u + start, e.csize, e.usize, data)) { why = "deflate"; break; }
        if (data.size() != e.usize || adCrc32((const uint8_t *)data.data(), data.size()) != e.crc) { why = "checksum"; break; }
        std::wstring out = dest;
        for (size_t k = base.size(); k < e.segs.size(); k++) out += L"\\" + widen(e.segs[k]);
        if (!adMkdirs(adParent(out)) || !adWriteFile(out, data.data(), data.size())) { why = "io"; break; }
    }
    if (!why.empty()) { adRmTree(stage); return why == "io" ? fail("io", "cannot write the unpacked files") : fail("bad-zip", why); }
    AdRow chk = adCheckFolder(dest, false);
    if (!chk.ok) { adRmTree(stage); chk.from = "zip"; chk.folder = narrow(adBase(zip)); return chk; }
    if (GetFileAttributesW(target.c_str()) != INVALID_FILE_ATTRIBUTES) { adRmTree(stage); return fail("exists", "a folder " + narrow(name) + " is already there"); }
    BOOL moved = MoveFileW(dest.c_str(), target.c_str());
    adRmTree(stage);
    if (!moved) return fail("io", "cannot move the unpacked folder in");
    r = adCheckFolder(target, true);
    r.from = "zip";
    r.isNew = true;
    return r;
}
// "Add from a path": a folder (copied) or a .zip (unpacked). A drive path, as importPath takes.
static AdRow adAddFrom(const std::wstring &src, const std::wstring &root) {
    AdRow r;
    r.folder = adText(narrow(adBase(src)), 120);
    if (GetFileAttributesW(src.c_str()) == INVALID_FILE_ATTRIBUTES) { r.reason = "not-found"; return r; }
    if (adLower(adParent(src)) == adLower(root)) {
        // Already in the folder: nothing to copy, just say what it is.
        r = adIsDir(src) ? adCheckFolder(src, true) : adUnzip(src, root);
        return r;
    }
    if (adIsFile(src)) {
        std::wstring b = adLower(adBase(src));
        if (b.size() > 4 && b.compare(b.size() - 4, 4, L".zip") == 0) return adUnzip(src, root);
        r.reason = "not-addon"; r.detail = "not a folder or a .zip"; return r;
    }
    AdRow chk = adCheckFolder(src, false);
    if (!chk.ok) return chk;
    std::wstring name = adFolderName(adBase(src)), target = root + L"\\" + name;
    if (GetFileAttributesW(target.c_str()) != INVALID_FILE_ATTRIBUTES) { r.folder = narrow(name); r.reason = "exists"; r.detail = "a folder " + narrow(name) + " is already there"; return r; }
    std::wstring stage = adStaging(root), dest = stage + L"\\" + name;
    uint64_t files = 0, bytes = 0;
    std::string why;
    bool ok = CreateDirectoryW(stage.c_str(), nullptr) && adCopyTree(src, dest, files, bytes, why, 0);
    if (ok) {
        AdRow again = adCheckFolder(dest, false);
        if (!again.ok) { adRmTree(stage); return again; }
        ok = MoveFileW(dest.c_str(), target.c_str()) != 0;
        if (!ok) why = "io";
    }
    adRmTree(stage);
    if (!ok) { r.reason = why.empty() ? "io" : why; r.detail = r.reason == "too-large" ? "over 20000 files or 2 GB" : "cannot copy it"; return r; }
    r = adCheckFolder(target, true);
    r.isNew = true;
    return r;
}
static void adSet(const std::string &v) { std::lock_guard<std::mutex> lk(g_adMu); g_adState = v; }
static void adWorkerRun(const std::wstring &addPath) {
    std::wstring root = adHome();
    if (root.empty()) { adSet("error:no-localappdata"); g_adBusy.store(false); return; }
    AdRow add;
    bool hasAdd = !addPath.empty();
    if (hasAdd) add = adAddFrom(addPath, root);
    // Pass 1: the zips dropped in the folder. An unpacked one moves to .zips\ so the next check does not
    // unpack it again; a refused one stays where it is and is listed with its reason.
    std::vector<AdRow> rows;
    std::set<std::string> fresh;
    if (hasAdd && add.ok && add.isNew) fresh.insert(lowerA(add.folder));
    std::vector<std::wstring> zips, dirs;
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW((root + L"\\*").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            std::wstring n = fd.cFileName;
            if (n.empty() || n[0] == L'.') continue;   // ., .., .zips, .import-* (staging, ours and the app's)
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) { if (dirs.size() < kAdItems) dirs.push_back(n); }
            else if (n.size() > 4 && adLower(n.substr(n.size() - 4)) == L".zip" && zips.size() < kAdItems) zips.push_back(n);
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    for (auto &z : zips) {
        AdRow zr = adUnzip(root + L"\\" + z, root);
        if (zr.ok) {
            fresh.insert(lowerA(zr.folder));
            std::wstring keep = root + L"\\.zips";
            CreateDirectoryW(keep.c_str(), nullptr);
            std::wstring dst = keep + L"\\" + z;
            for (int k = 1; GetFileAttributesW(dst.c_str()) != INVALID_FILE_ATTRIBUTES && k < 100; k++) dst = keep + L"\\" + std::to_wstring(k) + L"-" + z;
            if (!MoveFileW((root + L"\\" + z).c_str(), dst.c_str())) logLine("INFO", "addons: unpacked " + narrow(z) + " but could not move it to .zips; the next check will say exists");
            dirs.push_back(widen(zr.folder));
            logLine("INFO", "addons: " + narrow(z) + " unpacked into " + zr.folder);
        } else {
            rows.push_back(zr);
            logLine("INFO", "addons: " + narrow(z) + " refused: " + zr.reason + " " + zr.detail);
        }
    }
    // Pass 2: every folder (the ones just unpacked included, once).
    std::set<std::wstring> seen;
    for (auto &d : dirs) {
        if (!seen.insert(adLower(d)).second) continue;
        AdRow fr = adCheckFolder(root + L"\\" + d, true);
        fr.onLine = fr.ok && adOnLine(root + L"\\" + d);
        if (fresh.count(lowerA(fr.folder))) { fr.isNew = true; if (fr.from == "folder") fr.from = (hasAdd && lowerA(add.folder) == lowerA(fr.folder)) ? add.from : "zip"; }
        rows.push_back(fr);
    }
    std::sort(rows.begin(), rows.end(), [](const AdRow &a, const AdRow &b) { return lowerA(a.name.empty() ? a.folder : a.name) < lowerA(b.name.empty() ? b.folder : b.name); });
    if (hasAdd) add.onLine = add.ok && adOnLine(root + L"\\" + widen(add.folder));
    {
        std::lock_guard<std::mutex> lk(g_adMu);
        g_adRows = rows; g_adAdd = add; g_adHasAdd = hasAdd; g_adDir = narrow(root); g_adState = "done";
    }
    logLine("INFO", "addons: check done, " + std::to_string(rows.size()) + " item(s)" + (hasAdd ? ", add " + add.folder + " " + (add.ok ? "ok" : add.reason) : std::string()));
    g_adBusy.store(false);
}
// A zip is read whole (512 MB at most) and an entry unpacked whole (1 GB at most): on a PC short of
// memory that throws, and an exception leaving a detached thread ends the game. Caught here: the
// read ends as error:io and the busy flag is cleared. A staging folder it leaves (.import-*) is skipped
// by later checks and never deleted by them: the app stages under the same prefix, maybe at that moment.
static void adWorker(std::wstring addPath) {
    try { adWorkerRun(addPath); }
    catch (...) {
        adSet("error:io");
        logLine("WARN", "addons: the check stopped on an exception (out of memory?)");
        g_adBusy.store(false);
    }
}
static std::string adRowJson(const AdRow &r) {
    std::string a = "[";
    for (size_t i = 0; i < r.authors.size(); i++) a += std::string(i ? "," : "") + "\"" + jsonEscape(r.authors[i]) + "\"";
    a += "]";
    auto S = [](const char *k, const std::string &v) { return std::string("\"") + k + "\":\"" + jsonEscape(v) + "\""; };
    auto B = [](const char *k, bool v) { return std::string("\"") + k + "\":" + (v ? "true" : "false"); };
    return "{" + S("folder", r.folder) + "," + S("from", r.from) + "," + B("ok", r.ok) + "," + B("new", r.isNew) + "," + S("reason", r.reason) + "," + S("detail", r.detail) + "," +
        S("id", r.id) + "," + S("name", r.name) + "," + S("version", r.version) + ",\"authors\":" + a + "," + S("target", r.target) + "," + S("workshopId", r.workshopId) + "," +
        S("url", r.url) + "," + S("source", r.source) + "," + S("role", r.role) + "," + S("minEem", r.minEem) + "," + B("code", r.code) + ",\"files\":" + std::to_string(r.files) +
        ",\"bytes\":" + std::to_string(r.bytes) + "," + B("onLine", r.onLine) + "}";
}
// The answer is built at the size of THIS call's buffer: rows that do not fit are counted in "more".
static std::string adStatus(int outputSize) {
    std::lock_guard<std::mutex> lk(g_adMu);
    if (g_adState != "done") return g_adState;
    std::string addJ = g_adHasAdd ? adRowJson(g_adAdd) : std::string("{}");
    std::string head = "done|{\"dir\":\"" + jsonEscape(g_adDir) + "\",\"hasAdd\":" + (g_adHasAdd ? "true" : "false") + ",\"add\":" + addJ + ",\"rows\":[";
    size_t budget = outputSize > 64 ? (size_t)outputSize - 32 : 0;
    std::string rows;
    size_t n = 0;
    for (auto &r : g_adRows) {
        std::string j = adRowJson(r);
        if (head.size() + rows.size() + j.size() + 1 > budget) break;
        rows += (n ? "," : "") + j;
        n++;
    }
    return head + rows + "],\"more\":" + std::to_string(g_adRows.size() - n) + "}";
}
static std::string adStart(const std::wstring &addPath) {
    bool expected = false;
    if (!g_adBusy.compare_exchange_strong(expected, true)) return "error:busy";
    adSet("running");
    std::thread(adWorker, addPath).detach();
    return "ok|started";
}
// A pasted path: quotes and spaces trimmed, a drive path (X:\... or X:/...), 400 characters at most.
static bool adPathArg(const std::string &in, std::wstring &out) {
    std::string f = trimQ(in);
    while (!f.empty() && (f.back() == ' ' || f.back() == '"' || f.back() == '\\' || f.back() == '/')) f.pop_back();
    while (!f.empty() && (f.front() == ' ' || f.front() == '"')) f.erase(f.begin());
    if (f.size() < 4 || f.size() > 400 || !((f[0] >= 'a' && f[0] <= 'z') || (f[0] >= 'A' && f[0] <= 'Z')) || f[1] != ':' || (f[2] != '\\' && f[2] != '/')) return false;
    for (char c : f) if ((unsigned char)c < 0x20) return false;
    out = widen(f);
    for (auto &c : out) if (c == L'/') c = L'\\';
    return true;
}

extern "C" {

__declspec(dllexport) void __stdcall RVExtensionVersion(char *output, int outputSize) {
    markerStart();
    // The engine calls this once, when it loads the DLL: the EEM.exe search starts warming its cache now.
    static std::once_flag warm;
    std::call_once(warm, [] { if (!startPinnedThread(appWarm)) logLine("INFO", "app: cannot start the warm-up thread, the first app.find searches itself"); });
    copyOut(output, outputSize < 32 ? outputSize : 32, kExtVersion);
}

static int dispatchArgs(char *output, int outputSize, const char *function, const char **argv, int argc);
// See preview.state in dispatchArgs.
static std::atomic<bool> g_previewLatch{false};
// Test hooks that hand out secrets (server.token) need EEM_EXT_TEST=1 in the process environment: SQF
// cannot set one, the self-tests can.
static bool extTestHooks() { char b[8] = {0}; return GetEnvironmentVariableA("EEM_EXT_TEST", b, sizeof(b)) > 0 && b[0] == '1'; }
// Every call is timed on the game thread: a slow command is a frame the user waited for.
__declspec(dllexport) int __stdcall RVExtensionArgs(char *output, int outputSize,
        const char *function, const char **argv, int argc) {
    uint64_t t0 = usNow();
    int rc = dispatchArgs(output, outputSize, function, argv, argc);
    callNote(function ? function : "", usNow() - t0);
    return rc;
}
static int dispatchArgs(char *output, int outputSize, const char *function, const char **argv, int argc) {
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
        if (argc < 4) { copyOut(output, outputSize, "usage: connect url sessionId clientId name [hold]"); return 1; }
        { std::string dbg = "connect argv:";
          for (int i = 0; i < argc && i < 3; i++) { dbg += " [" + std::to_string(i) + "]=" + arg(i); }
          logLine("DBG", dbg + " [3]=<name>"); }
        Config c;
        if (!parseUrl(arg(0), c)) { copyOut(output, outputSize, "bad url (want ws://host:port/path or wss://host/path)"); return 2; }
        // Array arguments arrive quoted: untrimmed ids come back quoted from the server and
        // own-op matching breaks (echo loop).
        c.sessionId = trimQ(arg(1)); c.clientId = trimQ(arg(2)); c.name = trimQ(arg(3));
        c.hold = trimQ(arg(4)) == "hold";
        ensureWSA();
        g_run.store(false);
        g_gen.fetch_add(1);
        { std::lock_guard<std::mutex> lk(g_mu);
          g_wsUp.store(false);   // under g_mu, after g_gen: the old worker cannot raise it again
          // The outbox survives a reconnect to the same server. On a switch to another one, everything that
          // waited for the old one (ops, file chunks, a join with its password and identity secret) is
          // dropped (EEM-S23). Frames under 2 s old used to be kept for "the script that is calling
          // connect now", but fn_netConnect sends after connect, never before, and the walk over the
          // candidate addresses (fn_srvReach) moves on after 1.6 s: the kept frame was the join meant
          // for the address before.
          if (!g_cfg.host.empty() && !sameServer(g_cfg, c)) {
              if (!g_outbox.empty()) logLine("DROP", "server changed, " + std::to_string(g_outbox.size()) + " queued frame(s) for the old server dropped");
              g_outbox.clear(); g_outboxT.clear();
          }
          g_cfg = c; g_inbox.clear(); g_inboxBytes = 0; g_ckEnds.clear(); g_ckIdx = 0;
          g_joinFrame.clear(); g_resumeToken.clear(); }
        { std::lock_guard<std::mutex> lk(g_mfQMu); g_mfLocalCodeSid.clear(); g_mfFrames.clear(); g_mfFrameBytes = 0; }   // a new server starts from "no code" (C1)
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
        // valid-looking array, and the client simply knew less than had happened.
        // If this loop looks fussy, that is the bug it is fussy about.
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
        frame = withAdminToken(frame); // "@local" -> this PC's server admin token, never seen by SQF
        if (frame.empty()) { copyOut(output, outputSize, "refused"); return 5; }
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
    if (fn == "seat.url" || fn == "seat.ask") {
        // seat.url(): the address of this connection as it is signed. seat.ask(): "<nonce>|<that address>".
        std::string url;
        { std::lock_guard<std::mutex> lk(g_mu); url = canonUrl(g_cfg); }
        const std::string nonce = fn == "seat.ask" ? randomHex32() : "";
        if (url.empty() || (fn == "seat.ask" && nonce.empty())) { copyOut(output, outputSize, "error:no-address"); return 1; }
        copyOut(output, outputSize, fn == "seat.ask" ? nonce + "|" + url : url);
        return 0;
    }
    if (fn == "seat.check") {
        // seat.check(token, url, sessionId, clientId, nonce, serverNonce, proof): nothing kept, nothing logged.
        copyOut(output, outputSize, seatCheck(trimQ(arg(0)), trimQ(arg(1)), trimQ(arg(2)), trimQ(arg(3)), trimQ(arg(4)), trimQ(arg(5)), trimQ(arg(6))));
        return 0;
    }
    if (fn == "openConsole") {
        copyOut(output, outputSize, openConsole(arg(0)));
        return 0;
    }
    if (fn == "console.passOpen") {
        copyOut(output, outputSize, openPass(arg(0)));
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
    // preview.state(0|1): SQF raises it when an Eden preview starts (fn_previewSave) and lowers it from the
    // Eden frame pump. While it is up, the commands that start programs, open a tunnel or change hosting are
    // refused. A speed bump, not a wall: mission code runs in the same SQF VM as EEM's own and can lower it
    // with the same call (docs/dev/extension.md, "Preview latch"). What keeps other members' code off this
    // PC is the code consent (mfile.allowCode and fn_codeConsent), not this.
    if (fn == "preview.state") {
        std::string v = trimQ(arg(0));
        bool on = (v == "1" || v == "true");
        if (g_previewLatch.exchange(on) != on) logLine("INFO", std::string("preview latch ") + (on ? "up: hosting, tunnel and app commands refused" : "down"));
        copyOut(output, outputSize, on ? "on" : "off");
        return 0;
    }
    // The addons commands write into %LOCALAPPDATA%\EEM\addons or open Explorer: mission code has no business there.
    if (g_previewLatch.load() && (fn == "server.start" || fn == "tunnel.start" || fn == "tunnel.stop" || fn == "hosting.mode" || fn == "app.open" || fn == "addons.open" || fn == "addons.check" || fn == "addons.add")) {
        logLine("INFO", fn + " refused: an Eden preview is running (preview.state)");
        copyOut(output, outputSize, "error:preview");
        return 0;
    }
    // server.token: the admin token is never handed to SQF (fn_localServer); nothing in the addon asks for it,
    // and anything that can call the extension (mission code at preview included) could. Test hook only.
    if (fn == "server.token") {
        if (!extTestHooks()) { logLine("INFO", "server.token refused: the admin token is not given to the game"); copyOut(output, outputSize, "error:refused"); return 0; }
        copyOut(output, outputSize, srvTokenNow()); return 0;
    }
    if (fn == "url.workshop") { copyOut(output, outputSize, openWorkshop(arg(0))); return 0; }
    // Addons from the game (see the block "ADDONS FROM THE GAME" above).
    // Test hook (EEM_EXT_TEST=1 only): the zip reader's verdict on one entry name, "ok" or "unsafe-name".
    // The argument is taken byte for byte (no trimQ: spaces and quotes are what some rows test).
    // extension/addons_selftest.py runs every row of tests/fixtures/entry_names.json through it.
    if (fn == "addons.nameCheck") {
        if (!extTestHooks()) { copyOut(output, outputSize, "error:refused"); return 1; }
        std::vector<std::string> sg;
        copyOut(output, outputSize, adSegments(arg(0), sg) ? "ok" : "unsafe-name");
        return 0;
    }
    if (fn == "addons.dir") { std::wstring d = adHome(); copyOut(output, outputSize, d.empty() ? "error:no-localappdata" : narrow(d)); return 0; }
    if (fn == "addons.open") {
        std::wstring d = adHome();
        if (d.empty()) { copyOut(output, outputSize, "error:no-localappdata"); return 0; }
        // On the game thread, as export.open: the answer says whether Explorer opened (AGENTS.md 4.21).
        HINSTANCE r = ShellExecuteW(nullptr, L"open", d.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        logLine("INFO", std::string("addons: folder opened=") + (((INT_PTR)r > 32) ? "yes" : "no"));
        copyOut(output, outputSize, ((INT_PTR)r > 32) ? "ok" : "error:shell");
        return 0;
    }
    if (fn == "addons.check") { copyOut(output, outputSize, adStart(L"")); return 0; }
    if (fn == "addons.add") {
        std::wstring src;
        if (!adPathArg(rpUnwrap(arg(0)), src)) { copyOut(output, outputSize, "error:bad-path"); return 0; }
        copyOut(output, outputSize, adStart(src));
        return 0;
    }
    if (fn == "addons.status") { copyOut(output, outputSize, adStatus(outputSize)); return 0; }
    if (fn == "app.open") { copyOut(output, outputSize, appOpen()); return 0; }
    if (fn == "app.find") { copyOut(output, outputSize, appFind()); return 0; }
    if (fn == "export.start") { copyOut(output, outputSize, exportStart(arg(0))); return 0; }
    if (fn == "export.status") { copyOut(output, outputSize, exportStatus()); return 0; }
    if (fn == "export.open") { copyOut(output, outputSize, exportOpen()); return 0; }
    if (fn == "export.dir") { copyOut(output, outputSize, exportsDir(true)); return 0; }
    if (fn == "export.nameok") { copyOut(output, outputSize, exportNameOk(arg(0)) ? "yes" : "no"); return 0; }
    if (fn == "import.list") { copyOut(output, outputSize, importList()); return 0; }
    if (fn == "import.inspect") { copyOut(output, outputSize, importInspect(arg(0))); return 0; }
    if (fn == "import.start") { copyOut(output, outputSize, importStart(arg(0))); return 0; }
    if (fn == "import.status") { copyOut(output, outputSize, importStatus()); return 0; }
    if (fn == "import.put") { copyOut(output, outputSize, importPut(arg(0))); return 0; }
    if (fn == "import.cut") { copyOut(output, outputSize, importCut(arg(0))); return 0; }
    if (fn == "export.socket") { copyOut(output, outputSize, exportSocket(arg(0))); return 0; }
    if (fn == "report.bundle") {
        // [dumps, settings, armaBuild, mods, versions(, options)]: options "dumps=1;mission=1;perf=1;missionDir=<path>"
        RpOpts o;
        o.dumps = trimQ(arg(0)) == "1"; o.settings = rpUnwrap(arg(1)); o.armaBuild = trimQ(arg(2)); o.mods = rpUnwrap(arg(3)); o.versions = rpUnwrap(arg(4));
        if (argc > 5) rpParseOpts(rpUnwrap(arg(5)), o);
        copyOut(output, outputSize, reportStart(o));
        return 0;
    }
    if (fn == "report.plan") { RpOpts o; rpParseOpts(rpUnwrap(arg(0)), o); copyOut(output, outputSize, reportPlan(o)); return 0; }
    if (fn == "report.put") { copyOut(output, outputSize, reportPut(trimQ(arg(0)), rpUnwrap(arg(1)))); return 0; }
    if (fn == "report.reset") {
        if (g_rpBusy.load()) { copyOut(output, outputSize, "error:busy"); return 0; }
        { std::lock_guard<std::mutex> lk(g_rpMu); g_rpParts.clear(); g_rpNames.clear(); g_rpSecrets.clear(); }
        copyOut(output, outputSize, "ok"); return 0;
    }
    if (fn == "stats") { copyOut(output, outputSize, statsJson(trimQ(arg(0)) == "1")); return 0; }
    if (fn == "log.level") { copyOut(output, outputSize, logLevelSet(trimQ(arg(0)))); return 0; }
    if (fn == "report.status") { copyOut(output, outputSize, reportStatus()); return 0; }
    if (fn == "report.open") { copyOut(output, outputSize, reportOpen()); return 0; }
    if (fn == "report.dir") { copyOut(output, outputSize, rpReportsDir(true)); return 0; }
    // report.redact(text[, windowsUser[, secrets]]): the scrub of one text with an empty Steam salt (test hook).
    // secrets: known literal secrets, one per line (tests/fixtures/report_secrets.json).
    if (fn == "report.redact") {
        RpScrub sc; sc.user = trimQ(arg(1));
        std::string sec = rpUnwrap(arg(2));
        size_t i = 0;
        while (i < sec.size()) { size_t nl = sec.find('\n', i); std::string v = sec.substr(i, (nl == std::string::npos ? sec.size() : nl) - i); i = nl == std::string::npos ? sec.size() : nl + 1; if (!v.empty()) sc.lits.push_back(v); }
        rpPrepareLits(sc);
        copyOut(output, outputSize, rpText(rpUnwrap(arg(0)), sc)); return 0;
    }
    if (fn == "crash.pending") { copyOut(output, outputSize, crashPending()); return 0; }
    if (fn == "crash.ack") { copyOut(output, outputSize, crashAck()); return 0; }
    if (fn == "server.start") { copyOut(output, outputSize, srvStart(arg(0))); return 0; }
    if (fn == "server.stop") { copyOut(output, outputSize, srvStop()); return 0; }
    if (fn == "server.status") { copyOut(output, outputSize, srvStatus()); return 0; }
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
    // Mission files. None of these touch the disk on the game thread: they queue a command for
    // the mfile thread, or read its copies.
    if (fn == "mfile.bind") {
        // [missionName, worldName, profileName, getMissionPath "", isHost 0|1, sessionName?]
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
    if (fn == "mfile.allowCode") {
        // [0|1, sessionId]: this PC's consent to code files (SQF: fn_codeConsent). 1 holds only for that
        // session id; anything else, or 0, refuses. Default after connect: refused.
        std::string v = trimQ(arg(0)), sid = trimQ(arg(1));
        bool on = (v == "1" || v == "true");
        if (on && (sid.empty() || !charsIn(sid, 64, true, "_-"))) { copyOut(output, outputSize, "error:bad-session"); return 1; }
        { std::lock_guard<std::mutex> lk(g_mfQMu); g_mfLocalCodeSid = on ? sid : std::string(); }
        mfCmd({"allowCode"});
        copyOut(output, outputSize, on ? "on" : "off");
        return 0;
    }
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
        { std::lock_guard<std::mutex> lk(g_mu); g_wsUp.store(false); }   // see connect
        { std::lock_guard<std::mutex> lk(g_mfQMu); g_mfLocalCodeSid.clear(); }
        mfCmd({"reset"});
        copyOut(output, outputSize, "ok");
        return 0;
    }
    copyOut(output, outputSize, "EEM v1: connect|poll|send|resume|seat.ask|seat.url|seat.check|state|instance|intent|openConsole|console.passOpen|server.start|server.stop|server.status|server.token|server.addrs|tunnel.start|tunnel.stop|tunnel.status|hosting.read|hosting.invite|hosting.mode|hosting.session|app.open|app.find|export.start|export.status|export.open|export.dir|report.bundle|report.plan|report.put|report.reset|report.status|report.open|report.dir|stats|log.level|crash.pending|crash.ack|preview.state|mfile.bind|mfile.unbind|mfile.allowCode|mfile.enable|mfile.status|mfile.resolve|mfile.check|mfile.reference|mfile.refinfo|url.workshop|addons.dir|addons.open|addons.check|addons.add|addons.status|disconnect");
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
