import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { billPhotoFn } from "@/lib/bill-photo.functions";
import { useBusiness } from "@/lib/business-context";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";

async function resize(file: File) {
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 15000000)
    throw Error("Choose a JPG or PNG up to 15 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Cannot read photo.");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.7, 0.6]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (jpeg && jpeg.length <= 2000000) return jpeg;
    }
    throw Error("Choose a smaller photo.");
  } finally {
    bitmap.close();
  }
}

export function BillPhoto({
  billId,
  customerId,
  label,
}: {
  billId: string;
  customerId: string;
  label: string;
}) {
  const { businessId, role } = useBusiness();
  const request = useServerFn(billPhotoFn);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState("");
  const [dirty, setDirty] = useState(false);
  if (!["owner", "admin"].includes(role.toLowerCase())) return null;
  async function action(mode: "load" | "save" | "pick", file?: File) {
    setBusy(true);
    try {
      if (mode === "pick" && file) {
        setImage(await resize(file));
        setDirty(true);
        return;
      }
      const result = await request({
        data: { businessId, billId, customerId, ...(mode === "save" ? { jpeg: image } : {}) },
      });
      if (mode === "load") setImage(result.jpeg ?? "");
      else toast.success("Bill photo saved.");
      setDirty(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open photo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          setImage("");
          setDirty(false);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="mb-3 ml-4">
          Bill photo
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Bill photo · {label}</DialogTitle>
          <DialogDescription>
            Check the customer and bill number. Saving replaces the photo for this bill’s WhatsApp
            reminders.
          </DialogDescription>
        </DialogHeader>
        <Button disabled={busy} variant="outline" onClick={() => action("load")}>
          View saved photo
        </Button>
        <input
          aria-label="Choose bill photo"
          disabled={busy}
          type="file"
          accept="image/jpeg,image/png"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void action("pick", file);
          }}
        />
        {image && (
          <img
            className="max-h-[45vh] w-full object-contain"
            alt={label}
            src={"data:image/jpeg;base64," + image}
          />
        )}
        <Button disabled={busy || !dirty} onClick={() => action("save")}>
          {busy ? "Working…" : "Save bill photo"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
