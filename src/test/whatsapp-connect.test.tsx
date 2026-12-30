import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const stub = { init: vi.fn(), login: vi.fn() };
  vi.stubGlobal("FB", stub);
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
  expect(screen.queryByRole("button", { name: "Connect WhatsApp" })).toBeNull();
  expect(stub.init).not.toHaveBeenCalled();
  const init = vi.fn();
  vi.stubGlobal("FB", { init, login });
  (window as Window & { fbAsyncInit?: () => void }).fbAsyncInit?.();
  expect(init).toHaveBeenCalledWith(expect.objectContaining({ appId: "321" }));
  const connect = await screen.findByRole("button", { name: "Connect WhatsApp" });
  vi.useFakeTimers();
  try {
    fireEvent.click(connect);
    expect(login).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("10-digit");
    fireEvent.change(screen.getByRole("textbox", { name: "WhatsApp Business number" }), {
      target: { value: "98765 43210" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /bill’s photo/ }));
    fireEvent.click(connect);
    expect(login).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox")).toBeDisabled();
    act(() => vi.advanceTimersByTime(4100));
    fireEvent.click(screen.getByRole("button", { name: "Open Facebook again" }));
    expect(login).toHaveBeenCalledTimes(2);
    login.mock.calls[0]?.[0]({ authResponse: { code: "stale" } });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("Waiting for Meta…")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
  expect(login).toHaveBeenCalledWith(
    expect.any(Function),
    expect.objectContaining({
      config_id: "456",
      response_type: "code",
      extras: expect.objectContaining({ featureType: "whatsapp_business_app_onboarding" }),
    }),
  );
  login.mock.calls[1]?.[0]({ authResponse: { code: "tmp" } });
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
      expectedNumber: "919876543210",
      reminderFormat: "photo",
      coexistence: true,
      phoneNumberId: "123",
      wabaId: "789",
    },
  });
  expect(await screen.findByText(/WhatsApp connected · \+919876543210/)).toBeVisible();
  script.remove();
});
