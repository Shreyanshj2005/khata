import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizeWhatsappNumber, isValidWhatsappRecipient } from "./whatsapp-shared";

const bucket = "khata-private-bill-photos-v1";
export type PhotoKey = { businessId: string; customerId: string; billId: string };
const path = (key: PhotoKey) => [key.businessId, key.customerId, key.billId + ".jpg"].join("/");

async function privateStore(create = false) {
  const storage = supabaseAdmin.storage;
  let result = await storage.getBucket(bucket);
  if (!result.data && create) {
    await storage.createBucket(bucket, {
      public: false,
      allowedMimeTypes: ["image/jpeg"],
      fileSizeLimit: 1500000,
    });
    result = await storage.getBucket(bucket);
  }
  if (result.data?.public !== false)
    throw Error("Private bill storage unavailable. Save a bill photo under Bills first.");
  return storage.from(bucket);
}

export async function storePhoto(key: PhotoKey, jpeg: string) {
  const bytes = Buffer.from(jpeg, "base64");
  if (
    bytes.length > 1500000 ||
    bytes.length < 100 ||
    bytes.readUIntBE(0, 3) !== 0xffd8ff ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    throw Error("Invalid bill photo.");
  const store = await privateStore(true);
  const { error } = await store.upload(path(key), bytes, {
    contentType: "image/jpeg",
    upsert: true,
    cacheControl: "0",
  });
  if (error) throw Error("Photo upload failed. Check private Supabase Storage.");
}

export async function loadPhoto(key: PhotoKey) {
  const store = await privateStore();
  const { data, error } = await store.download(path(key));
  if (error || !data || data.type !== "image/jpeg" || data.size > 1500000)
    throw Error("Bill photo unavailable. Check Bills → Bill photo before sending.");
  return data;
}

export async function verifyRecipient(key: PhotoKey, recipient: string, due: number) {
  const [bill, customer] = await Promise.all([
    supabaseAdmin
      .from("bill_balances")
      .select("balance_due")
      .eq("business_id", key.businessId)
      .eq("customer_id", key.customerId)
      .eq("bill_id", key.billId)
      .maybeSingle(),
    supabaseAdmin
      .from("customers")
      .select("mobile,whatsapp_number")
      .eq("business_id", key.businessId)
      .eq("id", key.customerId)
      .maybeSingle(),
  ]);
  if (
    !bill.data ||
    !customer.data ||
    !(due > 0) ||
    Number(bill.data.balance_due) !== Number(due) ||
    !isValidWhatsappRecipient(recipient) ||
    normalizeWhatsappNumber(customer.data.whatsapp_number || customer.data.mobile) !== recipient
  )
    throw Error("Customer, WhatsApp number or bill balance changed. Review the bill.");
}
