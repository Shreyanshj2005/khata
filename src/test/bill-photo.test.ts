import { it, expect, vi, afterEach } from "vitest";
import { photoHeader } from "@/lib/whatsapp.server";
import { PHOTO_TEMPLATE } from "@/lib/whatsapp-shared";
import { loadPhoto, verifyRecipient } from "@/lib/bill-photo.server";
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/bill-photo.server", () => ({ loadPhoto: vi.fn(), verifyRecipient: vi.fn() }));
const msg = {
  bill_id: "bill",
  business_id: "shop",
  customer_id: "customer",
  template_name: PHOTO_TEMPLATE,
  recipient: "919999999999",
  amount_due: 100,
  bill_number: "B1",
  business_name: "Shop",
  customer_name: "Customer",
  due_date: "2026-12-27",
  kind: "manual",
  id: "message",
  template_language: "en_US",
};
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
it("uses only the bill attached to this shop and customer and sends a Meta media ID", async () => {
  vi.mocked(loadPhoto).mockResolvedValue(new Blob(["test"], { type: "image/jpeg" }));
  const send = vi.fn().mockResolvedValue(Response.json({ id: "145" }));
  vi.stubGlobal("fetch", send);
  expect(await photoHeader(msg, "111", "fake")).toEqual([
    { type: "header", parameters: [{ type: "image", image: { id: "145" } }] },
  ]);
  expect(loadPhoto).toHaveBeenCalledWith({
    billId: "bill",
    businessId: "shop",
    customerId: "customer",
  });
  expect(verifyRecipient).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]?.[0]).toMatch(/111\/media$/);
});
it("blocks missing photos and changed recipients before upload", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  vi.mocked(loadPhoto)
    .mockRejectedValueOnce(Error("missing"))
    .mockResolvedValueOnce(new Blob(["test"]));
  await expect(photoHeader(msg, "111", "fake")).rejects.toThrow("missing");
  vi.mocked(verifyRecipient).mockRejectedValueOnce(Error("changed"));
  await expect(photoHeader(msg, "111", "fake")).rejects.toThrow("changed");
  expect(send).not.toHaveBeenCalled();
});
it("keeps text only shops unchanged", async () => {
  expect(
    await photoHeader({ ...msg, template_name: "khata_payment_reminder" }, "111", "fake"),
  ).toEqual([]);
  expect(loadPhoto).not.toHaveBeenCalled();
});
