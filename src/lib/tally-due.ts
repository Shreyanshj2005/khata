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
};

export function readDueSnapshot(raw: string, business: string) {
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
  return {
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
