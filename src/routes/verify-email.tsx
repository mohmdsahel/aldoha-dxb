import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MailCheck, XCircle } from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { verifyEmail } from "@/lib/auth";

export const Route = createFileRoute("/verify-email")({
  validateSearch: (search: Record<string, unknown>): { token?: string } => {
    const raw = search["token"];
    const token = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
    return token ? { token } : {};
  },
  head: () => ({
    meta: [{ title: "Verify Email | Al Doha General Trading" }],
  }),
  component: VerifyEmail,
});

function VerifyEmail() {
  const { token } = Route.useSearch();
  const attempted = useRef(false);
  const [state, setState] = useState<"verifying" | "success" | "error">("verifying");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    if (!token) {
      setState("error");
      setMessage("This verification link is missing its token.");
      return;
    }
    verifyEmail({ data: { token } })
      .then((result) => {
        setEmail(result.email);
        setState("success");
      })
      .catch((err) => {
        setMessage(
          err instanceof Error ? err.message : "This verification link is invalid or has expired.",
        );
        setState("error");
      });
  }, [token]);

  return (
    <SiteLayout>
      <section className="container-site flex justify-center py-16 md:py-24">
        <div className="w-full max-w-md border border-border p-8">
          <p className="eyebrow">Account</p>
          <h1 className="mt-3 text-4xl font-semibold text-navy">Email verification</h1>

          {state === "verifying" && (
            <p className="mt-6 text-sm text-muted-foreground">Verifying your email address…</p>
          )}

          {state === "success" && (
            <div className="mt-6 space-y-4">
              <div
                role="status"
                className="flex items-start gap-2 border border-primary/40 bg-primary/5 p-4 text-sm text-navy"
              >
                <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                <span>
                  <strong>{email}</strong> is now verified. Order updates and receipts will reach
                  your inbox.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/account" className="btn-brand">
                  Go to your account
                </Link>
                <Link to="/" className="btn-ghost">
                  Continue shopping
                </Link>
              </div>
            </div>
          )}

          {state === "error" && (
            <div className="mt-6 space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
              >
                <XCircle size={18} className="mt-0.5 shrink-0" />
                <span>{message}</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Verification links expire after 24 hours and can only be used once. Sign in to your
                account to request a new verification email.
              </p>
              <div className="flex flex-wrap gap-2">
                <Link to="/account" className="btn-brand">
                  <MailCheck size={14} /> Request a new link
                </Link>
                <Link to="/login" className="btn-ghost">
                  Sign in
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}
