import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import { registerAccount } from "@/lib/auth";

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: [{ title: "Create Account | Al Doha General Trading" }],
  }),
  component: Register,
});

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

function Register() {
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "" });
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submitted = {
      name: String(data.get("name") ?? "").trim() || form.name,
      email: String(data.get("email") ?? "").trim() || form.email,
      phone: String(data.get("phone") ?? "").trim() || form.phone,
      password: String(data.get("password") ?? "") || form.password,
    };
    setSubmitting(true);
    try {
      await registerAccount({
        data: {
          name: submitted.name,
          email: submitted.email,
          phone: submitted.phone || undefined,
          password: submitted.password,
        },
      });
      window.location.assign("/account");
    } catch (error) {
      toast.error("Could not create account", {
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
          <h1 className="mt-3 text-4xl font-semibold text-navy">Create an account</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Save addresses, view order history and request returns online. We will send a
            verification link to your email after sign-up.
          </p>
          <div className="mt-6 space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Full name
              </span>
              <input
                required
                minLength={2}
                name="name"
                className={field}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Email
              </span>
              <input
                required
                type="email"
                name="email"
                autoComplete="email"
                className={field}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Phone (optional)
              </span>
              <input
                name="phone"
                className={field}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Password (8+ characters, letters and numbers)
              </span>
              <input
                required
                type="password"
                name="password"
                minLength={8}
                autoComplete="new-password"
                className={field}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="btn-brand mt-6 w-full justify-center"
          >
            <UserPlus size={14} /> {submitting ? "Creating account…" : "Create account"}
          </button>
          <p className="mt-4 text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link to="/login" className="font-semibold text-primary hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </section>
    </SiteLayout>
  );
}
