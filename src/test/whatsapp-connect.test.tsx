import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WhatsappConnect } from "@/components/whatsapp-connect";

const api = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => api }));
vi.mock("@/lib/whatsapp.functions", () => ({ embeddedSignupFn: api }));
const refresh = vi.fn(async () => {});
function mount() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <WhatsappConnect businessId="shop" refresh={refresh} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("shows an administrator notice without downloading Meta when configuration is absent", async () => {
  api.mockResolvedValueOnce({ config: null });
  mount();
  expect(await screen.findByText(/not configured yet/)).toBeVisible();
  expect(document.querySelector('script[src*="connect.facebook.net"]')).toBeNull();
});
it("opens Meta on one click and passes the signup code and chosen assets to the shop server", async () => {
  vi.stubGlobal("isSecureContext", true);
  const login = vi.fn();
  vi.stubGlobal("FB", { init: vi.fn(), login });
  api
    .mockResolvedValueOnce({ config: { appId: "321", configId: "456", version: "v23.0" } })
    .mockResolvedValueOnce({ ok: true, templateStatus: "PENDING" });
  mount();
  const script = await waitFor(() => {
    const tag = document.querySelector('script[src*="connect.facebook.net"]');
    expect(tag).not.toBeNull();
    return tag!;
  });
  fireEvent.load(script);
  fireEvent.click(await screen.findByRole("button", { name: "Connect WhatsApp" }));
  expect(login).toHaveBeenCalledWith(
    expect.any(Function),
    expect.objectContaining({
      config_id: "456",
      response_type: "code",
      extras: expect.objectContaining({ featureType: "whatsapp_business_app_onboarding" }),
    }),
  );
  login.mock.calls[0]?.[0]({ authResponse: { code: "tmp" } });
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: "https://www.facebook.com",
      data: {
        type: "WA_EMBEDDED_SIGNUP",
        event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
        data: { phone_number_id: "123", waba_id: "789" },
      },
    }),
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(api).toHaveBeenLastCalledWith({
    data: {
      action: "connect",
      businessId: "shop",
      code: "tmp",
      coexistence: true,
      phoneNumberId: "123",
      wabaId: "789",
    },
  });
  script.remove();
});
