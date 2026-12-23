import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { embeddedSignupFn } from "@/lib/whatsapp.functions";
import { launchSignup, loadMeta } from "@/lib/whatsapp-signup";

export function WhatsappConnect({
  businessId,
  refresh,
}: {
  businessId: string;
  refresh: () => Promise<void>;
}) {
  const request = useServerFn(embeddedSignupFn);
  const [stage, setStage] = useState<"ready" | "meta" | "saving">("ready");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const setup = useQuery({
    queryKey: ["embedded-signup", businessId],
    queryFn: async () => {
      const result = await request({ data: { action: "config", businessId } });
      if (!("config" in result) || !result.config) return null;
      if (!window.isSecureContext) throw Error("Open Khata over HTTPS to connect WhatsApp.");
      return { sdk: await loadMeta(result.config), configId: result.config.configId };
    },
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 300000,
  });
  async function connect() {
    if (!setup.data || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setStage("meta");
    setError("");
    try {
      const assets = await launchSignup(setup.data.sdk, setup.data.configId, controller.signal);
      if (controller.signal.aborted) return;
      setStage("saving");
      const result = await request({ data: { action: "connect", businessId, ...assets } });
      if (!("ok" in result)) throw Error("Please retry Meta sign-in.");
      if (!result.ok) throw Error(result.error);
      toast.success(
        "WhatsApp connected. " +
          (result.templateStatus === "NOT_CREATED"
            ? "Select Create reminder template below."
            : "Check template approval below."),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect. Try again.");
    } finally {
      active.current = null;
      setStage("ready");
      if (!controller.signal.aborted) await refresh();
    }
  }
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-3">
      <p className="font-semibold text-sm">Use your WhatsApp Business number</p>
      <p className="text-sm text-muted-foreground">
        Sign in with Facebook, select your business and confirm your number in WhatsApp. Keep your
        mobile account active.
      </p>
      {setup.isError ? (
        <>
          <p role="alert" className="text-sm">
            {setup.error.message}
          </p>
          <Button variant="outline" onClick={() => void setup.refetch()}>
            Retry
          </Button>
        </>
      ) : setup.data === null ? (
        <p role="status" className="text-sm">
          Meta sign-in is not configured yet. Ask your Khata administrator to finish setup.
        </p>
      ) : (
        <Button onClick={connect} disabled={!setup.data || stage !== "ready"}>
          <MessageCircle className="mr-2 size-4" />
          {stage === "meta"
            ? "Waiting for Meta…"
            : stage === "saving"
              ? "Checking number…"
              : setup.isPending
                ? "Loading…"
                : "Connect WhatsApp"}
        </Button>
      )}
      {stage === "meta" && (
        <Button variant="ghost" onClick={() => active.current?.abort()}>
          Cancel
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
