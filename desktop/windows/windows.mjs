import fs from "node:fs";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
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
export function open(url, target) {
  // Pass the fragment on stdin. Never put it in a diagnostic message.
  const params = {
    default: "Start-Process -FilePath $url",
    edge: String.raw`$rel='Microsoft\Edge\Application\msedge.exe'`,
    chrome: String.raw`$rel='Google\Chrome\Application\chrome.exe'`,
  };
  if (!Object.hasOwn(params, target)) throw Error("Unknown browser");
  const start =
    target === "default"
      ? ""
      : `
$paths = @($env:ProgramFiles, \${env:ProgramFiles(x86)}) | Where-Object { $_ }
foreach ($dir in $paths) {
  $browser = Join-Path $dir $rel
  if (Test-Path -LiteralPath $browser -PathType Leaf) {
    Start-Process -FilePath $browser -ArgumentList @('--new-window', $url)
    exit 0
  }
}
throw 'Browser unavailable'`;
  ps("$url=[Console]::In.ReadToEnd();" + params[target] + start, url, 9000);
}
export function showProgress() {
  // An advisory window only. Do not block the handoff while it is visible.
  try {
    const ui = spawn(
      join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(New-Object -ComObject WScript.Shell).Popup('Waiting for the current check to finish. Keep Tally open. Khata Connect will open a browser window for preview.',6,'Khata Connect is updating',4160) | Out-Null",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    ui.on("error", () => {});
    ui.unref();
  } catch {
    // An unavailable notification must not abort an otherwise safe update.
  }
}
export function browserError() {
  notice("B1");
}
export function notice(code) {
  const message = {
    B1: "The browser did not confirm opening. Start Edge or Chrome, then double-click the same KhataConnect.exe once. Keep Tally open.",
    B2: "Could not open the browser. Check your Windows default browser and reopen Khata Connect.",
    S1: "Windows could not start your saved shop. Use the same Windows account and check that LocalAppData is writable. Do not delete the saved files.",
    U1: "Could not complete the update. Leave Tally open. If Khata Connect is still running, pause sync and wait for the current check to finish. Try the new file again. Do not disconnect.",
  }[code];
  if (!message) return;
  const command = `(New-Object -ComObject WScript.Shell).Popup('${message}',120,'Khata Connect v1.5.1 - ${code}',4144) | Out-Null`;
  const fallback = () => {
    try {
      const path = join(home, "Startup-help.txt");
      fs.writeFileSync(path, "Khata Connect v1.5.1 - " + code + "\r\n" + message);
      const help = spawn(join(system, "System32", "notepad.exe"), [path], { stdio: "ignore" });
      help.on("error", () => {});
      help.unref();
    } catch {
      /* The Windows profile may be unavailable. */
    }
  };
  try {
    if (code.startsWith("B")) {
      const dialog = spawn(
        join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        ["-NoProfile", "-NonInteractive", "-Command", command],
        { windowsHide: true, stdio: "ignore" },
      );
      dialog.on("error", fallback);
      dialog.on("exit", (status) => {
        if (status !== 0) fallback();
      });
      dialog.unref();
    } else ps(command, "", 125000);
  } catch {
    fallback();
  }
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
$reply=[System.Windows.MessageBox]::Show('Update Khata Connect to v1.5.1? The old connector will pause and close. Your saved shop and login will stay on this PC. Existing automatic shortcuts will use v1.5.1. Sync stays paused for a preview. TallyPrime will stay open.', 'Khata Connect update', 'YesNo','Question','No')
[Console]::Write($reply.ToString())`,
      "",
      180000,
    ).trim() === "Yes"
  );
}
