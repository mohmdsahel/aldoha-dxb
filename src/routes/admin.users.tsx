import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getAdminUsersList, setAdminUserRole, setAdminUserStatus } from "@/lib/admin";
import type { AdminUser } from "@/lib/admin.server";
import { ROLES, type Role } from "@/lib/rbac";
import { AdminError, Panel, StatusPill, inputClass, tableClass, tdClass, thClass } from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/users")({
  component: AdminUsers,
});

function AdminUsers() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setUsers(await getAdminUsersList());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load users.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changeRole = async (user: AdminUser, role: Role) => {
    setBusy(true);
    try {
      await setAdminUserRole({ data: { userId: user.id, role } });
      toast.success(`${user.email} is now ${role}`);
      await load();
    } catch (err) {
      toast.error("Could not change role", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (user: AdminUser) => {
    const next = user.status === "active" ? "suspended" : "active";
    setBusy(true);
    try {
      await setAdminUserStatus({ data: { userId: user.id, status: next } });
      toast.success(`${user.email} ${next}`);
      await load();
    } catch (err) {
      toast.error("Could not update user", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Access control</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">User management</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Assign staff roles (support, warehouse, manager, admin) and suspend compromised accounts.
        </p>
      </div>

      {error && <AdminError message={error} />}

      <Panel title="Users" subtitle={`${users.length} accounts`}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Name</th>
                <th className={thClass}>Email</th>
                <th className={thClass}>Phone</th>
                <th className={thClass}>Joined</th>
                <th className={thClass}>Last login</th>
                <th className={thClass}>Role</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td className={tdClass}>{user.name}</td>
                  <td className={tdClass}>{user.email}</td>
                  <td className={tdClass}>{user.phone || "—"}</td>
                  <td className={tdClass}>{new Date(user.createdAt).toLocaleDateString("en-AE")}</td>
                  <td className={tdClass}>
                    {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("en-AE") : "—"}
                  </td>
                  <td className={tdClass}>
                    <select
                      aria-label={`Role for ${user.email}`}
                      disabled={busy}
                      className={`${inputClass} w-32 py-1`}
                      value={user.role}
                      onChange={(e) => void changeRole(user, e.target.value as Role)}
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={user.status} />
                  </td>
                  <td className={tdClass}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleStatus(user)}
                      className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
                    >
                      {user.status === "active" ? "Suspend" : "Reactivate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
