import { afterEach, expect, it, vi } from "vitest";
import { syncWhatsappSetup } from "@/lib/whatsapp.server";
const mock = vi.hoisted(() => ({ settings: vi.fn(), get: vi.fn() }));
vi.mock("@/lib/whatsapp-crypto.server", () => ({ decryptWhatsappToken: () => "private-token" }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) =>
      table === "whatsapp_accounts"
        ? {
            select: () => ({ eq: () => ({ maybeSingle: mock.get }) }),
            update: () => ({ eq: async () => ({}) }),
          }
        : { upsert: mock.settings },
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const proof = { phoneNumberId: "12345", wabaId: "67890", display: "+91 98765 43210" };
function ready() {
  mock.settings.mockResolvedValue({ error: null });
  mock.get.mockResolvedValue({
    data: {
      phone_number_id: proof.phoneNumberId,
      whatsapp_business_account_id: proof.wabaId,
      display_phone_number: proof.display,
    },
  });
}
it("a template outage leaves a verified number connected but reminders disabled", async () => {
  ready();
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: { message: "secret provider detail" } }, { status: 403 }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await syncWhatsappSetup("shop", false, proof);
  expect(result).toMatchObject({ ok: true, templateStatus: "UNAVAILABLE" });
  expect(fetch).toHaveBeenCalledOnce();
  expect(mock.settings).toHaveBeenCalledWith(
    expect.objectContaining({
      connection_state: "connected",
      template_status: "UNAVAILABLE",
      reminders_enabled: false,
      connected_phone_number: "919876543210",
    }),
    expect.anything(),
  );
  expect(JSON.stringify(mock.settings.mock.calls)).not.toContain("secret provider detail");
});
it("does not publish a connection if the saved sender changed after verification", async () => {
  ready();
  vi.stubGlobal("fetch", vi.fn());
  expect(await syncWhatsappSetup("shop", false, { ...proof, phoneNumberId: "321" })).toMatchObject({
    ok: false,
  });
  expect(mock.settings).not.toHaveBeenCalled();
});
