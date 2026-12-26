import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const billPhotoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({
        businessId: z.string().uuid(),
        customerId: z.string().uuid(),
        billId: z.string().uuid(),
        jpeg: z
          .string()
          .max(2000000)
          .regex(/^[A-Za-z0-9+/]+=*$/)
          .optional(),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const [member, bill] = await Promise.all([
      context.supabase
        .from("business_members")
        .select("member_role")
        .eq("business_id", data.businessId)
        .eq("user_id", context.userId)
        .maybeSingle(),
      context.supabase
        .from("bills")
        .select("id")
        .eq("business_id", data.businessId)
        .eq("customer_id", data.customerId)
        .eq("id", data.billId)
        .maybeSingle(),
    ]);
    if (
      !bill.data ||
      !member.data ||
      !["owner", "admin"].includes(member.data.member_role.toLowerCase())
    )
      throw Error("Only a shop owner or admin can manage this bill photo.");
    const { storePhoto, loadPhoto } = await import("./bill-photo.server");
    if (data.jpeg) {
      await storePhoto(data, data.jpeg);
      return { jpeg: null };
    }
    const blob = await loadPhoto(data);
    return { jpeg: Buffer.from(await blob.arrayBuffer()).toString("base64") };
  });
