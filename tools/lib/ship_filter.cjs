'use strict';
// What never goes into a release, whatever folder it turns up in: private signing keys, certificate
// bundles and debug symbols. A .pdb next to EEM.exe (a debug build copied by hand into dist/rust)
// once nearly rode along in the installer; a .biprivatekey in the mod folder would hand anyone our
// Workshop signature. Every packager that walks a folder asks this one function, so the list lives here.
//   const ship = require('./lib/ship_filter.cjs');
//   ship.ok('EEM.exe') -> true      ship.ok('EEM.pdb') -> false
const NEVER = /\.(biprivatekey|pfx|p12|pem|pdb)$/i;

/** true when a file of this name may ship (the name alone: a basename or a relative path). */
exports.ok = function ok(name) {
  const base = String(name).split(/[\\/]/).pop();
  return !NEVER.test(base);
};
exports.NEVER = NEVER;
