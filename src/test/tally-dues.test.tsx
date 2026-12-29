import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readDueSnapshot, paidFor } from "@/lib/tally-due";
import { TallyAmount, TallyOverview, TallyReceiptList } from "@/components/tally-dues";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
afterEach(cleanup);
const amounts = {
  company: "Example shop",
  business: "test",
  checkedAt: "2025-01-02T12:00:00.000Z",
  asOf: "2025-01-02",
  entries: [
    ["c", 60000],
    ["d", -40000],
    ["m", null],
  ],
  unlinked: 1,
};
it("compares the Tally amount to the existing balance without summing it twice", () => {
  const { rerender } = render(<TallyAmount paise={60000} khata={600} />);
  expect(screen.getByText("Tally due")).toBeInTheDocument();
  expect(screen.getByText(/600\.00/)).toBeInTheDocument();
  expect(screen.queryByText(/1,200/)).toBeNull();
  rerender(<TallyAmount paise={60000} khata={250} />);
  expect(screen.getByText(/Khata.*250/)).toBeInTheDocument();
  expect(screen.queryByText(/850/)).toBeNull();
});
it("distinguishes a credit, a real zero and an unknown amount", () => {
  const { rerender } = render(<TallyAmount paise={-40000} khata={0} />);
  expect(screen.getByText("Tally advance")).toBeInTheDocument();
  expect(screen.getByText(/400\.00/)).toBeInTheDocument();
  rerender(<TallyAmount paise={0} khata={0} />);
  expect(screen.getByText("₹0.00")).toBeInTheDocument();
  rerender(<TallyAmount paise={null} khata={0} />);
  expect(screen.getByText("Unavailable")).toBeInTheDocument();
});
it("dashboard separates advances, indicates partial coverage and dates older observations", () => {
  const data = readDueSnapshot(JSON.stringify(amounts), "test");
  render(<TallyOverview data={data} failed={false} />);
  expect(screen.getByText(/Last known/)).toBeInTheDocument();
  expect(screen.getByText(/2 ledgers excluded/)).toBeInTheDocument();
  expect(screen.getByText("₹600.00")).toBeInTheDocument();
  expect(screen.getByText("₹400.00")).toBeInTheDocument();
});
it("rejects another shop, duplicate IDs and fractional paise", () => {
  expect(() => readDueSnapshot(JSON.stringify(amounts), "other")).toThrow();
  for (const entries of [
    [
      ["a", 30],
      ["a", 40],
    ],
    [["b", 5.2]],
  ]) {
    expect(() => readDueSnapshot(JSON.stringify({ ...amounts, entries }), "test")).toThrow();
  }
});
it("shows paid, due and the customer's dated receipts without combining the Khata totals", () => {
  const history = {
    from: "2024-04-01",
    held: 0,
    limited: false,
    rows: [
      ["c", "2024-10-10", "R-102", 35000],
      ["d", "2024-09-10", "OTHER", 50000],
      ["c", "2024-09-05", "R-97", 15000],
    ],
  };
  const data = readDueSnapshot(JSON.stringify({ ...amounts, history }), "test");
  render(
    <>
      <TallyAmount khata={600} paise={60000} paid={paidFor(data, "c")} />
      <TallyReceiptList data={data} id="c" />
    </>,
  );
  expect(screen.getByText("Tally paid")).toBeInTheDocument();
  expect(screen.getByText("₹500.00")).toBeInTheDocument();
  expect(screen.getByText("₹600.00")).toBeInTheDocument();
  expect(screen.getByText("Tally receipts (2)")).toBeInTheDocument();
  expect(screen.getByText("Receipt R-102")).toBeInTheDocument();
  expect(screen.getByText("Receipt R-97")).toBeInTheDocument();
  expect(screen.queryByText("Receipt OTHER")).toBeNull();
  expect(data.history?.paid).toBe(100000);
});
it("never treats an unavailable history as a confirmed zero and marks partial coverage", () => {
  const snapshot = (history: unknown) =>
    readDueSnapshot(JSON.stringify({ ...amounts, history }), "test");
  const complete = { from: "2024-04-01", held: 0, limited: false, rows: [] };
  for (const h of [null, undefined, { ...complete, held: 2 }])
    expect(paidFor(snapshot(h), "c")).toBeNull();
  expect(paidFor(snapshot(complete), "c")).toBe(0);
  const data = snapshot({ ...complete, held: 1, limited: true });
  render(<TallyOverview data={data} failed={false} />);
  expect(screen.getByText(/Earlier receipts may be missing/)).toBeInTheDocument();
  expect(screen.getByText(/Paid totals are partial/)).toBeInTheDocument();
});
it("refuses history outside the period, unmatched identities and negative receipts", () => {
  for (const row of [
    ["d", "2023-01-01", "old", 5],
    ["other", "2025-01-01", "x", 20],
    ["c", "2025-01-01", "y", -10],
  ]) {
    const history = { from: "2024-04-01", held: 0, limited: false, rows: [row] };
    expect(() => readDueSnapshot(JSON.stringify({ ...amounts, history }), "test")).toThrow();
  }
});
it("requires aligned unique voucher and customer identities for new snapshots but reads older history", () => {
  const row = ["c", "2024-12-26", "4358", 3000000];
  const parse = (rows: unknown[], guids?: string[], strict = true) =>
    readDueSnapshot(
      JSON.stringify({
        ...amounts,
        history: { from: "2024-04-01", held: 0, limited: false, rows, guids },
      }),
      "test",
      strict,
    );
  expect(parse([row], undefined, false).history?.paid).toBe(3000000);
  for (const ids of [undefined, [], ["a", "a"], ["a", " A "], ["", "b"]])
    expect(() => parse([row, row], ids)).toThrow();
  expect(() => parse([row, ["d", "2024-12-25", "4358", 50]], ["a", "a"])).toThrow();
  expect(parse([row, ["d", "2024-12-26", "4358", 50]], ["a", "a"]).history?.paid).toBe(3000050);
  expect(parse([row, row], ["a", "b"]).history?.paid).toBe(6000000);
});
it("finds a receipt beyond the first page by name, date, amount or number without reducing closing due", () => {
  const rows = [
    ["c", "2024-12-26", "4358", 3000000],
    ...Array.from({ length: 12 }, (_, i) => ["d", "2024-12-27", "Z" + i, 500]),
  ];
  const data = readDueSnapshot(
    JSON.stringify({
      ...amounts,
      entries: [
        ["c", 2244700],
        ["d", 0],
      ],
      history: {
        from: "2024-04-01",
        held: 0,
        limited: false,
        rows,
        guids: rows.map((r) => ("g" + r[2]).toLowerCase()),
      },
    }),
    "test",
  );
  render(
    <TallyOverview
      data={data}
      failed={false}
      customers={[
        { customer_id: "c", name: "Shop A" },
        { customer_id: "d", name: "Shop B" },
      ]}
    />,
  );
  fireEvent.click(screen.getByText(/Verified Tally payments/));
  expect(screen.queryByText(/Receipt 4358/)).toBeNull();
  const input = screen.getByLabelText("Search Tally receipts");
  for (const value of ["4358", "26/12/2024", "shop a", "30000"]) {
    fireEvent.change(input, { target: { value } });
    expect(screen.getByText(/Receipt 4358/)).toBeInTheDocument();
    expect(screen.getByText("Shop A")).toBeInTheDocument();
    expect(screen.getByText("₹30,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹22,447.00")).toBeInTheDocument();
  }
});
