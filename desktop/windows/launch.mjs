import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

// A successful Windows shell call doesn't mean a browser opened. Only a
// newly opened, authenticated page may acknowledge this particular launch.
export function launcher(os, origin, token, timeout = 8500) {
  let pending;
  function acknowledge(id) {
    if (pending && id === pending.id) pending.resolve();
  }
  async function open() {
    if (pending) return;
    let resolve;
    const ready = new Promise((done) => {
      resolve = done;
    });
    const id = randomBytes(16).toString("hex");
    pending = { id, resolve };
    try {
      for (const target of ["default", "edge", "chrome"]) {
        try {
          os.open(origin + "/#" + token + "." + id, target);
        } catch {
          continue;
        }
        if (await Promise.race([ready.then(() => true), wait(timeout, false)])) return;
      }
      os.browserError();
    } finally {
      pending = undefined;
    }
  }
  return { open, acknowledge };
}
