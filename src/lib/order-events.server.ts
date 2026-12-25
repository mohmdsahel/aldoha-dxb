import { randomUUID } from "node:crypto";
import { openDb, type Db } from "./db.server";

export type OrderEvent = {
  id: string;
  orderId: string;
  type: string;
  title: string;
  description: string;
  metadata: Record<string, unknown>;
  visibleToCustomer: boolean;
  actor: string | null;
  createdAt: string;
};

type Row = Record<string, unknown>;

export const recordOrderEvent = async (
  input: {
    orderId: string;
    type: string;
    title: string;
    description?: string;
    metadata?: Record<string, unknown>;
    visibleToCustomer?: boolean;
    actor?: string | null;
    createdAt?: string;
  },
  database?: Db,
): Promise<OrderEvent> => {
  const db = database ?? openDb();
  const event: OrderEvent = {
    id: randomUUID(),
    orderId: input.orderId,
    type: input.type,
    title: input.title,
    description: input.description ?? "",
    metadata: input.metadata ?? {},
    visibleToCustomer: input.visibleToCustomer !== false,
    actor: input.actor ?? null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
  await db
    .prepare(
      `INSERT INTO order_events (id, order_id, type, title, description, metadata, visible_to_customer, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.id,
      event.orderId,
      event.type,
      event.title,
      event.description,
      JSON.stringify(event.metadata),
      event.visibleToCustomer ? 1 : 0,
      event.actor,
      event.createdAt,
    );
  return event;
};

const rowToEvent = (row: Row): OrderEvent => {
  let metadata: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(row["metadata"] ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      metadata = parsed as Record<string, unknown>;
    }
  } catch {
    metadata = {};
  }
  return {
    id: String(row["id"]),
    orderId: String(row["order_id"]),
    type: String(row["type"]),
    title: String(row["title"]),
    description: String(row["description"] ?? ""),
    metadata,
    visibleToCustomer: Boolean(Number(row["visible_to_customer"] ?? 0)),
    actor: row["actor"] ? String(row["actor"]) : null,
    createdAt: String(row["created_at"]),
  };
};

export const listOrderEvents = async (
  orderId: string,
  options?: { visibleOnly?: boolean | undefined; limit?: number | undefined },
): Promise<OrderEvent[]> => {
  const limit = Math.min(Math.max(options?.limit ?? 200, 1), 500);
  const rows = await openDb()
    .prepare(
      `SELECT * FROM order_events
       WHERE order_id = ? ${options?.visibleOnly ? "AND visible_to_customer = 1" : ""}
       ORDER BY created_at ASC, seq ASC LIMIT ?`,
    )
    .all<Row>(orderId, limit);
  return rows.map(rowToEvent);
};
