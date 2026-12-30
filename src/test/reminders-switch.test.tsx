import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BusinessContext } from "@/lib/business-context";
import { Route } from "@/routes/_app/reminders";

const setAutomation = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/whatsapp.functions", () => ({
  connectWhatsappAccountFn: vi.fn(),
  createWhatsappTemplateFn: vi.fn(),
  disconnectWhatsappAccountFn: vi.fn(),
  setWhatsappAutomationFn: setAutomation,
  syncWhatsappSetupFn: vi.fn(),
}));
vi.mock("@/components/whatsapp-connect", () => ({
  WhatsappConnect: () => <div>Connect your number</div>,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(connection: string | null, status = "NOT_CREATED", enabled = false, role = "owner") {
  const cache = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  cache.setQueryData(["whatsapp", "shop"], {
    settings: connection
      ? { connection_state: connection, template_status: status, reminders_enabled: enabled }
      : null,
    messages: [],
  });
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={cache}>
      <BusinessContext.Provider
        value={{ businessId: "shop", name: "Demo", currencyCode: "INR", role }}
      >
        <Page />
      </BusinessContext.Provider>
    </QueryClientProvider>,
  );
  return screen.getByRole("switch", { name: "Automatic payment reminders" });
}
it.each([null, "not_connected", "setup_required", "disabled"])(
  "shows the switch before connection (%s)",
  (state) => {
    const toggle = mount(state);
    expect(toggle).toBeVisible();
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(/Connect your shop/);
    expect(setAutomation).not.toHaveBeenCalled();
  },
);
it("shows the reason during review without enabling reminders", () => {
  const toggle = mount("connected", "PENDING");
  expect(toggle).toBeDisabled();
  expect(toggle).toHaveAccessibleDescription(/Waiting for Meta review/);
  expect(setAutomation).not.toHaveBeenCalled();
});
it("keeps the switch read-only for staff", () => {
  const toggle = mount("connected", "APPROVED", false, "staff");
  expect(toggle).toBeDisabled();
  expect(toggle).toHaveAccessibleDescription(/owner or an admin/);
});
it.each([
  ["APPROVED", false],
  ["PENDING", true],
] as const)("lets the admin change a saved setting from %s, %s", async (status, enabled) => {
  setAutomation.mockResolvedValueOnce({ ok: true, enabled: !enabled });
  const toggle = mount("connected", status, enabled, "admin");
  expect(toggle).toBeEnabled();
  expect(toggle).toHaveAttribute("aria-checked", String(enabled));
  expect(setAutomation).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  await waitFor(() => expect(setAutomation).toHaveBeenCalledOnce());
  expect(setAutomation.mock.calls[0]?.[0]).toEqual({
    data: { businessId: "shop", enabled: !enabled },
  });
});

it("separates the connected status from template and reminder availability", () => {
  const toggle = mount("connected", "UNAVAILABLE");
  expect(screen.getByText("WhatsApp connected")).toBeVisible();
  expect(screen.queryByText("Connect your number")).toBeNull();
  expect(toggle).toBeDisabled();
  expect(screen.getByRole("button", { name: "Check WhatsApp setup" })).toBeVisible();
});
it("offers recovery to owners even before the first successful confirmation", () => {
  mount(null);
  expect(screen.getByRole("button", { name: "Check connection" })).toBeVisible();
});
