// EEM transport extension v1 — Windows 64-bit, zero dependencies.
// Implements extension/EEM_EXTENSION_SPEC.md (array-args callExtension):
//   connect(url, sessionId, clientId, name) -> "ok"
//   poll(timeoutMs)                         -> JSON array of inbound frames ("[]" empty)
//   send(jsonFrame)                         -> "ok" (queued, non-blocking)
//   disconnect()                            -> "ok"
// Wire: RFC6455 WebSocket text frames (server speaks docs/PROTOCOL.md JSON).
// Traffic log: %TEMP%\EEM_traffic.log (SEND/RECV/INFO lines) for verification.
//
// Build (VS2022 x64 Native Tools prompt):
//   cl /nologo /LD /EHsc /O2 /std:c++17 eem_extension.cpp ws2_32.lib /FeEEM_x64.dll
// Deploy: copy EEM_x64.dll next to arma3_x64.exe (game root, NOT inside @mod).

#define _WINSOCK_DEPRECATED_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winsock2.h>
#include <ws2tcpip.h>

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#pragma comment(lib, "ws2_32.lib")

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
    std::string sessionId, clientId, name;
};

static std::mutex g_mu;
static Config g_cfg;
static std::deque<std::string> g_inbox;   // server -> SQF (JSON object strings)
static std::deque<std::string> g_outbox;  // SQF -> server
static std::atomic<bool> g_run{false};
static std::atomic<bool> g_workerAlive{false};
static std::atomic<bool> g_wsa{false};

static void pushInbox(const std::string &s) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (g_inbox.size() < 2000) g_inbox.push_back(s);
}
static void pushOutbox(const std::string &s) {
    std::lock_guard<std::mutex> lk(g_mu);
    if (g_outbox.size() < 1000) g_outbox.push_back(s);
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
    const std::string pre = "ws://";
    if (url.compare(0, pre.size(), pre) != 0) return false;
    std::string rest = url.substr(pre.size());
    size_t slash = rest.find('/');
    std::string hp = (slash == std::string::npos) ? rest : rest.substr(0, slash);
    c.path = (slash == std::string::npos) ? "/" : rest.substr(slash);
    size_t colon = hp.find(':');
    if (colon == std::string::npos) { c.host = hp; c.port = "80"; }
    else { c.host = hp.substr(0, colon); c.port = hp.substr(colon + 1); }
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
            continue;
        }
        if (opcode == 0xA) continue;                  // pong
        if (opcode == 0x1 || opcode == 0x0) {
            out += chunk;
            if (h[0] & 0x80) return true;             // FIN
            continue;
        }
        // binary/unknown: skip
    }
}

static void workerMain() {
    g_workerAlive.store(true);
    int backoff = 1;
    while (g_run.load()) {
        Config cfg;
        { std::lock_guard<std::mutex> lk(g_mu); cfg = g_cfg; }
        logLine("INFO", "connecting " + cfg.host + ":" + cfg.port + cfg.path);
        SOCKET s = INVALID_SOCKET;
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
            logLine("INFO", "tcp connect failed, retry");
            for (int i = 0; i < backoff * 4 && g_run.load(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(250));
            if (backoff < 15) backoff += 2;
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
        for (int i = 0; i < 16384 && !hdrDone && g_run.load(); i++) {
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
        if (!hsOk) { logLine("INFO", "handshake failed: " + resp.substr(0, 120)); closesocket(s); continue; }
        logLine("INFO", "websocket connected");
        backoff = 1;
        // Join (server replies with session.state)
        std::string join = "{\"v\":1,\"kind\":\"session.join\",\"sessionId\":\"" + jsonEscape(cfg.sessionId) +
            "\",\"clientId\":\"" + jsonEscape(cfg.clientId) + "\",\"name\":\"" + jsonEscape(cfg.name) +
            "\",\"since\":0}";
        wsSendText(s, join);
        logLine("SEND", join);
        auto lastPing = std::chrono::steady_clock::now();
        bool drop = false;
        while (g_run.load() && !drop) {
            // flush outbox
            for (;;) {
                std::string frame;
                { std::lock_guard<std::mutex> lk(g_mu);
                  if (g_outbox.empty()) break;
                  frame = g_outbox.front(); g_outbox.pop_front(); }
                if (!wsSendText(s, frame)) { drop = true; break; }
                logLine("SEND", frame);
            }
            if (drop || !g_run.load()) break;
            if (std::chrono::steady_clock::now() - lastPing > std::chrono::seconds(25)) {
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
            // wait for inbound with short timeout, then loop (flush outbox again)
            fd_set rf; FD_ZERO(&rf); FD_SET(s, &rf);
            timeval tv{0, 200000};
            int r = select(0, &rf, nullptr, nullptr, &tv);
            if (r < 0) break;
            if (r == 0) continue;
            std::string msg;
            if (!wsRecvText(s, msg, g_run)) break;
            pushInbox(msg);
            logLine("RECV", msg);
        }
        closesocket(s);
        logLine("INFO", "disconnected, retry");
        for (int i = 0; i < backoff * 4 && g_run.load(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(250));
        if (backoff < 15) backoff += 2;
    }
    g_workerAlive.store(false);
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

} // namespace eem

using namespace eem;

extern "C" {

__declspec(dllexport) void __stdcall RVExtensionVersion(char *output, int outputSize) {
    copyOut(output, outputSize < 32 ? outputSize : 32, "1.0.0");
}

__declspec(dllexport) int __stdcall RVExtensionArgs(char *output, int outputSize,
        const char *function, const char **argv, int argc) {
    std::string fn = function ? function : "";
    auto arg = [&](int i) -> std::string { return (i < argc && argv[i]) ? argv[i] : ""; };

    if (fn == "connect") {
        if (argc < 4) { copyOut(output, outputSize, "usage: connect url sessionId clientId name"); return 1; }
        { std::string dbg = "connect argv:";
          for (int i = 0; i < argc && i < 6; i++) { dbg += " [" + std::to_string(i) + "]=" + arg(i); }
          logLine("DBG", dbg); }
        Config c;
        if (!parseUrl(arg(0), c)) { copyOut(output, outputSize, "bad url (want ws://host:port/path)"); return 2; }
        // ENGINE-VERIFIED: array-args arrive quoted — trim all identity fields
        // or the server echoes quoted ids and own-op matching breaks (echo loop).
        c.sessionId = trimQ(arg(1)); c.clientId = trimQ(arg(2)); c.name = trimQ(arg(3));
        ensureWSA();
        g_run.store(false);
        for (int i = 0; i < 40 && g_workerAlive.load(); i++) std::this_thread::sleep_for(std::chrono::milliseconds(50));
        { std::lock_guard<std::mutex> lk(g_mu);
          g_cfg = c; g_inbox.clear(); /* keep outbox across reconnects */ }
        g_run.store(true);
        std::thread(workerMain).detach();
        logLine("INFO", std::string("connect ") + arg(0) + " session=" + c.sessionId);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "poll") {
        std::string arr = "[";
        bool first = true;
        size_t bytes = 0;
        { std::lock_guard<std::mutex> lk(g_mu);
          while (!g_inbox.empty() && bytes < 9000) {
              if (!first) arr += ",";
              first = false;
              arr += g_inbox.front();
              bytes += g_inbox.front().size();
              g_inbox.pop_front();
          } }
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
                else if (inner[i] == '\\' && i + 1 < inner.size() && inner[i+1] == '"') { un += '"'; i++; }
                else un += inner[i];
            }
            frame = un;
        }
        pushOutbox(frame);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    if (fn == "disconnect") {
        g_run.store(false);
        copyOut(output, outputSize, "ok");
        return 0;
    }
    copyOut(output, outputSize, "EEM v1: connect|poll|send|disconnect");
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
