import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { getAdminAudit, getAdminFraudFlags, getAdminSettingsInfo } from "@/lib/admin";
import type { AdminSettings, AuditRow } from "@/lib/admin.server";
import {
  AdminError,
  Panel,
  StatusPill,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/settings")({
  component: AdminSettingsPage,
});

type FraudFlag = {
  id: string;
  orderId: string | null;
  email: string | null;
  ip: string | null;
  score: number;
  decision: string;
  reasons: string[];
  createdAt: string;
};

function AdminSettingsPage() {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [flags, setFlags] = useState<FraudFlag[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [settingsData, auditData, flagData] = await Promise.all([
        getAdminSettingsInfo(),
        getAdminAudit(),
        getAdminFraudFlags(),
      ]);
      setSettings(settingsData);
      setAudit(auditData);
      setFlags(flagData);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load settings.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">System</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">System settings & audit</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Integration readiness, fraud screening decisions and the platform audit trail.
        </p>
      </div>

      {error && <AdminError message={error} />}

      {settings && (
        <Panel title="Configuration status" subtitle="Read-only view of environment configuration">
          <dl className="grid gap-3 sm:grid-cols-2">
            <SettingRow label="Environment" value={settings.nodeEnv} />
            <SettingRow label="App origin" value={settings.appOrigin ?? "Not set"} />
            <SettingRow
              label="Database"
              value={settings.database ?? "Not configured (set DATABASE_URL)"}
              ok={Boolean(settings.database)}
            />
            <SettingRow
              label="Catalogue media storage"
              value={settings.mediaStorage}
              ok={settings.mediaStorage === "Supabase Storage"}
            />
            <SettingRow
              label="Admin bootstrap configured"
              value={settings.adminSeedConfigured ? "Yes" : "No"}
              ok={settings.adminSeedConfigured}
            />
            <SettingRow
              label="Shopify Storefront API"
              value={
                settings.shopifyConfigured
                  ? `${settings.shopifyStoreDomain ?? "Connected"} (${settings.shopifyApiVersion ?? "default"})`
                  : "Not connected"
              }
              ok={settings.shopifyConfigured}
            />
            <SettingRow
              label="Stripe API"
              value={settings.stripeConfigured ? "Connected" : "Not connected"}
              ok={settings.stripeConfigured}
            />
            <SettingRow
              label="Stripe webhook secret"
              value={settings.stripeWebhookConfigured ? "Configured" : "Not configured"}
              ok={settings.stripeWebhookConfigured}
            />
            <SettingRow
              label="Focus6 stock system"
              value={
                settings.focus6Configured ? (settings.focus6Url ?? "Connected") : "Not connected"
              }
              ok={settings.focus6Configured}
            />
            <SettingRow
              label="Resend transactional email"
              value={
                settings.emailConfigured
                  ? `${settings.emailFrom ?? "Sender set"} (${settings.emailProvider})`
                  : "Not configured — emails stay queued in the outbox"
              }
              ok={settings.emailConfigured}
            />
            <SettingRow label="Email reply-to" value={settings.emailReplyTo ?? "Not set"} />
            <SettingRow
              label="Email outbox"
              value={`${settings.emailsQueued} queued · ${settings.emailsFailed} failed · ${settings.emailsSent} sent`}
              ok={settings.emailsFailed === 0}
            />
          </dl>
        </Panel>
      )}

      <Panel title="Fraud screening" subtitle="Automated risk decisions at checkout">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>Email</th>
                <th className={thClass}>IP</th>
                <th className={thClass}>Score</th>
                <th className={thClass}>Decision</th>
                <th className={thClass}>Reasons</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((flag) => (
                <tr key={flag.id}>
                  <td className={tdClass}>{new Date(flag.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{flag.email ?? "—"}</td>
                  <td className={tdClass}>{flag.ip ?? "—"}</td>
                  <td className={tdClass}>{flag.score}</td>
                  <td className={tdClass}>
                    <StatusPill
                      status={
                        flag.decision === "block"
                          ? "rejected"
                          : flag.decision === "review"
                            ? "pending"
                            : "approved"
                      }
                    />
                    <span className="ml-2 text-xs">{flag.decision}</span>
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs">{flag.reasons.join("; ") || "—"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {flags.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">
              No fraud screening events recorded.
            </p>
          )}
        </div>
      </Panel>

      <Panel title="Audit trail" subtitle="Most recent 150 administrative and security events">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>Actor</th>
                <th className={thClass}>Action</th>
                <th className={thClass}>Entity</th>
                <th className={thClass}>Details</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((entry) => (
                <tr key={entry.id}>
                  <td className={tdClass}>{new Date(entry.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{entry.actor}</td>
                  <td className={tdClass}>{entry.action}</td>
                  <td className={tdClass}>
                    {entry.entity}
                    {entry.entityId ? (
                      <span className="text-xs text-muted-foreground"> · {entry.entityId}</span>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs text-muted-foreground">{entry.details ?? "—"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {audit.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No audit events yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}

function SettingRow({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border py-2">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-medium text-navy">
        {ok !== undefined && (
          <span
            className={`mr-2 inline-block h-2 w-2 rounded-full ${ok ? "bg-emerald-500" : "bg-amber-500"}`}
            aria-hidden="true"
          />
        )}
        {value}
      </dd>
    </div>
  );
}
