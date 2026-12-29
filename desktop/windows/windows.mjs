import fs from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
export const home = join(process.env.LOCALAPPDATA, "KhataConnect");
fs.mkdirSync(home, { recursive: true });
const file = join(home, "account.dat"),
  exe = join(home, "KhataConnect.exe");
const system = process.env.SystemRoot;
function ps(command, input = "", timeout = 20000) {
  const r = spawnSync(
    join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop';" + command],
    {
      input,
      windowsHide: true,
      encoding: "utf8",
      timeout,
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
  if (add && resolve(process.execPath).toLowerCase() !== resolve(exe).toLowerCase()) {
    const temp = exe + "." + process.pid + ".tmp";
    try {
      fs.copyFileSync(process.execPath, temp, fs.constants.COPYFILE_EXCL);
      fs.renameSync(temp, exe);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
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

// Only the authenticated legacy connector's exact listener can be retired.
// Never close TallyPrime, a browser, or all matching executable names.
const listener = `
$tcp = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort 47863 -State Listen)
if ($tcp.Count -ne 1) { throw 'Cannot identify the old app' }
$proc = Get-Process -Id $tcp[0].OwningProcess
if ($proc.ProcessName -ne 'KhataConnect' -or $proc.SessionId -ne (Get-Process -Id $PID).SessionId -or [IO.Path]::GetFileName($proc.Path) -ne 'KhataConnect.exe') { throw 'Unexpected process' }
$identity = "$($proc.Id)-$($proc.StartTime.ToUniversalTime().Ticks)"
`;
export function legacyOwner() {
  return ps(listener + "[Console]::Write($identity)").trim();
}
export function closeLegacy(identity) {
  if (!/^\d+-\d+$/.test(identity)) throw Error("Cannot identify the old app");
  ps(
    listener +
      `
if ($identity -ne '${identity}') { throw 'The app changed' }
Stop-Process -InputObject $proc -ErrorAction Stop
if (-not $proc.WaitForExit(5000)) { throw 'Still running' }
`,
  );
}
export function confirmUpdate() {
  return (
    ps(
      `Add-Type -AssemblyName PresentationFramework
$reply=[System.Windows.MessageBox]::Show('Update Khata Connect to v1.4.1? The old connector will pause and close. Your saved shop and login will stay on this PC. Existing automatic shortcuts will use v1.4.1. Sync stays paused for a preview. TallyPrime will stay open.', 'Khata Connect update', 'YesNo','Question','No')
[Console]::Write($reply.ToString())`,
      "",
      180000,
    ).trim() === "Yes"
  );
}
export function updateError() {
  ps(`Add-Type -AssemblyName PresentationFramework
[System.Windows.MessageBox]::Show('Could not safely switch to v1.4.1. Wait for any sync to finish. Pause the old connector, close just KhataConnect.exe in Task Manager and reopen this new file. Leave TallyPrime running.','Khata Connect update')`);
}
