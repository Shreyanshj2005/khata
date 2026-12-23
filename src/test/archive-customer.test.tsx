import { describe, it, vi, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessContext } from "@/lib/business-context";
import { ArchiveCustomer } from "@/components/archive-customer";
const { rpc, navigate } = vi.hoisted(() => ({ rpc: vi.fn(), navigate: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(role = "owner", compact = false, archived = false) {
  const cache = new QueryClient();
  cache.setQueryData(["customers", "shop"], [{ customer_id: "a" }, { customer_id: "b" }]);
  cache.setQueryData(["customer-archives", "shop"], archived ? ["a"] : []);
  render(
    <QueryClientProvider client={cache}>
      <BusinessContext.Provider
        value={{ businessId: "shop", name: "Demo", currencyCode: "INR", role }}
      >
        <ArchiveCustomer
          archived={archived}
          id="a"
          name="Sample"
          mobile="9876543210"
          compact={compact}
        />
      </BusinessContext.Provider>
    </QueryClientProvider>,
  );
  return cache;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
describe("Customer archive", () => {
  it("hides archive from other members", () => {
    mount("staff");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("names the customer and cancels without calling Supabase", () => {
    mount();
    click("Archive customer");
    expect(screen.getByText(/Sample · 9876543210/)).toBeVisible();
    click("Cancel");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("archives only after confirmation and returns to the list", async () => {
    rpc.mockResolvedValue({ data: "archived", error: null });
    const cache = mount("ADMIN");
    click("Archive customer");
    click("Archive");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/customers" }));
    expect(rpc).toHaveBeenCalledWith("khata_set_customer_archived", {
      p_customer_id: "a",
      p_business_id: "shop",
      p_archived: true,
    });
    expect(cache.getQueryData(["customers", "shop"])).toHaveLength(2);
    expect(cache.getQueryData(["customer-archives", "shop"])).toEqual(["a"]);
  });
  it("shows a reason when an outstanding balance blocks archive", async () => {
    rpc.mockResolvedValue({ data: "unsettled", error: null });
    const cache = mount("owner", true);
    click("Archive Sample");
    click("Archive");
    expect(await screen.findByRole("alert")).toHaveTextContent("balance must be zero");
    expect(cache.getQueryData(["customers", "shop"])).toHaveLength(2);
    expect(navigate).not.toHaveBeenCalled();
  });
  it("restores without removing history", async () => {
    rpc.mockResolvedValue({ data: "active", error: null });
    const cache = mount("owner", true, true);
    click("Restore Sample");
    click("Restore");
    await waitFor(() => expect(cache.getQueryData(["customer-archives", "shop"])).toEqual([]));
    expect(cache.getQueryData(["customers", "shop"])).toHaveLength(2);
    expect(rpc).toHaveBeenCalledWith("khata_set_customer_archived", {
      p_business_id: "shop",
      p_customer_id: "a",
      p_archived: false,
    });
  });
});
