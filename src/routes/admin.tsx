import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  BarChart3,
  Boxes,
  CreditCard,
  FileText,
  LayoutDashboard,
  Layers,
  LogOut,
  Mail,
  Package,
  PackageCheck,
  RotateCcw,
  Settings,
  Tag,
  Truck,
  Users,
} from "lucide-react";
import { getCurrentUser, logoutAccount } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth.server";
import { can, isStaffRole, type Permission } from "@/lib/rbac";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [{ title: "Admin | Al Doha General Trading" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminLayout,
});

const NAV: Array<{
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission: Permission;
  exact?: boolean;
}> = [
  {
    to: "/admin",
    label: "Dashboard",
    icon: LayoutDashboard,
    permission: "orders.read",
    exact: true,
  },
  { to: "/admin/orders", label: "Orders", icon: Package, permission: "orders.read" },
  {
    to: "/admin/shipments",
    label: "Fulfillment",
    icon: PackageCheck,
    permission: "fulfillment.read",
  },
  { to: "/admin/catalogue", label: "Catalogue", icon: Layers, permission: "catalogue.read" },
  { to: "/admin/inventory", label: "Inventory", icon: Boxes, permission: "inventory.read" },
  { to: "/admin/payments", label: "Payments", icon: CreditCard, permission: "payments.read" },
  { to: "/admin/returns", label: "Returns & disputes", icon: RotateCcw, permission: "orders.read" },
  { to: "/admin/invoices", label: "Invoices", icon: FileText, permission: "orders.read" },
  { to: "/admin/emails", label: "Emails", icon: Mail, permission: "emails.read" },
  { to: "/admin/offers", label: "Offers", icon: Tag, permission: "offers.read" },
  { to: "/admin/shipping", label: "Shipping & VAT", icon: Truck, permission: "settings.read" },
  { to: "/admin/users", label: "Users", icon: Users, permission: "users.read" },
  { to: "/admin/reports", label: "Reports", icon: BarChart3, permission: "reports.read" },
  { to: "/admin/settings", label: "Settings", icon: Settings, permission: "settings.read" },
];

function AdminLayout() {
  const navigate = useNavigate();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "login" | "forbidden">("loading");

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((current) => {
        if (!active) return;
        setUser(current);
        if (!current) setState("login");
        else if (!isStaffRole(current.role)) setState("forbidden");
        else setState("ready");
      })
      .catch(() => {
        if (active) setState("login");
      });
    return () => {
      active = false;
    };
  }, []);

  if (state === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-secondary text-sm text-muted-foreground">
        Checking access…
      </div>
    );
  }

  if (state === "login") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-secondary px-4 text-center">
        <p className="eyebrow">Admin</p>
        <h1 className="text-4xl font-semibold text-navy">Staff sign in required</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          This area is restricted to authorised Al Doha staff accounts.
        </p>
        <Link to="/login" search={{ redirect: "/admin" }} className="btn-brand">
          Sign in
        </Link>
      </div>
    );
  }

  if (state === "forbidden" || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-secondary px-4 text-center">
        <p className="eyebrow">Admin</p>
        <h1 className="text-4xl font-semibold text-navy">No access</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Your account does not have staff permissions. Contact an administrator if you believe this
          is a mistake.
        </p>
        <Link to="/account" className="btn-ghost">
          Back to your account
        </Link>
      </div>
    );
  }

  const signOut = async () => {
    await logoutAccount();
    navigate({ to: "/login" });
  };

  const items = NAV.filter((item) => can(user.role, item.permission));

  return (
    <div className="min-h-screen bg-secondary text-foreground">
      <header className="border-b border-border bg-navy text-navy-foreground print:hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="font-display text-lg font-semibold uppercase tracking-wide">
              Al Doha <span className="text-primary">Admin</span>
            </Link>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="hidden opacity-75 sm:inline">
              {user.name} · <span className="uppercase tracking-[0.1em]">{user.role}</span>
            </span>
            <Link to="/" className="hover:text-primary">
              View store
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1.5 hover:text-primary"
            >
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </div>
      </header>
      <div className="flex min-h-[calc(100vh-49px)] flex-col lg:flex-row">
        <aside className="border-b border-border bg-background lg:w-56 lg:flex-none lg:border-b-0 lg:border-r print:hidden">
          <nav className="flex flex-wrap gap-1 p-3 lg:flex-col" aria-label="Admin modules">
            {items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: item.exact === true }}
                activeProps={{ className: "bg-navy text-navy-foreground" }}
                className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <item.icon size={15} /> {item.label}
              </Link>
            ))}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 p-5 lg:p-7 print:bg-white print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
