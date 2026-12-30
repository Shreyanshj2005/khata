# Khata Connect

Standalone connector source for Digital Udhaar Khata. Run `npm ci` at the repo root first. In `desktop/windows`, create an ignored `public.env` with only VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (sb_publishable_...). Never embed an admin or service role key. Run the following commands from this folder. Requires existing Khata business membership, billing functions and setup/04-tally-sync.sql and setup/05-customer-ledgers.sql in the Khata project. Do not run alongside the older scheduled connector.

## Rebuild on Linux x64 with Node 24.24.0

```sh
npm ci
npm pack node-win-x64@24.24.0
tar xzf node-win-x64-24.24.0.tgz
node --test ../check.mjs
node build.mjs
node --test preview.test.mjs upgrade.test.mjs
CHROME=/usr/bin/chromium node smoke.mjs
curl -fLsS https://raw.githubusercontent.com/nodejs/node/v24.24.0/LICENSE -o dist/NOTICE-Node.txt
zip -j Khata-Connect-v1.5.1.zip dist/KhataConnect.exe START-HERE.txt dist/NOTICE-Node.txt dist/Third-party.txt
```

Use a working Chromium executable for CHROME. The smoke test uses separate simulated services and Windows calls, never real credentials. The Linux build embeds a Node SEA resource in the matching Windows runtime. The generated binary is unsigned. Sign with your own trusted code-signing certificate for distribution.

## Windows acceptance

Check upgrading both a running and a closed v1.0, v1.1, v1.2, v1.3, v1.4, v1.4.1, v1.4.2 or v1.5 connection. Confirm that declining leaves the old app running, updating preserves the login and pauses sync, and the next sign-in opens v1.5.1. Test the fallback with an unrecognised listener without allowing any process to close. No native Windows testing is performed by the simulated tests.

On a Windows x64 test PC, use a separate test shop and test company. Confirm discovery, preview, a real customer, one sale and its receipt. Confirm repeated polls do not duplicate records. Check the Desktop and Startup shortcuts and Windows account encryption, restart Windows, verify pause and reconnect, then disconnect and confirm shortcut removal. Test outbound sync only on a test company. WhatsApp requires separate live server and Meta configuration.

The browser is served on 127.0.0.1 port 47863. Use the same Windows profile to reopen the connector. Session persistence uses Windows DPAPI. Saved state is in the user profile under LocalAppData/KhataConnect. Never distribute that directory.
