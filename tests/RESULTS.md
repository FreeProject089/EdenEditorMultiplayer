# EEM Test Results (generated)

Date (UTC): 2026-09-27T07:42:23.490Z
Server: real server/src over real WebSockets, port 62280
SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)

- [PASS] sync.test.js (168 ms): sync: create/move/rotate/attribute/delete + late-join convergence OK
- [FAIL] echo_loop.test.js (5233 ms): 
- [PASS] reconnect.test.js (283 ms): reconnect: stale-since catch-up + sync.request OK
- [PASS] conflicts.test.js (187 ms): conflicts: LWW + delete-wins + attr/transform merge OK
- [FAIL] snapshot.test.js (5030 ms): 
- [FAIL] maintenance.test.js (5041 ms): 

## Failures

### echo_loop.test.js
```
Error: timeout waiting for kind=op.ack
    at WsClient.nextKind (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\helpers.js:121:11)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async Object.test (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\echo_loop.test.js:35:15)
    at async main (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\run.js:24:19)
```
### snapshot.test.js
```
Error: timeout waiting for kind=snapshot.state
    at WsClient.nextKind (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\helpers.js:121:11)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async Object.test (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\snapshot.test.js:34:16)
    at async main (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\run.js:24:19)
```
### maintenance.test.js
```
Error: timeout waiting for kind=snapshot.saved
    at WsClient.nextKind (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\helpers.js:121:11)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async Object.test (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\maintenance.test.js:22:17)
    at async main (C:\Users\FreeProject\Downloads\other\temp\EEM\tests\run.js:24:19)
```

RESULT: 3 failing