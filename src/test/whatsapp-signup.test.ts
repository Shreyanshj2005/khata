import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchSignup } from "@/lib/whatsapp-signup";
import { signupConfig, verifySignup, completeSignup } from "@/lib/whatsapp-signup.server";
import { decryptWhatsappToken } from "@/lib/whatsapp-crypto.server";
const mock = vi.hoisted(() => ({
  lookup: vi.fn(),
  insert: vi.fn(),
  settings: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) =>
      table === "whatsapp_accounts"
        ? { select: () => ({ or: mock.lookup }), insert: mock.insert }
        : { upsert: mock.settings },
  },
}));
vi.mock("@/lib/whatsapp.server", () => ({ syncWhatsappSetup: mock.sync }));
const input = {
  businessId: "shop",
  phoneNumberId: "41234",
  wabaId: "12345",
  coexistence: true,
  code: "testcode",
};
const token = "mock-nonproduction-access-token";
const fetchMock = vi.fn();
function respond(data: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce({ ok: status === 200, json: async () => data });
}
function success(id = "41234", onApp = true) {
  respond({ access_token: token });
  respond({
    data: [{ id, is_on_biz_app: onApp, status: "CONNECTED", platform_type: "CLOUD_API" }],
  });
  respond({ success: true });
}
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("META_APP_ID", "123456");
  vi.stubEnv("META_WHATSAPP_CONFIG_ID", "234567");
  vi.stubEnv("META_APP_SECRET", "mock-secret");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
  vi.stubEnv("SUPABASE_URL", "https://example.org");
  vi.stubEnv("WHATSAPP_TOKEN_ENCRYPTION_KEY", "ab".repeat(32));
  mock.lookup.mockResolvedValue({ data: [] });
  mock.insert.mockResolvedValue({ error: null });
  mock.settings.mockResolvedValue({ error: null });
  mock.sync.mockResolvedValue({ ok: true, phoneNumber: "9999", templateStatus: "PENDING" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
describe("Embedded Signup", () => {
  it("exposes public configuration only and disables incomplete setup", () => {
    expect(Object.keys(signupConfig()!).sort()).toEqual(["appId", "configId", "version"]);
    vi.stubEnv("META_APP_SECRET", "");
    expect(signupConfig()).toBeNull();
  });
  it("exchanges the code on the server, subscribes and saves encrypted credentials with reminders off", async () => {
    success();
    const result = await completeSignup(input);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/oauth\/access_token$/);
    expect(fetchMock.mock.calls[0]?.[1].body.get("code")).toBe(input.code);
    expect(fetchMock.mock.calls[2]?.[0]).toMatch(/\/12345\/subscribed_apps$/);
    expect(mock.settings).toHaveBeenCalledWith(
      expect.objectContaining({ reminders_enabled: false }),
      expect.anything(),
    );
    expect(decryptWhatsappToken(mock.insert.mock.calls[0]?.[0])).toBe(token);
    expect(JSON.stringify([result, mock.insert.mock.calls])).not.toContain(token);
    expect(result).toEqual({ ok: true, templateStatus: "PENDING", phoneNumber: "9999" });
  });
  it("rejects another shop’s number before exchanging a code", async () => {
    mock.lookup.mockResolvedValueOnce({ data: [{ business_id: "other" }] });
    await expect(completeSignup(input)).rejects.toThrow("another connection");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects a phone outside the WABA without changing the shop", async () => {
    success("11111");
    await expect(completeSignup(input)).rejects.toThrow("could not confirm");
    expect(mock.settings).not.toHaveBeenCalled();
    expect(mock.insert).not.toHaveBeenCalled();
  });
  it("requires coexistence confirmation for mobile onboarding", async () => {
    success("41234", false);
    await expect(verifySignup(input)).rejects.toThrow("verification");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not forward a Meta error or write on subscription failure", async () => {
    respond({ access_token: token });
    respond({ data: [{ id: "41234", status: "CONNECTED", platform_type: "CLOUD_API" }] });
    respond({ error: { message: token } }, 403);
    await expect(completeSignup({ ...input, coexistence: false })).rejects.toThrow(
      "Could not subscribe",
    );
    expect(mock.insert).not.toHaveBeenCalled();
  });
});
function start() {
  const controller = new AbortController();
  const login = vi.fn();
  const result = launchSignup({ init: vi.fn(), login }, "1234", controller.signal);
  const callback = login.mock.calls[0]?.[0];
  function send(event: string, origin = "https://www.facebook.com", phone = "41234") {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        data: JSON.stringify({
          type: "WA_EMBEDDED_SIGNUP",
          event,
          data: { phone_number_id: phone, waba_id: "12345" },
        }),
      }),
    );
  }
  return { result, callback, send, controller };
}
describe("Meta popup", () => {
  it.each([true, false])("combines callbacks in either order, code first %s", async (first) => {
    const { result, callback, send } = start();
    send("FINISH", "https://www.facebook.com.example.org", "8888");
    if (first) callback({ authResponse: { code: "testcode" } });
    send("FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING");
    if (!first) callback({ authResponse: { code: "testcode" } });
    const { businessId, ...expected } = input;
    expect(businessId).toBe("shop");
    await expect(result).resolves.toEqual(expected);
  });
  it("rejects cancellation", async () => {
    const { send, result } = start();
    send("CANCEL");
    await expect(result).rejects.toThrow("cancelled");
  });
  it("stops listening when the shop changes", async () => {
    const { controller, result } = start();
    controller.abort();
    await expect(result).rejects.toThrow("cancelled");
  });
});
it("accepts one messaging account in a newer Meta callback", async () => {
  const { callback, result } = start();
  callback({ authResponse: { code: input.code } });
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: "https://www.facebook.com",
      data: {
        type: "WA_EMBEDDED_SIGNUP",
        event: "FINISH",
        data: {
          messaging_account_ids: [input.wabaId],
          phone_number_id: input.phoneNumberId,
          is_on_biz_app: true,
        },
      },
    }),
  );
  await expect(result).resolves.toMatchObject({
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    coexistence: true,
  });
});
it("checks phone-specific status for incomplete list results", async () => {
  respond({ access_token: token });
  respond({ data: [{ id: input.phoneNumberId }] });
  respond({
    id: input.phoneNumberId,
    status: "CONNECTED",
    platform_type: "CLOUD_API",
    is_on_biz_app: true,
  });
  respond({ success: true });
  await expect(completeSignup(input)).resolves.toMatchObject({ ok: true });
  expect(fetchMock.mock.calls[2]?.[0]).toContain("/41234?fields=");
});
it("reports safe Meta permission code without forwarding provider text", async () => {
  respond({ error: { code: 200, message: token } }, 403);
  await expect(verifySignup(input)).rejects.toThrow(/Meta 200/);
  expect(mock.insert).not.toHaveBeenCalled();
});
