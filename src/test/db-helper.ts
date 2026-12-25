import { PGlite } from "@electric-sql/pglite";
import { closeDatabase, initializeDatabase, setDatabaseExecutor } from "@/lib/db.server";

export type TestDatabase = PGlite;

export const createTestDatabase = async (): Promise<TestDatabase> => {
  await closeDatabase();
  const pg = new PGlite();
  await pg.waitReady;
  setDatabaseExecutor({
    async query(sql, params) {
      const result = await pg.query(sql, params as unknown[] | undefined);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: Number(result.affectedRows ?? result.rows.length),
      };
    },
  });
  await initializeDatabase();
  return pg;
};

export const cleanupTestDatabase = async (pg?: TestDatabase): Promise<void> => {
  await closeDatabase();
  if (pg) await pg.close().catch(() => undefined);
};
