import { today } from "./engine.mjs";
import { release } from "./upgrade.mjs";
function settings(cfg, p) {
  const from = p.from ?? cfg.from;
  if (
    typeof from !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(from) ||
    from > today() ||
    !Number.isFinite(Date.parse(from)) ||
    new Date(from).toISOString().slice(0, 10) !== from
  )
    throw Error("Choose a valid starting date.");
  const ledgers = [p.cash ?? cfg.cash, p.bank ?? cfg.bank, cfg.sales];
  if (
    ledgers.some((s) => typeof s !== "string" || !s.trim()) ||
    new Set(ledgers.map((s) => s.trim().toLowerCase())).size !== 3
  )
    throw Error("Enter three different ledger names.");
  return { from, cash: ledgers[0].trim(), bank: ledgers[1].trim() };
}
export function wizard(os, backend, switching = false) {
  let state = {},
    fault = "",
    shops = [],
    companies = [],
    port,
    preview,
    draft,
    report,
    busy = false;
  try {
    state = os.load();
  } catch {
    fault = "Saved connection cannot be read. Disconnect and sign in again.";
  }
  if (state.cfg && state.release !== release) {
    state.paused = true;
    state.upgrading = true;
    if (switching) {
      try {
        os.save(state);
        if (state.automatic) os.shortcuts(true);
        state.release = release;
        os.save(state);
      } catch {
        fault =
          "Update paused. Close the old app, then check payments again before saving the update.";
      }
    }
  }
  const persist = () => {
    if (state.cfg) os.save(state);
  };
  const db = backend({
    getItem: (k) => state.tokens?.[k] ?? null,
    setItem(k, v) {
      state.tokens ??= {};
      state.tokens[k] = v;
      persist();
    },
    removeItem(k) {
      if (state.tokens) delete state.tokens[k];
      persist();
    },
  });
  const view = () => ({
    today: today(),
    busy,
    fault,
    shops,
    companies: companies.map((c) => c.name),
    port,
    preview,
    report,
    cfg: state.cfg,
    upgrading: !!state.upgrading,
    draft,
    needsInstall: state.release !== release && !!state.automatic,
    paused: state.paused,
    automatic: state.automatic,
  });
  async function run() {
    report = await db.run(state.cfg);
  }
  async function action(p) {
    if (p.action === "status") return view();
    if (busy) throw Error("Sync in progress. Please wait.");
    busy = true;
    try {
      if (p.action === "disconnect") {
        if (state.cfg) {
          state.paused = true;
          persist();
          if (state.automatic) os.shortcuts(false);
          await db.stop(state.cfg);
        }
        await db.logout();
        os.forget();
        state = {};
        shops = [];
        companies = [];
        preview = report = draft = undefined;
        fault = "";
      } else if (state.cfg) {
        if (p.action === "pause") {
          draft = undefined;
          state.paused = true;
          persist();
          await db.stop(state.cfg);
        } else if (state.paused && p.action === "check") {
          report = draft = undefined;
          const next = settings(state.cfg, p);
          // Never expand the outbound period or switch export ledgers on a live connection.
          if (state.cfg.push && JSON.stringify(next) !== JSON.stringify(settings(state.cfg, {})))
            throw Error("Reconnect and preview before changing two-way sync settings.");
          report = await db.run({ ...state.cfg, ...next, preview: true });
          draft = next;
        } else if (p.action === "sync") {
          if (state.paused) {
            const next = settings(state.cfg, p);
            const changed = JSON.stringify(next) !== JSON.stringify(settings(state.cfg, {}));
            if (
              (state.upgrading || changed || draft) &&
              (!draft ||
                JSON.stringify(next) !== JSON.stringify(draft) ||
                !Number.isFinite(Date.parse(report?.time)) ||
                Date.now() - Date.parse(report.time) > 600000)
            )
              throw Error("Check payments again with these settings before resuming.");
            if (state.upgrading && state.cfg.push && p.confirmWrite !== true)
              throw Error("Confirm the existing two-way sync before resuming.");
            if (state.release !== release && state.automatic) os.shortcuts(true);
            const resumed = {
              ...state,
              cfg: { ...state.cfg, ...next },
              release,
              upgrading: false,
              paused: false,
            };
            os.save(resumed);
            state = resumed;
            report = draft = undefined;
          }
          await run();
        } else throw Error("Already connected.");
      } else if (p.action === "login") {
        shops = await db.login(p);
      } else if (p.action === "scan" && shops.length) {
        companies = [];
        preview = undefined;
        port = Number(p.port);
        companies = await db.companies(port);
      } else if (p.action === "preview" && shops.length) {
        preview = undefined;
        const shop = shops.find((s) => s.id === p.business),
          company = companies.find((c) => c.name === p.company);
        if (!shop || !company || Number(p.port) !== port)
          throw Error("Find companies again and select the shop.");
        const { from, cash, bank, sales } = p;
        if (
          !/^\d{4}-\d\d-\d\d$/.test(from) ||
          from > today() ||
          !Number.isFinite(Date.parse(from)) ||
          new Date(from).toISOString().slice(0, 10) !== from
        )
          throw Error("Choose a valid starting date.");
        if (
          [cash, bank, sales].some((s) => !s.trim()) ||
          new Set([cash, bank, sales].map((s) => s.trim().toLowerCase())).size !== 3
        )
          throw Error("Enter three different ledger names.");
        const cfg = {
          business: shop.id,
          shop: shop.name,
          company: company.name,
          guid: company.guid,
          port,
          from,
          cash: cash.trim(),
          bank: bank.trim(),
          sales: sales.trim(),
          creditDays: 30,
          importCustomers: true,
          pull: true,
          push: p.push === true,
          preview: true,
        };
        preview = { cfg, ...(await db.run(cfg)) };
      } else if (p.action === "back") {
        preview = undefined;
      } else if (p.action === "connect" && preview) {
        if (Date.now() - Date.parse(preview.time) > 600000)
          throw Error("Preview expired. Go back and preview again.");
        if (preview.cfg.push && !p.confirmWrite)
          throw Error("Confirm writing vouchers to Tally first.");
        state.release = release;
        state.cfg = { ...preview.cfg, preview: false };
        state.automatic = p.automatic === true;
        state.paused = false;
        try {
          persist();
          if (state.automatic) os.shortcuts(true);
        } catch (e) {
          os.forget();
          if (state.automatic)
            try {
              os.shortcuts(false);
            } catch {}
          delete state.cfg;
          throw e;
        }
        preview = undefined;
        await run();
      } else throw Error("Refresh and try again.");
      fault = "";
    } catch (e) {
      fault = e.message;
    } finally {
      busy = false;
    }
    return view();
  }
  async function tick() {
    if (!busy && state.cfg && !state.paused) {
      busy = true;
      try {
        await run();
        fault = "";
      } catch (e) {
        fault = e.message;
      } finally {
        busy = false;
      }
    }
  }
  return { action, tick, view };
}
