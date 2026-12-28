import fs from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
export const home = join(process.env.LOCALAPPDATA, "KhataConnect");
fs.mkdirSync(home, { recursive: true });
const file = join(home, "account.dat"),
  exe = join(home, "KhataConnect.exe");
const system = process.env.SystemRoot;
function ps(command, input = "") {
  const r = spawnSync(
    join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop';" + command],
    {
      input,
      windowsHide: true,
      encoding: "utf8",
      timeout: 20000,
      env: { ...process.env, KHATA_TARGET: exe },
    },
  );
  if (r.status !== 0)
    throw Error(
      "Windows could not save the connection or shortcuts. Check permissions with your PC administrator.",
    );
  return r.stdout;
}
function crypt(value, decode) {
  const result = ps(
    `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${decode ? "Unprotect" : "Protect"}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`,
    Buffer.from(value).toString("base64"),
  );
  if (!result) throw Error("Windows protection unavailable.");
  return Buffer.from(result, "base64");
}
export function load() {
  return fs.existsSync(file) ? JSON.parse(crypt(fs.readFileSync(file), true).toString()) : {};
}
export function save(state) {
  fs.writeFileSync(file + ".tmp", crypt(JSON.stringify(state), false));
  fs.renameSync(file + ".tmp", file);
}
export function shortcuts(add) {
  if (add && resolve(process.execPath).toLowerCase() !== resolve(exe).toLowerCase())
    fs.copyFileSync(process.execPath, exe);
  ps(`$w=New-Object -ComObject WScript.Shell
foreach($folder in @('DesktopDirectory','Startup')){
$p=Join-Path ([Environment]::GetFolderPath($folder)) 'Khata Connect.lnk'
$s=$w.CreateShortcut($p)
if((Test-Path -LiteralPath $p) -and $s.TargetPath -ne $env:KHATA_TARGET){throw 'Shortcut already exists'}
${
  add
    ? `$s.TargetPath=$env:KHATA_TARGET
$s.Arguments=if($folder -eq 'Startup'){'--background'}else{''}
$s.Save()`
    : `if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p}`
}
}`);
}
export function forget() {
  for (const p of [file, file + ".tmp"]) fs.rmSync(p, { force: true });
}
export function open(url) {
  ps("Start-Process -FilePath ([Console]::In.ReadToEnd())", url);
}
export function alertUser() {
  ps(
    "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('Cannot start Khata Connect. Check whether another copy is open or port 47863 is in use.','Khata Connect')",
  );
}
