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
//   server.start([port])                    -> "starting|port|pid" | "already|port|pid" | "error:<reason>"
//                                              runs bin\eem-server.exe as a child (Job Object, killed with the game)
//   server.stop()                           -> "ok" | "not-running"
//   server.status()                         -> "stopped|0|0|no" | "running|port|pid|healthy|starting" | "exited|port|pid|no|code"
//   server.token()                          -> the local admin token (%LOCALAPPDATA%\EEM\local-server.token)
//   server.addrs()                          -> "ip,ip": LAN IPv4 addresses to share
//   app.open()                              -> "app" | "download" | "error:rate-limited"
//                                              starts EEM.exe (mod bin\\, registry InstallDir, %LOCALAPPDATA%\\Programs\\EEM)
//                                              or opens the download page (one constant, kEemDownloadUrl)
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

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "advapi32.lib")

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
        else o += ch;
    }
    return o;
}

static FILE *g_log = nullptr;
static std::mutex g_logMu;
static void logLine(const char *kind, const std::string &msg) {
    std::lock_guard<std::mutex> lk(g_logMu);
    if (!g_log) {
        char tmp[MAX_PATH] = {0};
        GetTempPathA(MAX_PATH, tmp);
        std::string p = std::string(tmp) + "EEM_traffic.log";
        g_log = fopen(p.c_str(), "a");
        if (!g_log) return;
    }
    // One line per frame: strip CR/LF from payload.
    std::string one;
    for (char c : msg) { if (c != '\r' && c != '\n') one += c; }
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
// A frame that asks the server for something and sat in the outbox while it was
// unreachable is STALE: its caller timed out long ago. Replaying it at the next
// reconnect created a session 11 minutes after the click (measured 2026-10-04).
// ui.open/ui.query: 5 s ; session.create/session.join: 10 s.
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
    // ws://host[:port][/path] only in v1. Tolerant: trims wrapping quotes /
    // whitespace (ENGINE-VERIFIED 2026-09-27: array-args arrive decorated).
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

// recv exactly len bytes; aborts when runFlag clears. Returns false on error/stop.
// runFlag: true = keep running (g_run). NOTE: an earlier revision checked
// `if (stopFlag.load()) return false` — inverted semantics that failed every
// receive instantly. The flag means RUN, so absence of it must abort.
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
            // Return (empty out) when no data message is half-received: the caller must
            // get back to its outbox flush. Looping here waited for the NEXT data frame
            // and stalled every outbound frame behind an idle socket (measured
            // 2026-10-06: a session.join queued after our 25 s ping's pong never left).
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
                    "\",\"caps\":[\"frag\"],\"since\":0}";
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
                logLine("SEND", frame);
            }
            if (drop || !live()) break;
            if (!tc && std::chrono::steady_clock::now() - lastPing > std::chrono::seconds(25)) {
                lastPing = std::chrono::steady_clock::now();
                // Masked empty ping (RFC6455 §5.3: client MUST mask; an
                // unmasked ping got this connection killed by the server —
                // ENGINE-VERIFIED 2026-09-27 via 'unmasked-client-frame').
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
                pushInbox(tmsg);
                logLine("RECV", tmsg);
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
            pushInbox(msg);
            logLine("RECV", msg);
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
    // Off the game thread: ShellExecute can stall on a slow default-browser start.
    std::thread([url]() {
        int n = MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, nullptr, 0);
        if (n <= 0) return;
        std::wstring w((size_t)n, L'\0');
        MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, &w[0], n);
        ShellExecuteW(nullptr, L"open", w.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    }).detach();
    return how;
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

static std::string srvStart(const std::string &portArg) {
    std::lock_guard<std::mutex> lk(g_srvMu);
    int port = 8090;
    std::string pa = trimQ(portArg);
    if (!pa.empty()) { if (!validPort(pa)) return "error:bad-port"; port = atoi(pa.c_str()); if (port < 1024) return "error:bad-port"; }
    if (srvAlive()) return "already|" + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid);
    srvClose();
    std::string dir = dllDir();
    if (dir.empty()) return "error:no-dll-dir";
    // Order: the headless server, then the all-in-one app (it holds the server: --eem-server), then
    // an installed app. Only fixed names under the mod's own bin folder / the install folder.
    std::string exe = dir + "\\bin\\eem-server.exe", lead;
    if (!fileExists(exe)) { exe = dir + "\\bin\\EEM.exe"; lead = " --eem-server"; }
    if (!fileExists(exe)) { exe = findInstalledApp(); lead = " --eem-server"; }
    if (!fileExists(exe)) return "error:no-server-binary";
    std::string home = eemHome();
    if (home.empty()) return "error:no-home";
    std::string data = home + "\\local-server";
    CreateDirectoryA(data.c_str(), nullptr);
    std::string tok = srvToken();
    if (tok.empty()) return "error:no-token";
    if (portAnswers(port)) return "error:port-in-use";

    // Job object: killed with the game, whatever way the game ends.
    if (!g_srvJob) {
        g_srvJob = CreateJobObjectW(nullptr, nullptr);
        if (g_srvJob) {
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{};
            li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(g_srvJob, JobObjectExtendedLimitInformation, &li, sizeof(li));
        }
    }
    if (!g_srvJob) return "error:no-job";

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
            if (_wcsnicmp(kv.c_str(), L"EEM_ADMIN_TOKEN=", 16) == 0 || _wcsnicmp(kv.c_str(), L"EEM_PORT=", 9) == 0) continue;
            env += kv; env.push_back(L'\0');
        }
        FreeEnvironmentStringsW(blk);
    }
    env += widen("EEM_ADMIN_TOKEN=" + tok); env.push_back(L'\0');
    env += widen("EEM_PORT=" + std::to_string(port)); env.push_back(L'\0');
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
    return "starting|" + std::to_string(port) + "|" + std::to_string(g_srvPid);
}
static std::string srvStop() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    if (!g_srvProc) return "not-running";
    bool was = srvAlive();
    if (was) { TerminateProcess(g_srvProc, 0); WaitForSingleObject(g_srvProc, 3000); }
    logLine("INFO", "server.stop pid=" + std::to_string(g_srvPid));
    srvClose();
    return was ? "ok" : "not-running";
}
// stopped|0|0|no   running|port|pid|healthy-or-starting   exited|port|pid|no|exitcode
static std::string srvStatus() {
    std::lock_guard<std::mutex> lk(g_srvMu);
    if (!g_srvProc) return "stopped|0|0|no";
    if (!srvAlive()) {
        DWORD code = 0; GetExitCodeProcess(g_srvProc, &code);
        std::string r = "exited|" + std::to_string(g_srvPort) + "|" + std::to_string(g_srvPid) + "|no|" + std::to_string(code);
        srvClose();
        return r;
    }
    bool h = srvHealthy(g_srvPort);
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
    std::string exe;
    std::string dir = dllDir();
    if (!dir.empty() && fileExists(dir + "\\bin\\EEM.exe")) exe = dir + "\\bin\\EEM.exe";
    if (exe.empty()) exe = findInstalledApp();
    char cap[MAX_PATH] = {0};
    bool capture = GetEnvironmentVariableA("EEM_OPEN_CAPTURE", cap, sizeof(cap)) > 0;   // test hook: record, do not launch
    if (capture) {
        FILE *f = nullptr;
        if (fopen_s(&f, cap, "ab") == 0 && f) { fprintf(f, "%s\n", exe.empty() ? "download" : ("app " + exe).c_str()); fclose(f); }
        return exe.empty() ? "download" : "app";
    }
    logLine("INFO", exe.empty() ? std::string("app.open: not installed, opening the download page") : "app.open " + exe);
    if (exe.empty()) {
        std::thread([]() { ShellExecuteW(nullptr, L"open", kEemDownloadUrl, nullptr, nullptr, SW_SHOWNORMAL); }).detach();
        return "download";
    }
    std::wstring w = widen(exe), wd = widen(exe.substr(0, exe.find_last_of("\\/")));
    std::thread([w, wd]() { ShellExecuteW(nullptr, L"open", w.c_str(), nullptr, wd.c_str(), SW_SHOWNORMAL); }).detach();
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
    copyOut(output, outputSize < 32 ? outputSize : 32, "1.4.0");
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
        // ENGINE-VERIFIED: array-args arrive quoted — trim all identity fields
        // or the server echoes quoted ids and own-op matching breaks (echo loop).
        c.sessionId = trimQ(arg(1)); c.clientId = trimQ(arg(2)); c.name = trimQ(arg(3));
        ensureWSA();
        g_run.store(false);
        g_gen.fetch_add(1);
        g_wsUp.store(false);
        { std::lock_guard<std::mutex> lk(g_mu);
          g_cfg = c; g_inbox.clear(); g_inboxBytes = 0; g_ckEnds.clear(); g_ckIdx = 0;
          g_joinFrame.clear(); g_resumeToken.clear(); /* keep outbox across reconnects */ }
        g_run.store(true);
        { unsigned gen = g_gen.load(); std::thread(workerMain, gen).detach(); }
        logLine("INFO", std::string("connect ") + arg(0) + " session=" + c.sessionId);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "poll") {
        // The output buffer is outputSize bytes INCLUDING the terminator. The old
        // code popped frames while `bytes < 9000` (so the first frame was taken
        // whole however large it was and the last could overshoot), then copyOut
        // cut the joined array at the buffer size: the cut frames were already
        // popped, i.e. lost, and the SQF parser turned the cut JSON into a
        // shorter valid-looking array. Now: a frame is popped only if it FITS,
        // and one that can never fit is handed out in chunks and popped only
        // after its last chunk.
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
        // ENGINE-VERIFIED: Arma marshals string args SQF-literal-style —
        // wrapped in "..." with inner quotes DOUBLED ("{""v"":1}"). Unwrap to
        // raw JSON, otherwise the server rejects every frame (bad-json) and
        // NO Eden submission ever lands. (The return path needs no inverse:
        // output buffers arrive verbatim, proven by live op.decode.)
        std::string frame = arg(0);
        if (frame.size() >= 2 && frame.front() == '"' && frame.back() == '"') {
            std::string un;
            std::string inner = frame.substr(1, frame.size() - 2);
            for (size_t i = 0; i < inner.size(); i++) {
                if (inner[i] == '"' && i + 1 < inner.size() && inner[i+1] == '"') { un += '"'; i++; }
                // Only a doubled quote collapses. A JSON \" arrives as \"" and must come out
                // as \" : the old branch that ate the backslash broke every frame with a
                // quote inside a string (bad-json, 2026-10-20).
                else un += inner[i];
            }
            frame = un;
        }
        if (!g_run.load()) logLine("INFO", "send while the transport is stopped, frame kind=" + frameKind(frame) + " queued (dropped if no connect comes within its age limit)");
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
    if (fn == "app.open") { copyOut(output, outputSize, appOpen()); return 0; }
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
    if (fn == "server.token") { std::string t = srvToken(); copyOut(output, outputSize, t.empty() ? "error:no-token" : t); return 0; }
    if (fn == "server.addrs") { copyOut(output, outputSize, srvAddrs()); return 0; }
    if (fn == "disconnect") {
        g_run.store(false);
        g_gen.fetch_add(1);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    copyOut(output, outputSize, "EEM v1: connect|poll|send|resume|state|instance|intent|openConsole|server.start|server.stop|server.status|server.token|server.addrs|app.open|export.start|export.status|export.open|export.dir|report.bundle|report.status|report.open|report.dir|crash.pending|crash.ack|disconnect");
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
