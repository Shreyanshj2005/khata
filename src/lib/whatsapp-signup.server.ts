import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { encryptWhatsappToken } from "./whatsapp-crypto.server";
import { syncWhatsappSetup } from "./whatsapp.server";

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
  phoneNumberId: string;
  wabaId: string;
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
export async function verifySignup(input: Signup) {
  const cfg = signupConfig();
  if (!cfg) throw new SignupError("Ask your administrator to finish Meta setup.");
  const fail = "Meta sign-in expired or failed. Please connect again.";
  const auth = z.object({ access_token: z.string().min(20) }).safeParse(
    await graph(
      cfg.version,
      "oauth/access_token",
      {
        method: "POST",
        body: new URLSearchParams({
          client_id: cfg.appId,
          client_secret: process.env["META_APP_SECRET"]!,
          code: input.code,
        }),
      },
      fail,
    ),
  );
  if (!auth.success) throw new SignupError(fail);
  const token = auth.data.access_token;
  const headers = { Authorization: "Bearer " + token };
  const invalid = "Meta could not confirm this number for the selected WhatsApp account.";
  // Follow only opaque cursors on the original Graph host.
  let after = "";
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({
      fields: "id,display_phone_number,is_on_biz_app,platform_type,status",
      limit: "100",
    });
    if (after) params.set("after", after);
    const list = z
      .object({
        data: z.array(
          z.object({
            id: z.string(),
            display_phone_number: z.string().optional(),
            is_on_biz_app: z.boolean().optional(),
            platform_type: z.string().optional(),
            status: z.string().optional(),
          }),
        ),
        paging: z
          .object({
            next: z.string().optional(),
            cursors: z.object({ after: z.string().optional() }).optional(),
          })
          .optional(),
      })
      .safeParse(
        await graph(cfg.version, input.wabaId + "/phone_numbers?" + params, { headers }, invalid),
      );
    if (!list.success) throw new SignupError(invalid);
    const phone = list.data.data.find((p) => p.id === input.phoneNumberId);
    if (phone) {
      let verified = phone;
      if (
        !phone.platform_type ||
        phone.status !== "CONNECTED" ||
        (input.coexistence && phone.is_on_biz_app === undefined)
      ) {
        // Some WhatsApp account lists omit the phone-level fields.
        const info = await graph(
          cfg.version,
          input.phoneNumberId + "?fields=id,status,platform_type,is_on_biz_app",
          { headers },
          invalid,
        );
        const detail = z
          .object({
            id: z.literal(input.phoneNumberId),
            status: z.string(),
            platform_type: z.string(),
            is_on_biz_app: z.boolean().optional(),
          })
          .safeParse(info);
        if (!detail.success) throw new SignupError(invalid);
        verified = detail.data;
      }
      if (
        verified.platform_type !== "CLOUD_API" ||
        verified.status !== "CONNECTED" ||
        (input.coexistence && !verified.is_on_biz_app)
      )
        throw new SignupError(
          "Finish number verification in Meta and WhatsApp Business, then reconnect. Keep your mobile account active.",
        );
      const failed =
        "Could not subscribe to WhatsApp updates. Check the Meta app permissions and webhook.";
      const subscription = await graph(
        cfg.version,
        input.wabaId + "/subscribed_apps",
        { method: "POST", headers },
        failed,
      );
      if (!z.object({ success: z.literal(true) }).safeParse(subscription).success)
        throw new SignupError(failed);
      return encryptWhatsappToken(token);
    }
    after = list.data.paging?.cursors?.after || "";
    if (!list.data.paging?.next || !after) break;
  }
  throw new SignupError(invalid);
}
export async function completeSignup(input: Signup) {
  const accounts = () => supabaseAdmin.from("whatsapp_accounts");
  const existing = await accounts()
    .select("business_id,phone_number_id,whatsapp_business_account_id")
    .or("business_id.eq." + input.businessId + ",phone_number_id.eq." + input.phoneNumberId);
  if (existing.error)
    throw new SignupError(
      "Cannot check WhatsApp connections. Ask your administrator to check database setup.",
    );
  if (
    existing.data.some(
      (row) =>
        row.business_id !== input.businessId ||
        row.phone_number_id !== input.phoneNumberId ||
        row.whatsapp_business_account_id !== input.wabaId,
    )
  )
    throw new SignupError(
      "This shop or number already has another connection. Check it before switching.",
    );
  const encrypted = await verifySignup(input);
  const stamp = new Date().toISOString();
  const settings = await supabaseAdmin
    .from("whatsapp_settings")
    .upsert(
      { business_id: input.businessId, reminders_enabled: false, updated_at: stamp },
      { onConflict: "business_id" },
    );
  if (settings.error) throw new SignupError("Could not pause reminders. Check shop settings.");
  const row = {
    business_id: input.businessId,
    phone_number_id: input.phoneNumberId,
    whatsapp_business_account_id: input.wabaId,
    ...encrypted,
    updated_at: stamp,
  };
  const saved = existing.data.length
    ? await accounts()
        .update(row)
        .eq("business_id", input.businessId)
        .eq("phone_number_id", input.phoneNumberId)
        .eq("whatsapp_business_account_id", input.wabaId)
        .select("business_id")
        .single()
    : await accounts().insert(row);
  if (saved.error)
    throw new SignupError("Could not save this connection. Refresh the page and try again.");
  const status = await syncWhatsappSetup(input.businessId);
  if (!status.ok)
    return {
      ok: false as const,
      error: "Number saved. Use Check WhatsApp setup to retry the template check.",
    };
  return {
    ok: true as const,
    phoneNumber: status.phoneNumber,
    templateStatus: status.templateStatus,
  };
}
