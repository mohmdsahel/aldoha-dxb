import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "@/db/schema";
import { openDb } from "./db.server";

export const getDrizzle = () => {
  const raw = openDb();
  return drizzle(
    async (query, params, method) => {
      const statement = raw.prepare(query);
      if (method === "run") {
        statement.run(...params);
        return { rows: [] };
      }
      const rows = statement.all(...params) as Array<Record<string, unknown>>;
      const values = rows.map((row) => Object.values(row));
      if (method === "values" || method === "all") return { rows: values };
      const row = values[0];
      return { rows: (row ?? undefined) as unknown as unknown[] };
    },
    { schema },
  );
};

export type DrizzleDb = ReturnType<typeof getDrizzle>;
