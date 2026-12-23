import { describe, it, vi, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessContext } from "@/lib/business-context";
import { DeleteCustomer } from "@/components/delete-customer";
const { rpc, navigate } = vi.hoisted(() => ({ rpc: vi.fn(), navigate: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(role = "owner", compact = false) {
  const cache = new QueryClient();
  cache.setQueryData(["customers", "shop"], [{ customer_id: "a" }, { customer_id: "b" }]);
  render(
    <QueryClientProvider client={cache}>
      <BusinessContext.Provider
        value={{ businessId: "shop", name: "Demo", currencyCode: "INR", role }}
      >
        <DeleteCustomer id="a" name="Sample" mobile="9876543210" compact={compact} />
      </BusinessContext.Provider>
    </QueryClientProvider>,
  );
  return cache;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
describe("Customer deletion", () => {
  it("hides delete from other members", () => {
    mount("staff");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("names the customer and cancels without calling Supabase", () => {
    mount();
    click("Delete customer");
    expect(screen.getByText(/Sample · 9876543210/)).toBeVisible();
    click("Cancel");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("deletes only after confirmation and returns to the list", async () => {
    rpc.mockResolvedValue({ data: "deleted", error: null });
    const cache = mount("ADMIN");
    click("Delete customer");
    click("Delete permanently");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/customers", replace: true }));
    expect(rpc).toHaveBeenCalledWith("khata_delete_customer", {
      p_customer_id: "a",
      p_business_id: "shop",
      p_name: "Sample",
      p_mobile: "9876543210",
    });
    expect(cache.getQueryData(["customers", "shop"])).toEqual([{ customer_id: "b" }]);
  });
  it("shows a reason when an existing ledger blocks removal", async () => {
    rpc.mockResolvedValue({ data: "ledger", error: null });
    const cache = mount("owner", true);
    click("Delete customer Sample");
    click("Delete permanently");
    expect(await screen.findByRole("alert")).toHaveTextContent("bills or payments");
    expect(cache.getQueryData(["customers", "shop"])).toHaveLength(2);
    expect(navigate).not.toHaveBeenCalled();
  });
});
