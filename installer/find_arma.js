// MSI custom action (JScript): finds the Arma 3 folder, sets ARMADIR and INSTALLMOD=1. See eem.wxs.
var sh = new ActiveXObject("WScript.Shell");
var fso = new ActiveXObject("Scripting.FileSystemObject");
function reg(k) { try { return sh.RegRead(k); } catch (e) { return ""; } }
function slash(p) { p = String(p).replace(/\//g, "\\"); return p.charAt(p.length - 1) == "\\" ? p : p + "\\"; }
function good(p) { return p && fso.FileExists(slash(p) + "arma3_x64.exe"); }
function lib(root) { var p = slash(root) + "steamapps\\common\\Arma 3"; return good(p) ? slash(p) : ""; }
// Bohemia key, Steam (registry + every library in libraryfolders.vdf), then the usual folders on every FIXED drive
// (X:\SteamLibrary, X:\Steam, X:\Program Files (x86)\Steam, X:\Games). Several installs: the first found wins and the
// "Arma 3 folder" dialog lets the user change it (the PowerShell scripts and the launcher show a full list).
function find() {
  var r = reg("HKLM\\SOFTWARE\\WOW6432Node\\Bohemia Interactive\\Arma 3\\main");
  if (good(r)) return slash(r);
  var steam = reg("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam\\InstallPath");
  if (!steam) steam = reg("HKCU\\Software\\Valve\\Steam\\SteamPath");
  var f;
  if (steam) {
    f = lib(steam); if (f) return f;
    var vdf = slash(steam) + "steamapps\\libraryfolders.vdf";
    if (fso.FileExists(vdf)) {
      var ts = fso.OpenTextFile(vdf, 1);
      var text = ts.ReadAll(); ts.Close();
      var re = /"path"\s+"([^"]+)"/g, m;
      while ((m = re.exec(text)) !== null) { f = lib(m[1].replace(/\\\\/g, "\\")); if (f) return f; }
    }
  }
  var subs = ["SteamLibrary\\steamapps\\common\\Arma 3", "Steam\\steamapps\\common\\Arma 3", "Program Files (x86)\\Steam\\steamapps\\common\\Arma 3",
    "Program Files\\Steam\\steamapps\\common\\Arma 3", "Games\\Arma 3", "Arma 3"];
  var t0 = new Date().getTime();
  var en = new Enumerator(fso.Drives);
  for (; !en.atEnd(); en.moveNext()) {
    var d = en.item();
    if (d.DriveType != 2 || !d.IsReady) continue; // 2 = fixed
    for (var i = 0; i < subs.length; i++) {
      if (new Date().getTime() - t0 > 4000) return "";
      var p = slash(d.Path) + subs[i];
      if (good(p)) return slash(p);
    }
  }
  return "";
}
var given = Session.Property("ARMADIR");
if (given) { if (good(given)) Session.Property("INSTALLMOD") = "1"; }
else { var found = find(); if (found) { Session.Property("ARMADIR") = found; Session.Property("INSTALLMOD") = "1"; } }
    
