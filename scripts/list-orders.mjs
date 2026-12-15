#!/usr/bin/env node
/**
 * Prints the orders the website has recorded.
 *
 *   npm run orders
 *
 * Reads the same SQLite file the server writes to (data/orders.sqlite, or the
 * ORDERS_DB_PATH env var).
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const file = process.env.ORDERS_DB_PATH ?? resolve(process.cwd(), "data", "orders.sqlite");

if (!existsSync(file)) {
  console.log(`No orders yet — database has not been created (${file}).`);
  process.exit(0);
}

const db = new DatabaseSync(file);
const rows = db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all();

if (rows.length === 0) {
  console.log("No orders recorded yet.");
  process.exit(0);
}

const money = (minor, currency) => `${currency} ${(minor / 100).toLocaleString("en-AE")}`;

for (const row of rows) {
  const customer = JSON.parse(row.customer);
  const lines = JSON.parse(row.lines);

  console.log(`\n${row.reference}  [${row.status}]  ${row.created_at}`);
  console.log(`  ${customer.name} · ${customer.phone} · ${customer.email}`);
  console.log(`  ${customer.address}, ${customer.city}, ${customer.country}`);

  for (const line of lines) {
    const options = Object.entries(line.options ?? {})
      .map(([name, value]) => `${name}: ${value}`)
      .join(", ");
    const lineTotal = money(line.unitAmount * line.quantity, row.currency);
    console.log(
      `   - ${line.quantity} × ${line.name}${options ? ` (${options})` : ""} = ${lineTotal}`,
    );
  }

  const payment = `${row.payment_mode}${row.payment_ref ? ` · ${row.payment_ref}` : ""}`;
  console.log(`  Total: ${money(row.subtotal, row.currency)}  (${payment})`);
}

console.log(`\n${rows.length} order(s) from ${file}`);
