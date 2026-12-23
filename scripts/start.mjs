import { existsSync } from "node:fs";
import { loadEnvFile, env } from "node:process";
for (const path of [".env.local", ".env"]) if (existsSync(path)) loadEnvFile(path);
await import("../.output/server/index.mjs");
if (env.REMINDER_WORKER === "true") {
  const secret = env.REMINDER_CRON_SECRET;
  if (!secret || secret.length < 24 || secret.startsWith("GENERATE_"))
    throw Error("Configure REMINDER_CRON_SECRET");
  const url =
    "http://127.0.0.1:" +
    Number(env.NITRO_PORT || env.PORT || 3000) +
    "/api/public/jobs/send-reminders";
  async function run() {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "reminders" }),
        redirect: "error",
        signal: AbortSignal.timeout(50000),
      });
      if (!response.ok) throw Error("HTTP " + response.status);
      const { queued, processed, results } = await response.json();
      if (processed || queued)
        console.log(
          "Reminder job",
          queued,
          processed,
          results.map((r) => r.status),
        );
    } catch (error) {
      console.error("Reminder scheduler:", error.message);
    } finally {
      setTimeout(run, 60000).unref();
    }
  }
  setTimeout(run, 3000).unref();
}
