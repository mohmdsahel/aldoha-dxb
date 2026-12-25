import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import { resetPassword } from "@/lib/auth";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>): { token?: string } => {
    const raw = search["token"];
    const token = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
    return token ? { token } : {};
  },
  head: () => ({
    meta: [{ title: "Reset Password | Al Doha General Trading" }],
  }),
  component: ResetPassword,
});

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

function ResetPassword() {
  const { token } = Route.useSearch();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      setError("This password reset link is missing its token.");
      return;
    }
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await resetPassword({ data: { token, newPassword: password } });
      setDone(true);
      setPassword("");
      setConfirm("");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "This password reset link is invalid or has expired.";
      setError(message);
      toast.error("Could not reset password", { description: message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SiteLayout>
      <section className="container-site flex justify-center py-16 md:py-24">
        <div className="w-full max-w-md border border-border p-8">
          <p className="eyebrow">Account recovery</p>
          <h1 className="mt-3 text-4xl font-semibold text-navy">Choose a new password</h1>

          {done ? (
            <div className="mt-6 space-y-4">
              <div
                role="status"
                className="border border-primary/40 bg-primary/5 p-4 text-sm text-navy"
              >
                Your password has been updated and all previous sessions were signed out. You can
                now sign in with your new password.
              </div>
              <Link to="/login" className="btn-brand w-full justify-center">
                <Lock size={14} /> Sign in
              </Link>
            </div>
          ) : !token ? (
            <div className="mt-6 space-y-4">
              <p className="border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                This password reset link is invalid or incomplete. Please request a new one.
              </p>
              <Link to="/forgot-password" className="btn-brand w-full justify-center">
                Request a new link
              </Link>
              <p className="text-sm text-muted-foreground">
                Or{" "}
                <Link to="/login" className="font-semibold text-primary hover:underline">
                  return to sign in
                </Link>
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-4">
              <p className="text-sm text-muted-foreground">
                Use at least 8 characters with a mix of letters and numbers. This link is valid for
                one use and expires 60 minutes after it was requested.
              </p>
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  New password
                </span>
                <input
                  required
                  type="password"
                  minLength={8}
                  maxLength={200}
                  autoComplete="new-password"
                  className={field}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  Confirm new password
                </span>
                <input
                  required
                  type="password"
                  minLength={8}
                  maxLength={200}
                  autoComplete="new-password"
                  className={field}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              {error && (
                <p
                  role="alert"
                  className="border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
                >
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="btn-brand w-full justify-center"
              >
                <Lock size={14} /> {submitting ? "Updating password…" : "Reset password"}
              </button>
              <p className="text-sm text-muted-foreground">
                Link expired?{" "}
                <Link to="/forgot-password" className="font-semibold text-primary hover:underline">
                  Request a new one
                </Link>
              </p>
            </form>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}
