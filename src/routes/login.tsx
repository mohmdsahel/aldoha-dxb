import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Lock, User } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import { loginAccount } from "@/lib/auth";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const raw = search["redirect"];
    const safe =
      typeof raw === "string" &&
      raw.startsWith("/") &&
      !raw.startsWith("//") &&
      !raw.includes("\\") &&
      !/[\u0000-\u001f\u007f]/.test(raw)
        ? raw
        : undefined;
    return safe ? { redirect: safe } : {};
  },
  head: () => ({
    meta: [{ title: "Sign In | Al Doha General Trading" }],
  }),
  component: Login,
});

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

function Login() {
  const search = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submittedEmail = String(form.get("email") ?? "").trim() || email;
    const submittedPassword = String(form.get("password") ?? "") || password;
    setSubmitting(true);
    try {
      const user = await loginAccount({
        data: { email: submittedEmail, password: submittedPassword },
      });
      const target = search.redirect ?? (user.role === "customer" ? "/account" : "/admin");
      window.location.assign(target);
    } catch (error) {
      toast.error("Could not sign in", {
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
          <p className="eyebrow">Account</p>
          <h1 className="mt-3 text-4xl font-semibold text-navy">Sign in</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Track orders, request returns and manage saved payment methods.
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
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Password
              </span>
              <input
                required
                name="password"
                type="password"
                autoComplete="current-password"
                className={field}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <span className="mt-2 block text-right text-xs">
                <Link to="/forgot-password" className="font-medium text-primary hover:underline">
                  Forgot password?
                </Link>
              </span>
            </label>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="btn-brand mt-6 w-full justify-center"
          >
            <Lock size={14} /> {submitting ? "Signing in…" : "Sign in"}
          </button>
          <p className="mt-4 text-sm text-muted-foreground">
            New customer?{" "}
            <Link to="/register" className="font-semibold text-primary hover:underline">
              <User size={13} className="mr-1 inline" />
              Create an account
            </Link>
          </p>
        </form>
      </section>
    </SiteLayout>
  );
}
