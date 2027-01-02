import assert from "node:assert/strict";
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import process from "node:process";
const key = randomBytes(32),
  iv = randomBytes(12),
  cipher = createCipheriv("aes-256-gcm", key, iv);
const encrypted = Buffer.concat([cipher.update("fake"), cipher.final()]);
const account = {
  phone_number_id: "12345",
  encrypted_access_token: encrypted.toString("base64"),
  token_iv: iv.toString("base64"),
  token_auth_tag: cipher.getAuthTag().toString("base64"),
};
const secret = randomBytes(24).toString("hex");
Object.assign(process.env, {
  HOST: "127.0.0.1",
  NITRO_HOST: "127.0.0.1",
  PORT: "39884",
  NITRO_PORT: "39884",
  REMINDER_WORKER: "true",
  SUPABASE_URL: "https://mock.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "service-test",
  META_WEBHOOK_VERIFY_TOKEN: secret,
  META_APP_SECRET: secret,
  REMINDER_CRON_SECRET: secret,
  WHATSAPP_TOKEN_ENCRYPTION_KEY: key.toString("hex"),
});
const original = globalThis.fetch,
  base = "http://127.0.0.1:39884",
  webhook = base + "/api/public/whatsapp/webhook";
let sent, accepted, stored, applied, job;
globalThis.fetch = async (input, opts) => {
  const u = new URL(input.url || input),
    path = u.pathname;
  if (u.origin === base) {
    const r = await original(input, opts);
    job = r.status;
    return r;
  }
  const body = opts?.body ? JSON.parse(opts.body) : null;
  if (u.hostname === "graph.facebook.com") {
    sent = body;
    return Response.json({ messages: [{ id: "wamid.test" }] });
  }
  assert.equal(u.hostname, "mock.invalid");
  if (path.endsWith("/queue_due_whatsapp_reminders")) return Response.json(1);
  if (path.endsWith("/claim_whatsapp_messages"))
    return Response.json([
      {
        id: "m",
        business_id: "s",
        customer_name: "Buyer",
        business_name: "Shop",
        bill_number: "A",
        due_date: "2026-12-23",
        recipient: "919876543210",
        amount_due: 75.25,
        template_name: "khata_payment_reminder",
        template_language: "en_US",
      },
    ]);
  if (path.endsWith("/whatsapp_accounts")) return Response.json([account]);
  if (path.endsWith("/whatsapp_messages")) {
    accepted = body;
    return new Response(null, { status: 204 });
  }
  if (path.endsWith("/apply_whatsapp_status")) {
    applied = body;
    return Response.json(true);
  }
  if (path.endsWith("/whatsapp_webhook_events")) {
    if (opts.method === "POST") stored = { ...body, id: "e", attempts: 0, processed_at: null };
    if (opts.method === "GET") return Response.json(stored ? [stored] : []);
    return new Response(null, { status: 204 });
  }
  throw Error(path);
};
try {
  await import("./start.mjs");
  await new Promise((r) => setTimeout(r, 4250));
  assert.equal(job, 200);
  assert.equal(sent?.template.components[0].parameters[2].text, "75.25");
  assert.equal(accepted?.provider_message_id, "wamid.test");
  assert.equal((await original(base)).status, 200);
  // Public business details must be readable without authentication or client-side JS.
  const shop = await original(base + "/sandeep-traders", { redirect: "manual" });
  assert.equal(shop.status, 200);
  const html = (await shop.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  assert.match(html, /<h1[^>]*>Sandeep Traders<\/h1>/);
  assert.ok(html.includes("M/S Shri Gokul Traders"));
  assert.ok(html.includes("438, Shahganj, Sultanpur, Uttar Pradesh 228001"));
  assert.ok(html.includes('href="https://wa.me/918318567681"'));
  assert.ok(html.includes('href="tel:+918318567681"'));
  assert.doesNotMatch(html, /Sign in to your khata|<input[^>]+type="password"/i);
  assert.equal(
    (await original(base + "/api/public/jobs/send-reminders", { method: "POST" })).status,
    401,
  );
  assert.equal(
    await (
      await original(
        webhook + "?hub.mode=subscribe&hub.verify_token=" + secret + "&hub.challenge=abc",
      )
    ).text(),
    "abc",
  );
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          { field: "messages", value: { statuses: [{ id: "wamid.test", status: "delivered" }] } },
        ],
      },
    ],
  });
  assert.equal((await original(webhook, { method: "POST", body })).status, 401);
  const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(
    (
      await original(webhook, {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": signature },
      })
    ).status,
    200,
  );
  assert.equal(applied.p_status, "delivered");
  console.log(
    "Production server, scheduled send, webhook and callback passed with mocked services.",
  );
  process.exit(0);
} catch (e) {
  console.error(e);
  process.exit(1);
}
