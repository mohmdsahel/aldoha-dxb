import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  getAdminEmails,
  processAdminEmailQueue,
  resendAdminEmail,
  retryAdminEmailQueue,
} from "@/lib/admin";
import type { AdminEmailWorkspace } from "@/lib/admin.server";
import type { EmailProcessResult } from "@/lib/email.server";
import {
  AdminError,
  Panel,
  StatusPill,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/emails")({
  component: AdminEmails,
});

const STATUSES = ["", "queued", "sending", "sent", "failed"];

const describeResult = (result: EmailProcessResult) => {
  if (!result.configured) return "Resend is not configured; emails remain queued.";
  const parts = [`sent ${result.sent}`, `failed ${result.failed}`, `deferred ${result.deferred}`];
  if (result.errors[0]) parts.push(`last error: ${result.errors[0].error}`);
  return parts.join(" · ");
};

function AdminEmails() {
  const [data, setData] = useState<AdminEmailWorkspace | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getAdminEmails({ data: { status: status || undefined } }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load email outbox.");
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const resend = async (id: string) => {
    setBusy(true);
    try {
      const result = await resendAdminEmail({ data: { id } });
      toast.success("Email queued for resend", { description: describeResult(result) });
      await load();
    } catch (err) {
      toast.error("Could not resend email", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const retryFailed = async () => {
    setBusy(true);
    try {
      const { retried, result } = await retryAdminEmailQueue();
      toast.success(`Retried ${retried} failed email${retried === 1 ? "" : "s"}`, {
        description: describeResult(result),
      });
      await load();
    } catch (err) {
      toast.error("Could not retry failed emails", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const processQueue = async () => {
    setBusy(true);
    try {
      const result = await processAdminEmailQueue();
      toast.success("Outbox processed", { description: describeResult(result) });
      await load();
    } catch (err) {
      toast.error("Could not process outbox", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const stats = data?.stats;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Operations</p>
          <h1 className="mt-1 text-3xl font-semibold text-navy">Transactional email</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every order, shipment, refund, return, password reset and verification email is queued
            in the outbox and delivered through Resend with automatic retries.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() => void processQueue()}
          >
            Process queue
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy || (stats?.counts.failed ?? 0) === 0}
            onClick={() => void retryFailed()}
          >
            Retry failed
          </button>
        </div>
      </div>

      {error && <AdminError message={error} />}

      {data && !data.config.configured && (
        <div className="border border-amber-500/50 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Resend is not configured</p>
          <p className="mt-1 text-xs">
            Set <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> (verified domain sender) in
            the server environment, then restart the app. Outbox rows stay queued until then and can
            be sent later with “Process queue”.
          </p>
        </div>
      )}

      {stats && (
        <Panel
          title="Outbox status"
          subtitle={`Provider: ${stats.provider}${stats.from ? ` · From: ${stats.from}` : ""}${stats.replyTo ? ` · Reply-to: ${stats.replyTo}` : ""}`}
          actions={
            <select
              aria-label="Filter by email status"
              className={`${inputClass} w-40`}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item === "" ? "All statuses" : item}
                </option>
              ))}
            </select>
          }
        >
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
            <Stat label="Queued" value={stats.counts.queued} />
            <Stat label="Due now" value={stats.dueNow} />
            <Stat label="Sending" value={stats.counts.sending} />
            <Stat label="Sent" value={stats.counts.sent} />
            <Stat label="Failed" value={stats.counts.failed} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Failed attempts retry automatically with backoff (1m, 5m, 30m, 2h, 6h) up to 5 attempts.
            Use “Resend” to deliver a copy again or retry a failed message immediately.
          </p>
        </Panel>
      )}

      <Panel title="Email outbox" subtitle="Most recent 300 emails">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Created</th>
                <th className={thClass}>Email</th>
                <th className={thClass}>Recipient</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Attempts</th>
                <th className={thClass}>Delivery</th>
                <th className={thClass}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((row) => (
                <tr key={row.id}>
                  <td className={tdClass}>{new Date(row.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>
                    <span className="font-medium">{row.subject}</span>
                    <span className="block text-xs text-muted-foreground">{row.template}</span>
                    {row.orderReference && row.orderId ? (
                      <Link
                        to="/admin/packing-slips/$orderId"
                        params={{ orderId: row.orderId }}
                        className="text-xs text-primary hover:underline"
                      >
                        Order {row.orderReference}
                      </Link>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    {row.toName || "—"}
                    <span className="block text-xs text-muted-foreground">{row.toEmail}</span>
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={row.status} />
                  </td>
                  <td className={tdClass}>
                    {row.attempts} / {row.maxAttempts}
                  </td>
                  <td className={tdClass}>
                    {row.sentAt ? (
                      <span className="block text-xs">
                        Sent {new Date(row.sentAt).toLocaleString("en-AE")}
                      </span>
                    ) : (
                      <span className="block text-xs text-muted-foreground">
                        Next attempt {new Date(row.nextAttemptAt).toLocaleString("en-AE")}
                      </span>
                    )}
                    {row.providerMessageId ? (
                      <span className="block text-[0.65rem] text-muted-foreground">
                        ID {row.providerMessageId}
                      </span>
                    ) : null}
                    {row.lastError ? (
                      <span className="mt-1 block text-xs text-destructive">{row.lastError}</span>
                    ) : null}
                  </td>
                  <td className={tdClass}>
                    <button
                      type="button"
                      disabled={busy || row.status === "sending"}
                      className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary disabled:opacity-50"
                      onClick={() => void resend(row.id)}
                    >
                      {row.status === "sent" ? "Resend" : "Send now"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.rows.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No emails match this filter.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="border border-border bg-secondary/40 p-3">
      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold text-navy">{value}</p>
    </div>
  );
}
