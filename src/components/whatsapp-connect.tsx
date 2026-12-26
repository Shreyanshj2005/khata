import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { embeddedSignupFn } from "@/lib/whatsapp.functions";
import { launchSignup, loadMeta, signupNumber } from "@/lib/whatsapp-signup";

type Step = "ready" | "meta" | "finish" | "number" | "saving";
export function WhatsappConnect({
  businessId,
  refresh,
  initialPhoto = false,
  initialNumber = "",
}: {
  businessId: string;
  refresh: () => Promise<void>;
  initialPhoto?: boolean;
  initialNumber?: string;
}) {
  const request = useServerFn(embeddedSignupFn);
  const [stage, setStage] = useState<Step>("ready");
  const [number, setNumber] = useState(initialNumber ? "+" + initialNumber : "");
  const [photo, setPhoto] = useState(initialPhoto);
  const [error, setError] = useState("");
  const [showRetry, setShowRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const phoneInput = useRef<HTMLInputElement>(null);
  const busy = stage !== "ready";
  useEffect(() => {
    if (stage !== "meta") return;
    const timer = window.setTimeout(() => setShowRetry(true), 4000);
    return () => window.clearTimeout(timer);
  }, [stage, attempt]);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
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
    const expectedNumber = signupNumber(number);
    if (!expectedNumber) {
      setError(
        "Enter a 10-digit Indian number or an international number starting with + and the country code.",
      );
      phoneInput.current?.focus();
      return;
    }
    const controller = new AbortController();
    let stageReachedServer = false;
    active.current = controller;
    setShowRetry(false);
    setAttempt((n) => n + 1);
    setStage("meta");
    setError("");
    try {
      // Launch in the click handler. Awaiting a network call first can block the popup.
      const assets = await launchSignup(
        setup.data.sdk,
        setup.data.configId,
        controller.signal,
        (step) => {
          if (active.current === controller) setStage(step);
        },
      );
      if (controller.signal.aborted) return;
      stageReachedServer = true;
      setStage("saving");
      const result = await request({
        data: {
          action: "connect",
          businessId,
          ...assets,
          expectedNumber,
          reminderFormat: photo ? "photo" : "text",
        },
      });
      if (active.current !== controller) return;
      if (!("ok" in result)) throw Error("Please retry Meta sign-in.");
      if (!result.ok) throw Error(result.error);
      if ("warning" in result && result.warning) toast.warning(result.warning);
      else
        toast.success(
          result.templateStatus === "APPROVED"
            ? "WhatsApp connected. Your template is approved. Automatic reminders are off."
            : "WhatsApp connected. Check the reminder status below.",
        );
    } catch (e) {
      if (active.current === controller)
        setError(e instanceof Error ? e.message : "Could not connect. Try again.");
    } finally {
      if (active.current === controller) {
        if (stageReachedServer)
          await refresh().catch(() => setError("Refresh this page to check your connection."));
        if (active.current === controller) {
          active.current = null;
          setStage("ready");
        }
      }
    }
  }
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-3">
      <h3 className="font-semibold text-sm">Connect your shop’s WhatsApp Business number</h3>
      {setup.isError ? (
        <>
          <p role="alert" className="text-sm">
            {setup.error.message}
          </p>
          <Button type="button" variant="outline" onClick={() => void setup.refetch()}>
            Retry
          </Button>
        </>
      ) : setup.data === null ? (
        <p role="status" className="text-sm">
          Meta sign-in is not configured yet. Ask your Khata administrator to finish setup.
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="sender-number">WhatsApp Business number</Label>
            <Input
              ref={phoneInput}
              id="sender-number"
              type="tel"
              autoComplete="tel"
              value={number}
              disabled={busy}
              placeholder="e.g. +91 98765 43210"
              maxLength={28}
              onChange={(e) => {
                setNumber(e.target.value);
                setError("");
              }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={photo}
              disabled={busy}
              onChange={(e) => setPhoto(e.target.checked)}
            />
            Include each bill’s photo
          </label>
          {photo && (
            <p className="text-xs text-muted-foreground">
              Upload one photo per bill under Bills. Reminders without a photo will be skipped.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Sign in with the Facebook account that manages your shop. Select the same number,
            confirm in WhatsApp Business and click <strong>Finish</strong>.
          </p>
          <Button type="submit" disabled={!setup.data || busy} className="w-full sm:w-auto">
            {busy ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <MessageCircle className="mr-2 size-4" />
            )}
            {stage === "saving"
              ? "Checking number…"
              : busy
                ? "Waiting for Meta…"
                : setup.isPending
                  ? "Loading…"
                  : "Connect WhatsApp"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Connecting submits a {photo ? "bill photo" : "text"} reminder template to Meta if
            needed. No customer messages will be sent during setup.
          </p>
        </form>
      )}
      {busy && (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            {stage === "saving"
              ? "Checking your number and preparing the reminder template. Keep this page open."
              : stage === "finish"
                ? "Return to the Facebook window and click Finish. Closing it can interrupt setup."
                : stage === "number"
                  ? "Waiting for Facebook to confirm your number. Complete verification in WhatsApp Business."
                  : "Continue in the Facebook window. Keep WhatsApp Business open on your phone."}
          </p>
          {stage === "meta" && showRetry && (
            <div className="rounded-lg border bg-background p-3 text-sm">
              <p>No window? Allow pop-ups for this site and open Khata in Chrome or Safari.</p>
              <Button
                type="button"
                className="mt-2"
                variant="outline"
                onClick={() => {
                  active.current?.abort();
                  active.current = null;
                  void connect();
                }}
              >
                Open Facebook again
              </Button>
            </div>
          )}
          {stage !== "saving" && (
            <Button type="button" variant="ghost" onClick={() => active.current?.abort()}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
