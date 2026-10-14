// MSI custom action (JScript): finds the Arma 3 folder, sets ARMADIR and INSTALLMOD=1. See eem.wxs.
var sh = new ActiveXObject("WScript.Shell");
var fso = new ActiveXObject("Scripting.FileSystemObject");
function reg(k) { try { return sh.RegRead(k); } catch (e) { return ""; } }
function slash(p) { p = String(p).replace(/\//g, "\\"); return p.charAt(p.length - 1) == "\\" ? p : p + "\\"; }
function good(p) { return p && fso.FileExists(slash(p) + "arma3_x64.exe"); }
function lib(root) { var p = slash(root) + "steamapps\\common\\Arma 3"; return good(p) ? slash(p) : ""; }
function find() {
  var r = reg("HKLM\\SOFTWARE\\WOW6432Node\\Bohemia Interactive\\Arma 3\\main");
  if (good(r)) return slash(r);
  var steam = reg("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam\\InstallPath");
  if (!steam) steam = reg("HKCU\\Software\\Valve\\Steam\\SteamPath");
  if (!steam) return "";
  var f = lib(steam); if (f) return f;
  var vdf = slash(steam) + "steamapps\\libraryfolders.vdf";
  if (!fso.FileExists(vdf)) return "";
  var ts = fso.OpenTextFile(vdf, 1);
  var text = ts.ReadAll(); ts.Close();
  var re = /"path"\s+"([^"]+)"/g, m;
  while ((m = re.exec(text)) !== null) { f = lib(m[1].replace(/\\\\/g, "\\")); if (f) return f; }
  return "";
}
var given = Session.Property("ARMADIR");
if (given) { if (good(given)) Session.Property("INSTALLMOD") = "1"; }
else { var found = find(); if (found) { Session.Property("ARMADIR") = found; Session.Property("INSTALLMOD") = "1"; } }
    
