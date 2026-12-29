// A single replaceable sync result. It is never a payment, bill or opening balance.
export const duesKey = "snapshot:customer-dues:v1";
export const duesSignature = "tally-ledger-closing-inr-v1";
export type DueSnapshot = {
  business: string;
  company: string;
  asOf: string;
  checkedAt: string;
  // INR paise. Positive = customer owes us, negative = customer credit.
  entries: [string, number | null][];
  unlinked: number;
  // v1.3 snapshots omit history. null means the receipt read failed.
  history?: {
    from: string;
    limited: boolean;
    held: number;
    // Parallel to rows for compatibility with v1.4 readers.
    guids?: string[];
    rows: [string, string, string, number][];
  } | null;
};

export function readDueSnapshot(raw: string, business: string, requireGuids = false) {
  const obj: DueSnapshot = JSON.parse(raw);
  const invalid = () => new Error("Invalid Tally balance snapshot");
  if (
    obj.business !== business ||
    !obj.company ||
    typeof obj.company !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(obj.asOf) ||
    !Number.isFinite(Date.parse(obj.asOf)) ||
    new Date(obj.asOf).toISOString().slice(0, 10) !== obj.asOf ||
    !Number.isFinite(Date.parse(obj.checkedAt)) ||
    !Array.isArray(obj.entries) ||
    !Number.isSafeInteger(obj.unlinked) ||
    obj.unlinked < 0
  )
    throw invalid();
  const balances = new Map<string, number | null>();
  let duePaise = 0,
    creditPaise = 0,
    owing = 0,
    unavailable = 0;
  for (const row of obj.entries) {
    if (!Array.isArray(row) || row.length !== 2) throw invalid();
    const [id, amount] = row;
    if (
      typeof id !== "string" ||
      !id ||
      balances.has(id) ||
      (amount !== null && !Number.isSafeInteger(amount))
    )
      throw invalid();
    balances.set(id, amount);
    if (amount === null) unavailable++;
    else if (amount > 0) {
      duePaise += amount;
      owing++;
    } else creditPaise -= amount;
  }
  if (!Number.isSafeInteger(duePaise) || !Number.isSafeInteger(creditPaise)) throw invalid();
  const history = obj.history;
  const customers = new Map<
    string,
    { paid: number; receipts: { date: string; number: string; amount: number }[] }
  >();
  let paid = 0;
  if (history !== undefined && history !== null) {
    const validDate = (d: string) =>
      typeof d === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(d) &&
      Number.isFinite(Date.parse(d)) &&
      new Date(d).toISOString().slice(0, 10) === d;
    if (
      !validDate(history.from) ||
      history.from > obj.asOf ||
      typeof history.limited !== "boolean" ||
      !Number.isSafeInteger(history.held) ||
      history.held < 0 ||
      !Array.isArray(history.rows)
    )
      throw invalid();
    const guids = history.guids;
    if (
      guids === undefined
        ? requireGuids && history.rows.length > 0
        : !Array.isArray(guids) || guids.length !== history.rows.length
    )
      throw invalid();
    const vouchers = new Map<string, { date: string; number: string; customers: Set<string> }>();
    for (const [i, row] of history.rows.entries()) {
      if (!Array.isArray(row) || row.length !== 4) throw invalid();
      const [id, date, number, amount] = row;
      if (
        !balances.has(id) ||
        !validDate(date) ||
        date < history.from ||
        date > obj.asOf ||
        typeof number !== "string" ||
        number.length > 160 ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      )
        throw invalid();
      if (guids) {
        const guid = guids[i];
        if (typeof guid !== "string" || !guid || guid !== guid.trim().toLowerCase())
          throw invalid();
        const v = vouchers.get(guid) ?? { date, number, customers: new Set<string>() };
        if (v.date !== date || v.number !== number || v.customers.has(id)) throw invalid();
        v.customers.add(id);
        vouchers.set(guid, v);
      }
      const c = customers.get(id) ?? {
        paid: 0,
        receipts: [] as { date: string; number: string; amount: number }[],
      };
      paid += amount;
      if (!Number.isSafeInteger(paid)) throw invalid();
      c.paid += amount;
      c.receipts.push({ date, number, amount });
      customers.set(id, c);
    }
  }
  return {
    history: history
      ? { from: history.from, limited: history.limited, held: history.held, customers, paid }
      : history,
    company: obj.company,
    asOf: obj.asOf,
    checkedAt: obj.checkedAt,
    balances,
    duePaise,
    creditPaise,
    owing,
    unavailable,
    unlinked: obj.unlinked,
  };
}
export type TallyDues = ReturnType<typeof readDueSnapshot>;
export function tallyDifference(paise: number, khata: number | null) {
  return khata == null || !Number.isFinite(khata) || Math.round(khata * 100) !== paise;
}

export function paidFor(data: TallyDues | null | undefined, id: string | null) {
  if (!id || !data?.balances.has(id) || !data.history) return null;
  const sum = data.history.customers.get(id)?.paid;
  // Never present a missing or ambiguous history as a confirmed zero.
  return sum ?? (data.history.held ? null : 0);
}
