import { randomUUID } from "node:crypto";
import { nowIso, openDb, type Db } from "./db.server";

export const writeAudit = async (
  input: {
    actor: string;
    action: string;
    entity: string;
    entityId?: string | null;
    details?: Record<string, unknown>;
    now?: Date;
  },
  database?: Db,
): Promise<void> => {
  const db = database ?? openDb();
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.actor,
      input.action,
      input.entity,
      input.entityId ?? null,
      input.details ? JSON.stringify(input.details) : null,
      (input.now ?? new Date()).toISOString() || nowIso(),
    );
};
