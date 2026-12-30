import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
export const release = "1.5.1";
export const proof = (secret, nonce) => createHmac("sha256", secret).update(nonce).digest("hex");

// A second launch used to open the old UI regardless of which binary was running.
// Verify the server with a one-use challenge before sending ANY session header.
export async function existingInstance(os, origin, secret, request = fetch) {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("instance");
  const get = async (path, opts = {}) => {
    const res = await request(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(path === "/api" ? 60000 : 12000),
      ...opts,
    });
    if (!res.ok) throw Error("instance unreachable");
    return res;
  };
  async function verify() {
    const path = "/check/" + randomBytes(32).toString("hex");
    const res = await get(path);
    if ((await res.text()) !== proof(secret, path)) throw Error("unknown instance");
    return res.headers.get("x-khata-release");
  }
  const version = await verify();
  if (version === release) {
    await get("/open", {
      method: "POST",
      headers: { Origin: origin, "X-Khata": secret },
    });
    return "opened";
  }
  if (version && !["1.2", "1.3", "1.4", "1.4.1", "1.4.2", "1.5"].includes(version))
    throw Error("different version");
  const page = await (await get("/")).text();
  if (
    !page.includes("<title>Khata Connect</title>") ||
    !(
      page.includes("Review details (up to 100 entries)") ||
      page.includes("TALLYPRIME • v1.1") ||
      (version && page.includes("TALLYPRIME • v" + version))
    )
  )
    throw Error("not a supported legacy build");
  if (!os.confirmUpdate()) return "cancelled";
  os.showProgress?.();
  const owner = os.legacyOwner();
  const action = async (action) =>
    (
      await get("/api", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", "X-Khata": secret },
        body: JSON.stringify({ action }),
      })
    ).json();
  const idle = async () => {
    for (let i = 0; i < 45; i++) {
      const view = await action("status");
      if (view.busy === false) return view;
      if (view.busy !== true) throw Error("unexpected reply");
      await wait(1000);
    }
    throw Error("busy");
  };
  const before = await idle();
  if (before.cfg && !before.paused) {
    const paused = await action("pause");
    if (!paused.paused || paused.busy || paused.fault) throw Error("could not pause");
  }
  if ((await verify()) !== version) throw Error("instance changed");
  const after = await action("status");
  if (
    after.busy !== false ||
    (after.cfg && !after.paused) ||
    before.cfg?.business !== after.cfg?.business ||
    before.cfg?.guid !== after.cfg?.guid
  )
    throw Error("not idle");
  if (after.cfg) {
    const saved = os.load();
    if (
      !saved.paused ||
      saved.cfg?.business !== after.cfg.business ||
      saved.cfg?.guid !== after.cfg.guid
    )
      throw Error("pause not persisted");
  }
  os.closeLegacy(owner);
  return "replace";
}
