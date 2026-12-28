import { createServer } from "node:http";
import { release, proof, existingInstance } from "./upgrade.mjs";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";
import { wizard } from "./wizard.mjs";
import { backend } from "./engine.mjs";
import * as os from "./windows.mjs";
import html from "./index.html";
const host = "127.0.0.1",
  port = 47863,
  origin = "http://" + host + ":" + port;
const token = randomBytes(32).toString("hex"),
  background = process.argv.includes("--background");
const file = join(os.home, "instance");
let switching = false;
let app,
  last = Date.now();
const server = createServer(async (req, res) => {
  res.setHeader("X-Khata-Release", release);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  function send(code, body, type = "text/plain") {
    res.writeHead(code, { "Content-Type": type + "; charset=utf-8" });
    res.end(body);
  }
  if (req.headers.host !== host + ":" + port) return send(403, "Forbidden");
  if (req.method === "GET" && req.url === "/") return send(200, html, "text/html");
  if (req.method === "GET" && /^\/check\/[a-f0-9]{64}$/.test(req.url))
    return send(200, proof(token, req.url));
  if (
    req.method !== "POST" ||
    req.url !== "/api" ||
    req.headers.origin !== origin ||
    req.headers["x-khata"] !== token
  )
    return send(403, "Reopen Khata Connect.");
  try {
    let data = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 16384) throw Error();
    }
    last = Date.now();
    send(200, JSON.stringify(await app.action(JSON.parse(data))), "application/json");
  } catch {
    send(400, "Please refresh and retry.");
  }
});
server.on("error", async (err) => {
  if (background) process.exit(0);
  try {
    if (switching || err.code !== "EADDRINUSE") throw Error("busy");
    const outcome = await existingInstance(os, origin, fs.readFileSync(file, "utf8"));
    if (outcome !== "replace") process.exit(0);
    switching = true;
    server.listen(port, host);
  } catch {
    os.updateError();
    process.exit(1);
  }
});
server.on("listening", () => {
  fs.writeFileSync(file, token, { mode: 0o600 });
  app = wizard(os, backend, switching);
  if (!background) os.open(origin + "/#" + token);
  if (app.view().upgrading && !app.view().fault) app.action({ action: "check" });
  else app.tick();
  setInterval(() => {
    if (!app.view().cfg && !app.view().busy && Date.now() - last > 900000) process.exit(0);
    app.tick();
  }, 60000);
});

server.listen(port, host);
