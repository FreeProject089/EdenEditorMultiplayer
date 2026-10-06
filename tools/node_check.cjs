'use strict';
// Exit 0 when Node is >= 22.18 (the first release that runs .ts files by type stripping
// without a flag), 1 otherwise. Used by the Start *.bat files of a release.
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj > 22 || (maj === 22 && min >= 18)) process.exit(0);
console.error('Node.js 22.18 or newer is required (found ' + process.versions.node + '). Install it from https://nodejs.org');
process.exit(1);
