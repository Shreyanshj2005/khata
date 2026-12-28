import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readDueSnapshot } from "@/lib/tally-due";
import { TallyAmount, TallyOverview } from "@/components/tally-dues";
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
