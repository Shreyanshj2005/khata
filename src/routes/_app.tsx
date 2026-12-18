import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { BookOpenCheck, LayoutDashboard, MessageCircle, Receipt, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BusinessContext } from "@/lib/business-context";
import { signOut, useSession } from "@/lib/auth";
import { businessesQueryOptions, createBusiness } from "@/lib/queries";

export const Route = createFileRoute("/_app")({
  ssr: false,
  component: AppLayout,
});

function AppLayout() {
  const { session, loading } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !session) navigate({ to: "/" });
  }, [loading, session, navigate]);

  if (loading || !session) {
    return <FullScreen label="Loading your khata…" />;
  }

  return <AppShell userId={session.user.id} />;
}

function AppShell({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: businesses, isLoading, error } = useQuery(businessesQueryOptions(userId));

  if (isLoading) return <FullScreen label="Loading your shop…" />;
  if (error) {
    return (
      <FullScreen
        label={error instanceof Error ? error.message : "Could not load your shop."}
        tone="error"
      />
    );
  }

  const business = businesses?.[0];
  if (!business) {
    return (
      <BusinessSetup
        onCreated={async () => {
          await queryClient.invalidateQueries({ queryKey: ["businesses", userId] });
        }}
      />
    );
  }

  return (
    <BusinessContext.Provider value={business}>
      <div className="flex min-h-screen flex-col bg-background">
        <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <BookOpenCheck className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{business.name}</p>
                <p className="text-xs text-muted-foreground">Digital Udhaar Khata</p>
              </div>
            </div>
            <nav className="hidden items-center gap-1 md:flex">
              <NavTab to="/dashboard" label="Dashboard" icon={LayoutDashboard} />
              <NavTab to="/customers" label="Customers" icon={Users} />
              <NavTab to="/bills" label="Bills" icon={Receipt} />
              <NavTab to="/reminders" label="Reminders" icon={MessageCircle} />
            </nav>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await signOut();
                navigate({ to: "/" });
              }}
            >
              Sign out
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-6 md:pb-10">
          <Suspense fallback={<FullScreen label="Loading…" />}>
            <Outlet />
          </Suspense>
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background md:hidden">
          <div className="mx-auto flex w-full max-w-5xl">
            <MobileTab to="/dashboard" label="Dashboard" icon={LayoutDashboard} />
            <MobileTab to="/customers" label="Customers" icon={Users} />
            <MobileTab to="/bills" label="Bills" icon={Receipt} />
            <MobileTab to="/reminders" label="Reminders" icon={MessageCircle} />
          </div>
        </nav>
      </div>
    </BusinessContext.Provider>
  );
}

function NavTab({
  to,
  label,
  icon: Icon,
}: {
  to: "/dashboard" | "/customers" | "/bills" | "/reminders";
  label: string;
  icon: typeof LayoutDashboard;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
    >
      <Icon className="h-4 w-4" />
      {label}
    </Link>
  );
}

function MobileTab({
  to,
  label,
  icon: Icon,
}: {
  to: "/dashboard" | "/customers" | "/bills" | "/reminders";
  label: string;
  icon: typeof LayoutDashboard;
}) {
  return (
    <Link
      to={to}
      className="flex flex-1 flex-col items-center gap-1 py-2 text-xs font-medium text-muted-foreground aria-[current=page]:text-primary"
    >
      <Icon className="h-5 w-5" />
      {label}
    </Link>
  );
}

function BusinessSetup({ onCreated }: { onCreated: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      toast.error("Please enter your shop name (at least 2 characters).");
      return;
    }
    setBusy(true);
    try {
      await createBusiness(name);
      toast.success("Shop created. Welcome to your khata.");
      await onCreated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create your shop.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm"
      >
        <div>
          <h1 className="text-lg font-semibold text-foreground">Set up your shop</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            This name appears on your bills and reports. You can change it later.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="shop-name">Shop name</Label>
          <Input
            id="shop-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Sharma General Store"
            required
          />
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Creating…" : "Create my shop"}
        </Button>
      </form>
    </div>
  );
}

function FullScreen({ label, tone = "muted" }: { label: string; tone?: "muted" | "error" }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <p
        className={tone === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
      >
        {label}
      </p>
    </div>
  );
}
