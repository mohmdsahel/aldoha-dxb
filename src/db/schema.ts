import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const categories = sqliteTable("categories", {
  slug: text("slug").primaryKey(),
  title: text("title").notNull(),
  blurb: text("blurb").notNull().default(""),
  image: text("image").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    sku: text("sku").notNull().unique(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    categorySlug: text("category_slug")
      .notNull()
      .references(() => categories.slug),
    description: text("description").notNull().default(""),
    priceMinor: integer("price_minor").notNull(),
    currency: text("currency").notNull().default("AED"),
    image: text("image").notNull().default(""),
    options: text("options").notNull().default("[]"),
    specs: text("specs").notNull().default("[]"),
    rating: real("rating").notNull().default(0),
    reviews: integer("reviews").notNull().default(0),
    status: text("status").notNull().default("active"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("products_category_idx").on(table.categorySlug),
    index("products_status_idx").on(table.status),
    index("products_name_idx").on(table.name),
  ],
);

export const inventoryLevels = sqliteTable(
  "inventory_levels",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    warehouse: text("warehouse").notNull().default("main"),
    sku: text("sku").notNull(),
    quantity: integer("quantity").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.warehouse] }),
    uniqueIndex("inventory_levels_sku_warehouse_idx").on(table.sku, table.warehouse),
    index("inventory_levels_sku_idx").on(table.sku),
  ],
);

export const inventoryLedger = sqliteTable(
  "inventory_ledger",
  {
    id: text("id").primaryKey(),
    productId: text("product_id").notNull(),
    sku: text("sku").notNull(),
    warehouse: text("warehouse").notNull().default("main"),
    delta: integer("delta").notNull(),
    reservedDelta: integer("reserved_delta").notNull().default(0),
    balanceAfter: integer("balance_after").notNull(),
    availableAfter: integer("available_after").notNull().default(0),
    reason: text("reason").notNull(),
    referenceType: text("reference_type"),
    referenceId: text("reference_id"),
    orderId: text("order_id"),
    actor: text("actor"),
    idempotencyKey: text("idempotency_key").unique(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("inventory_ledger_product_idx").on(table.productId),
    index("inventory_ledger_sku_idx").on(table.sku),
    index("inventory_ledger_created_at_idx").on(table.createdAt),
    index("inventory_ledger_order_idx").on(table.orderId),
  ],
);

export const inventoryReservations = sqliteTable(
  "inventory_reservations",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    productId: text("product_id").notNull(),
    sku: text("sku").notNull(),
    warehouse: text("warehouse").notNull().default("main"),
    quantity: integer("quantity").notNull(),
    status: text("status").notNull().default("active"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("inventory_reservations_order_product_idx").on(
      table.orderId,
      table.productId,
      table.warehouse,
    ),
    index("inventory_reservations_order_idx").on(table.orderId),
    index("inventory_reservations_status_expires_idx").on(table.status, table.expiresAt),
    index("inventory_reservations_product_idx").on(table.productId, table.warehouse),
  ],
);

export const mediaAssets = sqliteTable(
  "media_assets",
  {
    id: text("id").primaryKey(),
    filename: text("filename").notNull().unique(),
    originalName: text("original_name").notNull(),
    url: text("url").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    altText: text("alt_text").notNull().default(""),
    createdAt: text("created_at").notNull(),
    createdBy: text("created_by"),
  },
  (table) => [index("media_assets_created_at_idx").on(table.createdAt)],
);

export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const shippingZones = sqliteTable("shipping_zones", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  countries: text("countries").notNull().default("[]"),
  emirates: text("emirates").notNull().default("[]"),
  priority: integer("priority").notNull().default(0),
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const shippingRates = sqliteTable(
  "shipping_rates",
  {
    id: text("id").primaryKey(),
    zoneId: text("zone_id")
      .notNull()
      .references(() => shippingZones.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    amountMinor: integer("amount_minor").notNull().default(0),
    perItem: integer("per_item").notNull().default(0),
    freeThresholdMinor: integer("free_threshold_minor"),
    minDays: integer("min_days"),
    maxDays: integer("max_days"),
    active: integer("active").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("shipping_rates_zone_idx").on(table.zoneId)],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    number: text("number").notNull().unique(),
    orderId: text("order_id").notNull().unique(),
    orderReference: text("order_reference").notNull(),
    issuedAt: text("issued_at").notNull(),
    currency: text("currency").notNull().default("AED"),
    seller: text("seller").notNull(),
    buyer: text("buyer").notNull(),
    lines: text("lines").notNull(),
    subtotal: integer("subtotal").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    shippingName: text("shipping_name"),
    shippingAmount: integer("shipping_amount").notNull().default(0),
    taxRateBp: integer("tax_rate_bp").notNull().default(0),
    taxInclusive: integer("tax_inclusive").notNull().default(0),
    taxableAmount: integer("taxable_amount").notNull().default(0),
    taxAmount: integer("tax_amount").notNull().default(0),
    total: integer("total").notNull().default(0),
    paymentReference: text("payment_reference"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("invoices_order_idx").on(table.orderId),
    index("invoices_issued_idx").on(table.issuedAt),
  ],
);

export const creditNotes = sqliteTable(
  "credit_notes",
  {
    id: text("id").primaryKey(),
    number: text("number").notNull().unique(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id),
    invoiceNumber: text("invoice_number").notNull(),
    orderId: text("order_id").notNull(),
    orderReference: text("order_reference").notNull(),
    refundId: text("refund_id").notNull().unique(),
    issuedAt: text("issued_at").notNull(),
    currency: text("currency").notNull().default("AED"),
    seller: text("seller").notNull(),
    buyer: text("buyer").notNull(),
    lines: text("lines").notNull(),
    reason: text("reason").notNull().default(""),
    taxRateBp: integer("tax_rate_bp").notNull().default(0),
    taxableAmount: integer("taxable_amount").notNull().default(0),
    taxAmount: integer("tax_amount").notNull().default(0),
    total: integer("total").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("credit_notes_order_idx").on(table.orderId),
    index("credit_notes_invoice_idx").on(table.invoiceId),
    index("credit_notes_issued_idx").on(table.issuedAt),
  ],
);

export const documentSequences = sqliteTable(
  "document_sequences",
  {
    kind: text("kind").notNull(),
    year: integer("year").notNull(),
    lastSequence: integer("last_sequence").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.kind, table.year] })],
);

export const shipments = sqliteTable(
  "shipments",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull(),
    orderId: text("order_id").notNull(),
    carrier: text("carrier").notNull().default(""),
    service: text("service").notNull().default(""),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    status: text("status").notNull().default("pending"),
    notes: text("notes").notNull().default(""),
    cancelReason: text("cancel_reason").notNull().default(""),
    shippedAt: text("shipped_at"),
    deliveredAt: text("delivered_at"),
    cancelledAt: text("cancelled_at"),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("shipments_reference_idx").on(table.reference),
    index("shipments_order_idx").on(table.orderId),
    index("shipments_status_idx").on(table.status),
    index("shipments_created_at_idx").on(table.createdAt),
  ],
);

export const shipmentItems = sqliteTable(
  "shipment_items",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    orderId: text("order_id").notNull(),
    lineIndex: integer("line_index").notNull(),
    lineKey: text("line_key").notNull(),
    productId: text("product_id").notNull(),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    options: text("options").notNull().default("{}"),
    quantity: integer("quantity").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("shipment_items_shipment_idx").on(table.shipmentId),
    index("shipment_items_order_idx").on(table.orderId),
    index("shipment_items_line_idx").on(table.orderId, table.lineKey),
  ],
);

export const orderEvents = sqliteTable(
  "order_events",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    metadata: text("metadata").notNull().default("{}"),
    visibleToCustomer: integer("visible_to_customer").notNull().default(1),
    actor: text("actor"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("order_events_order_idx").on(table.orderId, table.createdAt)],
);

export const emailOutbox = sqliteTable(
  "email_outbox",
  {
    id: text("id").primaryKey(),
    template: text("template").notNull(),
    toEmail: text("to_email").notNull(),
    toName: text("to_name").notNull().default(""),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    text: text("text").notNull(),
    status: text("status").notNull().default("queued"),
    provider: text("provider").notNull().default("resend"),
    providerMessageId: text("provider_message_id"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lastError: text("last_error"),
    nextAttemptAt: text("next_attempt_at").notNull(),
    dedupeKey: text("dedupe_key"),
    orderId: text("order_id"),
    userId: text("user_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    sentAt: text("sent_at"),
  },
  (table) => [
    uniqueIndex("email_outbox_dedupe_key_idx").on(table.dedupeKey),
    index("email_outbox_status_idx").on(table.status, table.nextAttemptAt),
    index("email_outbox_order_idx").on(table.orderId),
    index("email_outbox_created_at_idx").on(table.createdAt),
  ],
);

export const passwordResetTokens = sqliteTable(
  "password_reset_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    requestedIp: text("requested_ip"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_hash_idx").on(table.tokenHash),
    index("password_reset_tokens_user_idx").on(table.userId),
  ],
);

export const emailVerificationTokens = sqliteTable(
  "email_verification_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("email_verification_tokens_hash_idx").on(table.tokenHash),
    index("email_verification_tokens_user_idx").on(table.userId),
  ],
);
