import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchSignup, signupNumber } from "@/lib/whatsapp-signup";
import {
  signupConfig,
  verifySignup,
  completeSignup,
  checkSavedConnection,
} from "@/lib/whatsapp-signup.server";
import { decryptWhatsappToken, encryptWhatsappToken } from "@/lib/whatsapp-crypto.server";
const mock = vi.hoisted(() => ({
  lookup: vi.fn(),
  saved: vi.fn(),
  state: vi.fn(),
  insert: vi.fn(),
  settings: vi.fn(),
  sync: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) =>
      table === "whatsapp_accounts"
        ? {
            select: () => ({ or: mock.lookup, eq: () => ({ maybeSingle: mock.saved }) }),
            insert: mock.insert,
          }
        : { upsert: mock.settings, select: () => ({ eq: () => ({ maybeSingle: mock.state }) }) },
  },
}));
vi.mock("@/lib/whatsapp.server", () => ({
  syncWhatsappSetup: mock.sync,
  createWhatsappReminderTemplate: mock.create,
}));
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
  mock.state.mockResolvedValue({ data: { connection_state: "setup_required" } });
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
    const exchange = new URL(fetchMock.mock.calls[0]?.[0]);
    expect(exchange.pathname).toMatch(/\/oauth\/access_token$/);
    expect(exchange.searchParams.get("code")).toBe(input.code);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
    });
    expect(JSON.stringify(result)).not.toContain("mock-secret");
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

const phone = {
  id: "41234",
  is_on_biz_app: true,
  status: "CONNECTED",
  platform_type: "CLOUD_API",
  display_phone_number: "+91 98765-43210",
};
const accountOnly = {
  ...input,
  phoneNumberId: undefined,
  expectedNumber: "919876543210",
  reminderFormat: "photo" as const,
};
describe("Shop sender verification", () => {
  it.each([
    ["9876543210", "919876543210"],
    ["+91 98765-43210", "919876543210"],
    ["09876543210", "919876543210"],
    ["+1 (415) 555-0100", "14155550100"],
    ["+9198765", null],
    ["9876543210 + 1234", null],
    ["12abc34567890", null],
  ])("normalizes %s", (raw, expected) => {
    expect(signupNumber(raw!)).toBe(expected);
  });
  it("accepts account-only completion for an existing Business app number", async () => {
    const { callback, result } = start();
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://www.facebook.com",
        data: {
          type: "WA_EMBEDDED_SIGNUP",
          event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
          data: { waba_id: input.wabaId },
        },
      }),
    );
    callback({ authResponse: { code: input.code } });
    await expect(result).resolves.toEqual({
      wabaId: input.wabaId,
      code: input.code,
      coexistence: true,
    });
  });
  it("asks the user to finish instead of waiting indefinitely after popup closure", async () => {
    const { callback, result, send } = start();
    send("FINISH");
    callback({});
    await expect(result).rejects.toThrow("Finish");
  });
  it("never guesses a number when both identifiers are missing", async () => {
    await expect(completeSignup({ ...accountOnly, expectedNumber: undefined })).rejects.toThrow(
      "Enter",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("finds the exact sender across pages and submits the selected template only if absent", async () => {
    respond({ access_token: token });
    respond({
      data: [{ ...phone, id: "67890", display_phone_number: "+91 81111 11111" }],
      paging: { next: "https://other.invalid", cursors: { after: "page2" } },
    });
    respond({ data: [phone] });
    respond({ success: true });
    mock.sync.mockResolvedValueOnce({
      ok: true,
      phoneNumber: phone.display_phone_number,
      templateStatus: "NOT_CREATED",
    });
    mock.create.mockResolvedValueOnce({ ok: true, templateStatus: "PENDING" });
    await expect(completeSignup(accountOnly)).resolves.toMatchObject({
      ok: true,
      templateStatus: "PENDING",
    });
    expect(fetchMock.mock.calls[2]?.[0]).toMatch(/^https:\/\/graph.facebook.com\/.*after=page2/);
    expect(mock.insert).toHaveBeenCalledWith(
      expect.objectContaining({ phone_number_id: phone.id }),
    );
    expect(mock.settings).toHaveBeenCalledWith(
      expect.objectContaining({
        template_name: "khata_bill_photo_reminder",
        reminders_enabled: false,
      }),
      expect.anything(),
    );
    expect(mock.create).toHaveBeenCalledExactlyOnceWith(input.businessId);
  });
  it.each(["PENDING", "APPROVED", "REJECTED"])(
    "doesn't resubmit a %s template",
    async (templateStatus) => {
      respond({ access_token: token });
      respond({ data: [phone] });
      respond({ success: true });
      mock.sync.mockResolvedValueOnce({ ok: true, templateStatus });
      await completeSignup(accountOnly);
      expect(mock.create).not.toHaveBeenCalled();
    },
  );
  it("keeps a connected number when template creation fails", async () => {
    respond({ access_token: token });
    respond({ data: [phone] });
    respond({ success: true });
    mock.sync.mockResolvedValueOnce({ ok: true, templateStatus: "NOT_CREATED" });
    mock.create.mockRejectedValueOnce(Error(token));
    const result = await completeSignup(accountOnly);
    expect(result).toMatchObject({
      ok: true,
      warning: expect.stringContaining("Number connected"),
    });
    expect(JSON.stringify(result)).not.toContain(token);
  });
  it("rejects an ambiguous sender even if one record is on a later page", async () => {
    respond({ access_token: token });
    respond({ data: [phone], paging: { next: "more", cursors: { after: "more" } } });
    respond({ data: [{ ...phone, id: "88888" }] });
    await expect(completeSignup(accountOnly)).rejects.toThrow("More than one");
    expect(mock.insert).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("does not overwrite a sender already connected to another shop after number lookup", async () => {
    respond({ access_token: token });
    respond({ data: [phone] });
    mock.lookup.mockResolvedValueOnce({
      data: [{ business_id: "other", phone_number_id: phone.id }],
    });
    await expect(completeSignup(accountOnly)).rejects.toThrow("another connection");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mock.settings).not.toHaveBeenCalled();
  });
  it("blocks the wrong number even when Meta supplies a matching phone ID", async () => {
    respond({ access_token: token });
    respond({ data: [phone] });
    await expect(completeSignup({ ...input, expectedNumber: "918888888888" })).rejects.toThrow(
      "does not match",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mock.insert).not.toHaveBeenCalled();
  });
});

describe("Finish recovery", () => {
  const missing = { ...accountOnly, wabaId: undefined };
  const scope = {
    is_valid: true,
    app_id: "123456",
    granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["12345"] }],
  };
  it("only falls back after the login callback, and ignores a late popup", async () => {
    vi.useFakeTimers();
    try {
      const { callback, result, send } = start();
      callback({ authResponse: { code: "short-lived" } });
      await vi.advanceTimersByTimeAsync(3600);
      send("FINISH");
      await expect(result).resolves.toEqual({ code: "short-lived", coexistence: true });
    } finally {
      vi.useRealTimers();
    }
  });
  it("cancels a pending fallback if Meta cancels", async () => {
    const { callback, result, send } = start();
    callback({ authResponse: { code: input.code } });
    send("CANCEL");
    await expect(result).rejects.toThrow("cancelled");
  });
  it("accepts FINISH with a shared account and no phone ID, requiring Business app verification", async () => {
    const { callback, result } = start();
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "https://www.facebook.com",
        data: {
          type: "WA_EMBEDDED_SIGNUP",
          event: "FINISH",
          data: { waba_id: input.wabaId },
        },
      }),
    );
    callback({ authResponse: { code: input.code } });
    await expect(result).resolves.toEqual({
      wabaId: input.wabaId,
      coexistence: true,
      code: input.code,
    });
  });
  it("validates a single grant, then saves the confirmed number before template checks", async () => {
    respond({ access_token: token });
    respond({ data: scope });
    respond({ data: [phone] });
    respond({ success: true });
    mock.sync.mockResolvedValueOnce({
      ok: true,
      templateStatus: "UNAVAILABLE",
      phoneNumber: phone.display_phone_number,
    });
    const result = await completeSignup(missing);
    expect(result).toMatchObject({ ok: true, templateStatus: "UNAVAILABLE" });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(fetchMock.mock.calls[1]?.[0]).toContain("/debug_token?");
    expect(fetchMock.mock.calls[2]?.[0]).toContain("/12345/phone_numbers");
    expect(mock.settings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        connection_state: "connected",
        connected_phone_number: missing.expectedNumber,
        reminders_enabled: false,
        template_status: "CHECKING",
      }),
      expect.anything(),
    );
    expect(mock.settings.mock.invocationCallOrder[1]).toBeGreaterThan(
      mock.insert.mock.invocationCallOrder[0]!,
    );
    expect(mock.settings.mock.invocationCallOrder[1]).toBeLessThan(
      mock.sync.mock.invocationCallOrder[0]!,
    );
    expect(mock.create).not.toHaveBeenCalled();
  });
  it.each([
    { ...scope, is_valid: false },
    { ...scope, app_id: "764321" },
    { ...scope, granular_scopes: [] },
    {
      ...scope,
      granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["12345", "99999"] }],
    },
  ])("blocks invalid or ambiguous grants", async (data) => {
    respond({ access_token: token });
    respond({ data });
    await expect(completeSignup(missing)).rejects.toThrow("one WhatsApp account");
    expect(mock.insert).not.toHaveBeenCalled();
    expect(mock.settings).not.toHaveBeenCalled();
  });
  it("does not report success when the account write fails", async () => {
    success();
    mock.insert.mockResolvedValueOnce({ error: { message: token } });
    await expect(completeSignup(input)).rejects.toThrow("Could not save");
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.settings).toHaveBeenCalledOnce();
  });
  it("rechecks a saved number without a new login, duplicate insert or template submission", async () => {
    const row = {
      business_id: "shop",
      phone_number_id: phone.id,
      whatsapp_business_account_id: input.wabaId,
      display_phone_number: phone.display_phone_number,
      ...encryptWhatsappToken(token),
    };
    mock.saved.mockResolvedValueOnce({ data: row });
    mock.lookup.mockResolvedValueOnce({ data: [row] });
    respond({ data: [phone] });
    const result = await checkSavedConnection("shop");
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/12345/phone_numbers");
    expect(mock.insert).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(token);
  });
  it("does not write anything for a shop without a saved number", async () => {
    mock.saved.mockResolvedValueOnce({ data: null });
    expect(await checkSavedConnection("shop")).toMatchObject({
      ok: false,
      error: expect.stringContaining("No number saved"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mock.settings).not.toHaveBeenCalled();
  });
});

it("waits for a newly confirmed pending phone, exchanging the code only once", async () => {
  vi.useFakeTimers();
  try {
    respond({ access_token: token });
    respond({ data: [{ ...phone, status: "PENDING" }] });
    respond({ ...phone, status: "PENDING" });
    respond(phone);
    respond({ success: true });
    const result = completeSignup(accountOnly);
    await vi.advanceTimersByTimeAsync(1700);
    expect(await result).toMatchObject({ ok: true });
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("oauth/access_token"))).toHaveLength(
      1,
    );
    expect(mock.insert).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
it("keeps a disabled account paused during a recovery check", async () => {
  const row = {
    business_id: "shop",
    phone_number_id: phone.id,
    whatsapp_business_account_id: input.wabaId,
    display_phone_number: phone.display_phone_number,
    ...encryptWhatsappToken(token),
  };
  mock.saved.mockResolvedValueOnce({ data: row });
  mock.lookup.mockResolvedValueOnce({ data: [row] });
  mock.state.mockResolvedValueOnce({ data: { connection_state: "disabled" } });
  respond({ data: [phone] });
  expect(await checkSavedConnection("shop")).toMatchObject({
    ok: false,
    error: expect.stringContaining("disabled"),
  });
  expect(mock.sync).not.toHaveBeenCalled();
});
