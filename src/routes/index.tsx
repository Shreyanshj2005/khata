import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { BookOpenCheck, Mail } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  signInWithEmail,
  signInWithGoogle,
  signInWithLovable,
  signUpWithEmail,
  useSession,
} from "@/lib/auth";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Sign in · Digital Udhaar Khata" },
      {
        name: "description",
        content:
          "Sign in to Digital Udhaar Khata to track who owes your shop money, record bills and payments, and see outstanding balances.",
      },
      { property: "og:title", content: "Digital Udhaar Khata" },
      {
        property: "og:description",
        content:
          "Track who owes your shop money, record bills and payments, and see outstanding balances.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.87c2.26-2.09 3.59-5.17 3.59-8.81z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.08 7.93-2.92l-3.87-3c-1.08.72-2.46 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.28v3.09A11.99 11.99 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.27a7.2 7.2 0 0 1 0-4.54V6.64H1.28a12 12 0 0 0 0 10.72l3.99-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42A11.97 11.97 0 0 0 12 0 11.99 11.99 0 0 0 1.28 6.64l3.99 3.09C6.22 6.87 8.87 4.75 12 4.75z"
      />
    </svg>
  );
}

function AuthPage() {
  const { session, loading } = useSession();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && session) navigate({ to: "/dashboard" });
  }, [loading, session, navigate]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === "signin") {
        const message = await signInWithEmail(email, password);
        if (message) toast.error(message);
      } else {
        const result = await signUpWithEmail(email, password);
        if (result.message) {
          toast.error(result.message);
        } else if (result.needsConfirmation) {
          toast.success("Check your email to confirm your account, then sign in.");
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSocial(provider: "google" | "lovable") {
    setBusy(true);
    try {
      const message = provider === "google" ? await signInWithGoogle() : await signInWithLovable();
      if (message) toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background md:flex-row">
      <aside className="flex flex-col justify-between gap-8 bg-primary px-6 py-10 text-primary-foreground md:w-2/5 md:px-12 md:py-14">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-foreground/15">
            <BookOpenCheck className="h-5 w-5" />
          </span>
          <span className="text-lg font-semibold tracking-tight">Digital Udhaar Khata</span>
        </div>
        <div className="space-y-3">
          <h1 className="text-2xl font-semibold leading-snug md:text-3xl">
            Know exactly who owes your shop money.
          </h1>
          <p className="max-w-sm text-sm text-primary-foreground/80">
            Add customers, record bills and payments, and see outstanding balances — all in one
            simple khata.
          </p>
        </div>
        <p className="text-xs text-primary-foreground/70">
          Your shop's records stay private to your account.
        </p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm space-y-6">
          <div>
            <h2 className="text-xl font-semibold text-foreground">
              {mode === "signin" ? "Sign in to your khata" : "Create your account"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {mode === "signin"
                ? "Use your email and password, or continue with a provider."
                : "Set up an email and password, or continue with a provider."}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@shop.in"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                required
                minLength={6}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 6 characters"
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {mode === "signin" ? "Sign in" : "Create account"}
            </Button>
          </form>

          <div className="space-y-3">
            {import.meta.env["VITE_ENABLE_GOOGLE"] === "true" && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => handleSocial("google")}
              >
                <GoogleMark className="mr-2 h-4 w-4" />
                Continue with Google
              </Button>
            )}
            {import.meta.env["VITE_ENABLE_LOVABLE"] === "true" && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => handleSocial("lovable")}
              >
                <Mail className="mr-2 h-4 w-4" />
                Continue with Lovable
              </Button>
            )}
          </div>

          <p className="text-center text-sm text-muted-foreground">
            {mode === "signin" ? "New here?" : "Already have an account?"}{" "}
            <button
              type="button"
              className="font-medium text-primary underline underline-offset-4"
              onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
            >
              {mode === "signin" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
