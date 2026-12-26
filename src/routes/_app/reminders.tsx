import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Clock3, MessageCircle, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";

import { WhatsappConnect } from "@/components/whatsapp-connect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBusiness } from "@/lib/business-context";
import { formatDate } from "@/lib/money";
import { whatsappOverviewQueryOptions } from "@/lib/queries";
import {
  connectWhatsappAccountFn,
  createWhatsappTemplateFn,
  disconnectWhatsappAccountFn,
  setWhatsappAutomationFn,
  syncWhatsappSetupFn,
} from "@/lib/whatsapp.functions";
import { PHOTO_TEMPLATE, reminderKindLabel, whatsappStatusLabel } from "@/lib/whatsapp-shared";

export const Route = createFileRoute("/_app/reminders")({
  head: () => ({
    meta: [
      { title: "WhatsApp reminders · Digital Udhaar Khata" },
      {
        name: "description",
        content: "Automatic WhatsApp payment reminders and their delivery history.",
      },
      { property: "og:title", content: "WhatsApp reminders · Digital Udhaar Khata" },
      {
        property: "og:description",
        content: "Automatic WhatsApp payment reminders and their delivery history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RemindersPage,
});

function RemindersPage() {
  const business = useBusiness();
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(whatsappOverviewQueryOptions(business.businessId));
  const settings = data.settings;
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [whatsappBusinessAccountId, setWhatsappBusinessAccountId] = useState("");
  const [accessToken, setAccessToken] = useState("");

  const connectAccount = useServerFn(connectWhatsappAccountFn);
  const disconnectAccount = useServerFn(disconnectWhatsappAccountFn);
  const syncSetup = useServerFn(syncWhatsappSetupFn);
  const createTemplate = useServerFn(createWhatsappTemplateFn);
  const setAutomation = useServerFn(setWhatsappAutomationFn);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["whatsapp", business.businessId] });
  };

  const connectMutation = useMutation({
    mutationFn: connectAccount,
    onSuccess: async (result) => {
      setAccessToken("");
      toast.success(
        `WhatsApp connected${result.phoneNumber ? `: ${result.phoneNumber}` : ""}. Template status: ${result.templateStatus}.`,
      );
      await refresh();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not connect WhatsApp."),
  });

  const disconnectMutation = useMutation({
    mutationFn: disconnectAccount,
    onSuccess: async () => {
      toast.success("WhatsApp account disconnected.");
      await refresh();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not disconnect WhatsApp."),
  });

  const syncMutation = useMutation({
    mutationFn: syncSetup,
    onSuccess: async (result) => {
      if (result.ok) {
        toast.success(
          result.templateStatus === "APPROVED"
            ? "WhatsApp is connected and the reminder template is approved."
            : `WhatsApp is connected. Template status: ${result.templateStatus}.`,
        );
      } else {
        toast.error(result.error);
      }
      await refresh();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not check WhatsApp."),
  });

  const templateMutation = useMutation({
    mutationFn: createTemplate,
    onSuccess: async (result) => {
      if (result.ok) {
        toast.success(
          "Reminder template submitted to Meta for review. Approval can take up to 48 hours.",
        );
      } else {
        toast.error(result.error);
      }
      await refresh();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not create the template."),
  });

  const automationMutation = useMutation({
    mutationFn: setAutomation,
    onSuccess: async (result) => {
      if (result.ok) {
        toast.success(
          result.enabled ? "Automatic reminders are on." : "Automatic reminders are off.",
        );
      } else {
        toast.error(result.error);
      }
      await refresh();
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not update reminders."),
  });

  const canManage = ["owner", "admin"].includes(business.role.toLowerCase());
  const connected = settings?.connection_state === "connected";
  const approved = settings?.template_status === "APPROVED";
  const photo = settings?.template_name === PHOTO_TEMPLATE;
  const canEnable = connected && approved;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">WhatsApp reminders</h1>
          <p className="text-sm text-muted-foreground">
            Remind customers about unpaid bills and track every delivery update.
          </p>
        </div>
        <Badge variant={canEnable ? "default" : "secondary"}>
          {settings?.reminders_enabled && canEnable
            ? "Enabled"
            : canEnable
              ? "Off"
              : "Setup required"}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="h-5 w-5 text-primary" />
            WhatsApp Business setup
          </CardTitle>
          <CardDescription>
            Sending stays off until a WhatsApp Business account is connected and Meta approves the
            template.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {canManage ? (
            <>
              {connected ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/40 p-4">
                  <p className="text-sm font-medium">
                    Connected{" "}
                    {settings?.connected_phone_number ? "+" + settings.connected_phone_number : ""}
                  </p>
                  {connected ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disconnectMutation.isPending}
                      onClick={() =>
                        window.confirm("Disconnect WhatsApp and stop automatic reminders?") &&
                        disconnectMutation.mutate({ data: { businessId: business.businessId } })
                      }
                    >
                      Disconnect
                    </Button>
                  ) : null}
                </div>
              ) : (
                <WhatsappConnect
                  key={business.businessId}
                  businessId={business.businessId}
                  refresh={refresh}
                />
              )}
              <details>
                <summary className="cursor-pointer text-xs text-muted-foreground">
                  Advanced setup for administrators
                </summary>
                <form
                  className="grid gap-3 rounded-xl border border-border p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    connectMutation.mutate({
                      data: {
                        businessId: business.businessId,
                        phoneNumberId,
                        whatsappBusinessAccountId,
                        accessToken,
                      },
                    });
                  }}
                >
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      Connect this shop's own WhatsApp number
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Enter the Meta WhatsApp Cloud API details for this business. The access token
                      is encrypted on the server and never returned to the browser.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="wa-phone-id">Phone Number ID</Label>
                      <Input
                        id="wa-phone-id"
                        value={phoneNumberId}
                        onChange={(event) => setPhoneNumberId(event.target.value)}
                        placeholder="Meta Phone Number ID"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="wa-waba-id">WhatsApp Business Account ID</Label>
                      <Input
                        id="wa-waba-id"
                        value={whatsappBusinessAccountId}
                        onChange={(event) => setWhatsappBusinessAccountId(event.target.value)}
                        placeholder="Meta WABA ID"
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wa-access-token">System User Access Token</Label>
                    <Input
                      id="wa-access-token"
                      type="password"
                      autoComplete="off"
                      value={accessToken}
                      onChange={(event) => setAccessToken(event.target.value)}
                      placeholder={
                        connected
                          ? "Enter a new token only to replace it"
                          : "Paste the Meta access token"
                      }
                      required
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={connectMutation.isPending}>
                      {connectMutation.isPending
                        ? "Connecting…"
                        : connected
                          ? "Update WhatsApp connection"
                          : "Connect manually"}
                    </Button>
                  </div>
                </form>
              </details>
            </>
          ) : (
            <p className="text-sm">Only the shop owner or an admin can manage WhatsApp.</p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <SetupStep
              number="1"
              title="Connect WhatsApp"
              detail={
                connected
                  ? "WhatsApp Business is connected."
                  : "Sign in with Meta and confirm your business number."
              }
              complete={connected}
            />
            <SetupStep
              number="2"
              title="Template approval"
              detail={
                approved
                  ? "Meta approved the reminder template."
                  : `Current status: ${settings?.template_status ?? "NOT_CREATED"}. Review can take up to 48 hours.`
              }
              complete={approved}
            />
            <SetupStep
              number="3"
              title="Start reminders"
              detail={
                settings?.reminders_enabled
                  ? "Automatic reminders are on."
                  : "Turn on automation after approval."
              }
              complete={Boolean(settings?.reminders_enabled && canEnable)}
            />
          </div>

          <div className="rounded-xl border p-4 space-y-2">
            <Label htmlFor="bill-mode" className="flex items-center gap-3">
              <Switch
                id="bill-mode"
                checked={photo}
                disabled={
                  !canManage ||
                  !connected ||
                  syncMutation.isPending ||
                  templateMutation.isPending ||
                  Boolean(settings?.reminders_enabled)
                }
                onCheckedChange={(value) =>
                  syncMutation.mutate({ data: { businessId: business.businessId, photo: value } })
                }
              />
              Send bill photo with reminder
            </Label>
            <p className="text-sm text-muted-foreground">
              Pause automation before changing format. For photos, upload the correct image under
              Bills → Bill photo for each bill, then create the photo template below. Missing photos
              cancel that reminder. After uploading, send it manually.
            </p>
          </div>
          {settings?.last_setup_error ? (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {settings.last_setup_error}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!canManage || syncMutation.isPending}
              onClick={() => syncMutation.mutate({ data: { businessId: business.businessId } })}
            >
              <RefreshCw
                className={syncMutation.isPending ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"}
              />
              {syncMutation.isPending ? "Checking…" : "Check WhatsApp setup"}
            </Button>
            <Button
              variant="outline"
              disabled={
                !canManage ||
                !connected ||
                syncMutation.isPending ||
                templateMutation.isPending ||
                settings?.template_status === "PENDING" ||
                approved
              }
              onClick={() => templateMutation.mutate({ data: { businessId: business.businessId } })}
            >
              <Send className="mr-2 h-4 w-4" />
              {settings?.template_status === "PENDING"
                ? "Waiting for Meta review"
                : approved
                  ? "Template approved"
                  : templateMutation.isPending
                    ? "Submitting…"
                    : photo
                      ? "Create bill photo template"
                      : "Create reminder template"}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">Automatic payment reminders</p>
              <p className="text-xs text-muted-foreground">
                {canEnable
                  ? "Requires a running scheduler. Confirm all intended recipients have opted in. Blank WhatsApp numbers use the mobile number."
                  : "Available after connection and template approval."}
              </p>
            </div>
            <Switch
              aria-label="Automatic payment reminders"
              checked={Boolean(settings?.reminders_enabled && canEnable)}
              disabled={!canManage || !canEnable || automationMutation.isPending}
              onCheckedChange={(enabled) =>
                automationMutation.mutate({ data: { businessId: business.businessId, enabled } })
              }
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Reminder schedule</CardTitle>
          <CardDescription>One automatic reminder per bill at each stage.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <ScheduleItem
            title="One day before due"
            detail="A gentle reminder before payment is due."
          />
          <ScheduleItem
            title="On the due date"
            detail="A follow-up on the day payment is expected."
          />
          <ScheduleItem
            title="One day overdue"
            detail="One final automatic follow-up after the due date."
          />
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Reminders stop as soon as the bill is fully paid. You can still send a manual reminder
            from the customer page.
          </p>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Delivery history</h2>
          <p className="text-sm text-muted-foreground">Latest automatic and manual reminders.</p>
        </div>
        {data.messages.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No WhatsApp reminders yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {data.messages.map((message) => (
              <li key={message.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {message.customerName} · {message.billNumber}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {reminderKindLabel(message.kind)} · {formatDate(message.created_at)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      ["failed", "unknown"].includes(message.status) ? "destructive" : "secondary"
                    }
                  >
                    {whatsappStatusLabel(message.status)}
                  </Badge>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{message.message_preview}</p>
                {message.last_error ? (
                  <p className="mt-2 text-xs text-destructive">{message.last_error}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SetupStep({
  number,
  title,
  detail,
  complete,
}: {
  number: string;
  title: string;
  detail: string;
  complete: boolean;
}) {
  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex items-center gap-2">
        {complete ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
        ) : (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
            {number}
          </span>
        )}
        <p className="text-sm font-medium text-foreground">{title}</p>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function ScheduleItem({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-lg bg-muted p-3">
      <Clock3 className="mb-2 h-4 w-4 text-primary" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
