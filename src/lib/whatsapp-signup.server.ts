import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptWhatsappToken, encryptWhatsappToken } from "./whatsapp-crypto.server";
import { PHOTO_TEMPLATE, WHATSAPP_TEMPLATE_NAME } from "./whatsapp-shared";
import { createWhatsappReminderTemplate, syncWhatsappSetup } from "./whatsapp.server";

export function signupConfig() {
  const appId = process.env["META_APP_ID"]?.trim();
  const configId = process.env["META_WHATSAPP_CONFIG_ID"]?.trim();
  const version = process.env["META_GRAPH_API_VERSION"] || "v23.0";
  const secret = process.env["META_APP_SECRET"];
  if (
    !appId ||
    !configId ||
    ![appId, configId].every((v) => /^\d{3,32}$/.test(v)) ||
    !/^v\d+\.\d+$/.test(version) ||
    !secret ||
    secret.startsWith("YOUR_") ||
    !process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    !process.env["SUPABASE_URL"] ||
    !/^[\da-f]{64}$/i.test(process.env["WHATSAPP_TOKEN_ENCRYPTION_KEY"] || "")
  )
    return null;
  return { appId, configId, version };
}
type Signup = {
  businessId: string;
  code: string;
  phoneNumberId?: string | undefined;
  expectedNumber?: string | undefined;
  reminderFormat?: "text" | "photo" | undefined;
  wabaId?: string | undefined;
  coexistence: boolean;
};
export class SignupError extends Error {}
async function graph(version: string, path: string, options: RequestInit, message: string) {
  try {
    const res = await fetch("https://graph.facebook.com/" + version + "/" + path, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json();
    if (res.ok) return json as unknown;
    const code = json?.error?.code;
    if (Number.isSafeInteger(code))
      throw new SignupError(
        message +
          " (Meta " +
          code +
          ")" +
          ([10, 200].includes(code) ? " Check business admin access and app permissions." : ""),
      );
  } catch (error) {
    if (error instanceof SignupError) throw error;
    /* Never surface provider payloads or credentials. */
  }
  throw new SignupError(message);
}
const phoneSchema = z.object({
  id: z.string().regex(/^\d{3,32}$/),
  display_phone_number: z.string().nullish(),
  is_on_biz_app: z.boolean().nullish(),
  platform_type: z.string().nullish(),
  status: z.string().nullish(),
});
const listSchema = z.object({
  data: z.array(phoneSchema),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string().optional() }).optional(),
    })
    .optional(),
});
type Phone = z.infer<typeof phoneSchema>;
const digits = (phone: Phone) => phone.display_phone_number?.replace(/\D/g, "");

// Use only the account explicitly granted to this app. Never choose the
// first business returned by Meta, nor use a number typed as proof of ownership.
async function sharedAccount(cfg: NonNullable<ReturnType<typeof signupConfig>>, token: string) {
  const help =
    "Facebook did not confirm one WhatsApp account. Sign in as the shop admin and select only this shop’s account.";
  const result = await graph(
    cfg.version,
    "debug_token?" + new URLSearchParams({ input_token: token }),
    {
      method: "GET",
      cache: "no-store",
      headers: { Authorization: "Bearer " + cfg.appId + "|" + process.env["META_APP_SECRET"] },
    },
    help,
  );
  const parsed = z
    .object({
      data: z.object({
        is_valid: z.literal(true),
        app_id: z.literal(cfg.appId),
        granular_scopes: z.array(
          z.object({
            scope: z.string(),
            target_ids: z.array(z.string().regex(/^\d{3,32}$/)).optional(),
          }),
        ),
      }),
    })
    .safeParse(result);
  if (!parsed.success) throw new SignupError(help);
  const ids = new Set(
    parsed.data.data.granular_scopes
      .filter((s) => s.scope === "whatsapp_business_management")
      .flatMap((s) => s.target_ids ?? []),
  );
  if (ids.size !== 1) throw new SignupError(help);
  return [...ids][0]!;
}
async function checkConnection(input: { businessId: string; wabaId: string }, phoneId: string) {
  const { data, error } = await supabaseAdmin
    .from("whatsapp_accounts")
    .select("business_id,phone_number_id,whatsapp_business_account_id")
    .or("business_id.eq." + input.businessId + ",phone_number_id.eq." + phoneId);
  if (error)
    throw new SignupError(
      "Cannot check WhatsApp connections. Ask your administrator to check database setup.",
    );
  if (
    data.some(
      (row) =>
        row.business_id !== input.businessId ||
        row.phone_number_id !== phoneId ||
        row.whatsapp_business_account_id !== input.wabaId,
    )
  )
    throw new SignupError(
      "This shop or number already has another connection. Check it before switching.",
    );
  return data.length > 0;
}

async function verifySender(
  input: Pick<Signup, "coexistence" | "phoneNumberId" | "expectedNumber">,
  version: string,
  wabaId: string,
  headers: { Authorization: string },
) {
  const invalid = "Meta could not confirm this number for the selected WhatsApp account.";
  const mismatch =
    "The number in Khata does not match the one in Facebook. Check the country code and select the same business number.";
  const fields = "id,display_phone_number,is_on_biz_app,platform_type,status";
  // Never guess the first number in a multi-number account. Follow only the
  // opaque cursor and reject incomplete or ambiguous account-only lookups.
  let after = "";
  let phone: Phone | undefined;
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({ fields, limit: "100" });
    if (after) params.set("after", after);
    const list = listSchema.safeParse(
      await graph(version, wabaId + "/phone_numbers?" + params, { headers }, invalid),
    );
    if (!list.success) throw new SignupError(invalid);
    for (const candidate of list.data.data) {
      if (
        input.phoneNumberId
          ? candidate.id !== input.phoneNumberId
          : digits(candidate) !== input.expectedNumber
      )
        continue;
      if (phone && phone.id !== candidate.id)
        throw new SignupError(
          "More than one Meta phone record matches. Ask your administrator to check WhatsApp Manager.",
        );
      phone = candidate;
    }
    if ((phone && input.phoneNumberId) || !list.data.paging?.next) break;
    after = list.data.paging.cursors?.after || "";
    if (!after || page === 9) throw new SignupError(invalid);
  }
  if (!phone) throw new SignupError(input.phoneNumberId ? invalid : mismatch);
  if (input.expectedNumber && digits(phone) && digits(phone) !== input.expectedNumber)
    throw new SignupError(mismatch);
  if (
    !phone.platform_type ||
    phone.status !== "CONNECTED" ||
    (input.coexistence && phone.is_on_biz_app == null) ||
    (input.expectedNumber && !digits(phone))
  ) {
    // Meta may still be processing a newly confirmed number. Recheck
    // only the same phone, without repeating OAuth, subscription or writes.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
      const detail = phoneSchema.safeParse(
        await graph(version, phone.id + "?fields=" + fields, { headers }, invalid),
      );
      if (!detail.success || detail.data.id !== phone.id) throw new SignupError(invalid);
      phone = { ...phone, ...detail.data };
      if (input.expectedNumber && digits(phone) && digits(phone) !== input.expectedNumber)
        throw new SignupError(mismatch);
      if (phone.status !== "PENDING") break;
    }
  }
  if (input.expectedNumber && digits(phone) !== input.expectedNumber)
    throw new SignupError(mismatch);
  if (
    phone.platform_type !== "CLOUD_API" ||
    phone.status !== "CONNECTED" ||
    (input.coexistence && !phone.is_on_biz_app)
  ) {
    throw new SignupError(
      "Finish number verification in Meta and WhatsApp Business, then reconnect. Keep your mobile account active.",
    );
  }
  return phone;
}

// A recovery check works only with credentials already stored for this shop.
// Never request another login code or reconnect a different sender here.
export async function checkSavedConnection(businessId: string) {
  try {
    const { data: account, error } = await supabaseAdmin
      .from("whatsapp_accounts")
      .select("*")
      .eq("business_id", businessId)
      .maybeSingle();
    if (error) throw Error();
    if (!account)
      throw new SignupError(
        "No number saved yet. Enter your shop number and tap Connect WhatsApp.",
      );
    const phoneNumberId = account.phone_number_id,
      wabaId = account.whatsapp_business_account_id;
    const version = process.env["META_GRAPH_API_VERSION"] || "v23.0";
    if (
      !/^v\d+\.\d+$/.test(version) ||
      ![phoneNumberId, wabaId].every((id) => /^\d{3,32}$/.test(id))
    )
      throw Error();
    if (!(await checkConnection({ businessId, wabaId }, phoneNumberId))) throw Error();
    const phone = await verifySender(
      {
        phoneNumberId,
        coexistence: false,
        expectedNumber: account.display_phone_number?.replace(/\D/g, "") || undefined,
      },
      version,
      wabaId,
      { Authorization: "Bearer " + decryptWhatsappToken(account) },
    );
    if (!digits(phone))
      throw new SignupError(
        "Meta could not confirm the saved number. Check the shop’s WhatsApp Business account.",
      );
    const state = await supabaseAdmin
      .from("whatsapp_settings")
      .select("connection_state")
      .eq("business_id", businessId)
      .maybeSingle();
    if (state.error) throw Error();
    if (state.data?.connection_state === "disabled")
      throw new SignupError(
        "Meta has disabled this connection. Ask the shop admin to check WhatsApp Manager.",
      );
    // Another tab may have finished while this page was open. Do not
    // reset the reminder switch on an already connected account.
    if (state.data?.connection_state === "connected") return await syncWhatsappSetup(businessId);
    return await syncWhatsappSetup(businessId, undefined, {
      phoneNumberId,
      wabaId,
      display: phone.display_phone_number!,
    });
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof SignupError
          ? error.message
          : "Could not check your saved number. Ask the shop admin to check the connection.",
    };
  }
}

export async function verifySignup(input: Signup) {
  const partial = !input.wabaId || !input.phoneNumberId;
  if (partial && (!input.coexistence || !input.expectedNumber))
    throw new SignupError("Enter your shop’s WhatsApp Business number and reconnect.");
  const prechecked =
    input.phoneNumberId && input.wabaId
      ? await checkConnection({ ...input, wabaId: input.wabaId }, input.phoneNumberId)
      : undefined;
  const cfg = signupConfig();
  if (!cfg) throw new SignupError("Ask your administrator to finish Meta setup.");
  const fail = "Meta sign-in expired or failed. Please connect again.";
  // Meta's server-to-server exchange uses GET. Never log this URL, forward
  // provider errors or expose the token or secret in a browser response.
  const exchange = new URLSearchParams({
    client_id: cfg.appId,
    client_secret: process.env["META_APP_SECRET"]!,
    code: input.code,
  });
  const auth = z
    .object({ access_token: z.string().min(20) })
    .safeParse(
      await graph(
        cfg.version,
        "oauth/access_token?" + exchange,
        { method: "GET", cache: "no-store" },
        fail,
      ),
    );
  if (!auth.success) throw new SignupError(fail);
  const token = auth.data.access_token;
  const wabaId = input.wabaId ?? (await sharedAccount(cfg, token));
  const headers = { Authorization: "Bearer " + token };
  const phone = await verifySender(input, cfg.version, wabaId, headers);
  const existing = prechecked ?? (await checkConnection({ ...input, wabaId }, phone.id));
  const failed =
    "Could not subscribe to WhatsApp updates. Check the Meta app permissions and webhook.";
  const subscription = await graph(
    cfg.version,
    wabaId + "/subscribed_apps",
    { method: "POST", headers },
    failed,
  );
  if (!z.object({ success: z.literal(true) }).safeParse(subscription).success)
    throw new SignupError(failed);
  return {
    encrypted: encryptWhatsappToken(token),
    phoneNumberId: phone.id,
    existing,
    wabaId,
    display: phone.display_phone_number ?? null,
  };
}
export async function completeSignup(input: Signup) {
  const { encrypted, phoneNumberId, existing, wabaId, display } = await verifySignup(input);
  const accounts = () => supabaseAdmin.from("whatsapp_accounts");
  const stamp = new Date().toISOString();
  const settings = await supabaseAdmin.from("whatsapp_settings").upsert(
    {
      business_id: input.businessId,
      reminders_enabled: false,
      updated_at: stamp,
      ...(input.reminderFormat
        ? {
            template_name:
              input.reminderFormat === "photo" ? PHOTO_TEMPLATE : WHATSAPP_TEMPLATE_NAME,
            template_status: "NOT_CREATED",
          }
        : {}),
    },
    { onConflict: "business_id" },
  );
  if (settings.error) throw new SignupError("Could not pause reminders. Check shop settings.");
  const row = {
    business_id: input.businessId,
    phone_number_id: phoneNumberId,
    whatsapp_business_account_id: wabaId,
    display_phone_number: display,
    ...encrypted,
    updated_at: stamp,
  };
  const saved = existing
    ? await accounts()
        .update(row)
        .eq("business_id", input.businessId)
        .eq("phone_number_id", phoneNumberId)
        .eq("whatsapp_business_account_id", wabaId)
        .select("business_id")
        .single()
    : await accounts().insert(row);
  if (saved.error)
    throw new SignupError("Could not save this connection. Refresh the page and try again.");
  // Publish the verified number before the potentially slow template lookup.
  // A lookup error must not ask the owner to sign in again or allow sending.
  const linked = await supabaseAdmin.from("whatsapp_settings").upsert(
    {
      business_id: input.businessId,
      connection_state: "connected",
      connected_phone_number: display?.replace(/\D/g, "") || null,
      template_status: "CHECKING",
      reminders_enabled: false,
      last_setup_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "business_id" },
  );
  if (linked.error)
    throw new SignupError("Number saved. Tap Check connection to refresh the status.");
  const status = await syncWhatsappSetup(input.businessId, undefined, {
    phoneNumberId,
    wabaId,
    display,
  });
  if (!status.ok)
    return {
      ok: false as const,
      error: "Number saved. Use Check WhatsApp setup to retry the template check.",
    };
  if (status.templateStatus === "UNAVAILABLE")
    return {
      ok: true as const,
      phoneNumber: status.phoneNumber,
      templateStatus: status.templateStatus,
      warning: "WhatsApp connected. Tap Check WhatsApp setup to retry the reminder check.",
    };
  let templateStatus = status.templateStatus;
  if (input.reminderFormat && templateStatus === "NOT_CREATED") {
    try {
      const created = await createWhatsappReminderTemplate(input.businessId);
      templateStatus = created.templateStatus;
    } catch {
      // The number is connected. Keep a separate retry for template creation.
      // A lost response may mean Meta already has a pending template.
      return {
        ok: true as const,
        phoneNumber: status.phoneNumber,
        templateStatus,
        warning: "Number connected. Check WhatsApp setup before retrying template submission.",
      };
    }
  }
  return { ok: true as const, phoneNumber: status.phoneNumber, templateStatus };
}
