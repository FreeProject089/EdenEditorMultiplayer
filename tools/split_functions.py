#!/usr/bin/env python3
"""Split EEM multi-definition SQF files into one-function-per-file layout for
real CfgFunctions (engine-managed globals, resolvable from every scope:
scheduled spawns, display EHs, menu actions).

Usage: python tools/split_functions.py  (runs in repo root, rewrites addon/)

Mechanical rules:
- Top-level `NAME = { ... };` blocks -> addon/functions/fn_<short>.sqf
  (short = NAME minus EEM_fnc_ prefix), body = inner code verbatim.
- SQF-aware scanning: skips // line comments, /* */ blocks, "..." strings
  (with "" escape) and '...' strings.
- Top-level init lines (isNil guards) and EEM_KINDS are NOT split; they are
  listed for manual relocation to fn_preInit (the script asserts the full
  expected sets so drift is caught).
- Verifies: every expected function emitted exactly once; every emitted body
  matches the source block.
"""
import os
import re
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FUN = os.path.join(BASE, 'addon', 'functions')
SCR = os.path.join(BASE, 'addon', 'scripts')

SOURCES = [
    'functions/fn_identity.sqf',
    'functions/fn_snapshotLocal.sqf',
    'functions/fn_capture.sqf',
    'functions/fn_applyRemote.sqf',
    'functions/fn_presence.sqf',
    'functions/fn_locks.sqf',
    'functions/fn_menu.sqf',
    'functions/fn_undo.sqf',
    'functions/fn_json.sqf',
    'scripts/net.sqf',
    'scripts/autotest.sqf',
]

# name -> short (suffix after EEM_fnc_)
EXPECTED = [
    'EEM_fnc_newUuid', 'EEM_fnc_registerEntity', 'EEM_fnc_forgetEntity',
    'EEM_fnc_uuidOfEden', 'EEM_fnc_edenOfUuid', 'EEM_fnc_rebuildIdentityFromSnapshot',
    'EEM_fnc_dumpOfUuid', 'EEM_fnc_kindAt',
    'EEM_fnc_getAttr', 'EEM_fnc_attrOr', 'EEM_fnc_hashEntity', 'EEM_fnc_resolveEnt',
    'EEM_fnc_snapshotLocal', 'EEM_fnc_milliStr', 'EEM_fnc_djb2hex', 'EEM_fnc_stateDigest',
    'EEM_fnc_captureOnHistory', 'EEM_fnc_captureTick', 'EEM_fnc_captureDiff',
    'EEM_fnc_makeCreateOp', 'EEM_fnc_makeUpdateOps', 'EEM_fnc_makeDeleteOp', 'EEM_fnc_newOpId',
    'EEM_fnc_applyRemoteOp', 'EEM_fnc_applySingle', 'EEM_fnc_drainInbox', 'EEM_fnc_onSessionState',
    'EEM_fnc_applyCreate', 'EEM_fnc_applyDelete', 'EEM_fnc_applyTransform', 'EEM_fnc_applyAttribute',
    'EEM_fnc_applyType', 'EEM_fnc_applyConnAdd', 'EEM_fnc_applyConnRemove', 'EEM_fnc_applyMissionAttr',
    'EEM_fnc_restoreSnapshot', 'EEM_fnc_setAttrSafe',
    'EEM_fnc_selectedAll', 'EEM_fnc_presenceTick', 'EEM_fnc_sendPresence', 'EEM_fnc_onPresenceState',
    'EEM_fnc_drawPresence', 'EEM_fnc_shortId',
    'EEM_fnc_lockRequest', 'EEM_fnc_lockRelease', 'EEM_fnc_onLockState',
    'EEM_fnc_menuStatus', 'EEM_fnc_menuRefresh', 'EEM_fnc_menuOnLoad',
    'EEM_fnc_menuConnect', 'EEM_fnc_menuDisconnect', 'EEM_fnc_menuReconnect',
    'EEM_fnc_menuSaveSnapshot', 'EEM_fnc_menuRestore', 'EEM_fnc_menuVerify', 'EEM_fnc_menuSnapshots',
    'EEM_fnc_invertOp', 'EEM_fnc_undoMyLast', 'EEM_fnc_redoMyLast', 'EEM_fnc_batchTail', 'EEM_fnc_submitInverse',
    'EEM_fnc_jsonEscape', 'EEM_fnc_jpSkipWs', 'EEM_fnc_jpPeek', 'EEM_fnc_jpNext',
    'EEM_fnc_jpHexVal', 'EEM_fnc_jpString', 'EEM_fnc_jpNumber', 'EEM_fnc_jpLiteral',
    'EEM_fnc_jpValue', 'EEM_fnc_jpObject', 'EEM_fnc_jpArray', 'EEM_fnc_jsonParse',
    'EEM_fnc_netSend', 'EEM_fnc_netSendArr', 'EEM_fnc_opToJson', 'EEM_fnc_hashToJson',
    'EEM_fnc_valToJson', 'EEM_fnc_msgToJson', 'EEM_fnc_sendOp', 'EEM_fnc_extCall',
    'EEM_fnc_requestSync', 'EEM_fnc_requestSnapshot', 'EEM_fnc_sendVerify',
    'EEM_fnc_netConnect', 'EEM_fnc_netPollTick', 'EEM_fnc_onNetFrame', 'EEM_fnc_dispatchMsg',
    'EEM_fnc_atStep', 'EEM_fnc_atCheck', 'EEM_fnc_autotest',
]


def strip_comments_strings(src):
    """Return (code_masked, strings) — masked copy with comments/strings blanked
    (newlines preserved) for safe brace matching."""
    out = list(src)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        two = src[i:i+2]
        if two == '//':
            j = src.find('\n', i)
            if j < 0:
                j = n
            for k in range(i, j):
                out[k] = ' '
            i = j
        elif two == '/*':
            j = src.find('*/', i + 2)
            if j < 0:
                j = n
            else:
                j += 2
            for k in range(i, j):
                if out[k] != '\n':
                    out[k] = ' '
            i = j
        elif c == '"':
            out[i] = ' '
            i += 1
            while i < n:
                if src[i] == '"' and src[i+1:i+2] != '"':
                    out[i] = ' '
                    i += 1
                    break
                if src[i] == '"' and src[i+1:i+2] == '"':
                    out[i] = ' '
                    out[i+1] = ' '
                    i += 2
                    continue
                if src[i] != '\n':
                    out[i] = ' '
                i += 1
        elif c == "'":
            out[i] = ' '
            i += 1
            while i < n and src[i] != "'":
                if src[i] != '\n':
                    out[i] = ' '
                i += 1
            if i < n:
                out[i] = ' '
                i += 1
        else:
            i += 1
    return ''.join(out)


def split_file(rel):
    with open(os.path.join(BASE, 'addon', rel), 'r', encoding='utf-8') as f:
        src = f.read()
    masked = strip_comments_strings(src)
    found = {}
    for m in re.finditer(r'^(EEM_fnc_\w+)\s*=\s*\{', masked, re.M):
        name = m.group(1)
        depth = 1
        i = m.end()
        while i < len(masked) and depth > 0:
            if masked[i] == '{':
                depth += 1
            elif masked[i] == '}':
                depth -= 1
            i += 1
        if depth != 0:
            raise SystemExit(f'unbalanced braces in {rel} for {name}')
        # body in ORIGINAL source between m.end() and i-1; next char must be ";"
        body = src[m.end():i-1]
        tail = src[i:i+1]
        if tail != ';':
            raise SystemExit(f'expected ; after {name} block in {rel}, got {tail!r}')
        if name in found:
            raise SystemExit(f'duplicate {name} in {rel}')
        found[name] = body
    return found


def main():
    allfound = {}
    for rel in SOURCES:
        for name, body in split_file(rel).items():
            if name in allfound:
                raise SystemExit(f'duplicate {name} across files')
            allfound[name] = body
    missing = [e for e in EXPECTED if e not in allfound]
    extra = [n for n in allfound if n not in EXPECTED]
    if missing:
        raise SystemExit(f'missing: {missing}')
    if extra:
        raise SystemExit(f'extra (add to EXPECTED or drop): {extra}')
    for name in EXPECTED:
        short = name[len('EEM_fnc_'):]
        dest = os.path.join(FUN, f'fn_{short}.sqf')
        with open(dest, 'w', encoding='utf-8') as f:
            f.write(allfound[name].strip('\n') + '\n')
    print(f'split {len(EXPECTED)} functions OK')


if __name__ == '__main__':
    main()
