import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import { getEmailAvailability, requestPasswordReset } from "@/lib/auth";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [{ title: "Forgot Password | Al Doha General Trading" }],
  }),
  component: ForgotPassword,
});

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    getEmailAvailability()
      .then((result) => {
        if (active) setEmailConfigured(result.configured);
      })
      .catch(() => {
        if (active) setEmailConfigured(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const result = await requestPasswordReset({ data: { email } });
      setMessage(result.message);
      setEmail("");
    } catch (error) {
      toast.error("Could not request password reset", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SiteLayout>
      <section className="container-site flex justify-center py-16 md:py-24">
        <form onSubmit={submit} className="w-full max-w-md border border-border p-8">
          <p className="eyebrow">Account recovery</p>
          <h1 className="mt-3 text-4xl font-semibold text-navy">Forgot your password?</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Enter the email address on your account and we will send you a secure link to choose a
            new password. The link expires in 60 minutes and can be used once.
          </p>

          <div className="mt-6 space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Email
              </span>
              <input
                required
                name="email"
                type="email"
                autoComplete="email"
                className={field}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          </div>

          {message && (
            <div
              role="status"
              className="mt-4 border border-primary/40 bg-primary/5 p-4 text-sm text-navy"
            >
              {message}
            </div>
          )}

          {emailConfigured === false && (
            <p className="mt-4 border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900">
              Email delivery is not configured on this server yet. Reset links are created securely
              but cannot be delivered until the store enables transactional email.
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn-brand mt-6 w-full justify-center"
          >
            <KeyRound size={14} /> {submitting ? "Sending…" : "Send reset link"}
          </button>
          <p className="mt-4 text-sm text-muted-foreground">
            Remembered it?{" "}
            <Link to="/login" className="font-semibold text-primary hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      </section>
    </SiteLayout>
  );
}
