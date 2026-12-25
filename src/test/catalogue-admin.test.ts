import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  deleteAdminCategory,
  deleteAdminProduct,
  getAdminProduct,
  listAdminCategories,
  listAdminProducts,
  saveAdminCategory,
  saveAdminProduct,
} from "@/lib/catalogue.server";
import {
  CatalogueImportFileError,
  parseCsvTable,
  parseXlsxTable,
  runCatalogueImport,
} from "@/lib/catalogue-import.server";
import {
  deleteMediaAsset,
  listMediaAssets,
  storeMediaAsset,
  updateMediaAlt,
} from "@/lib/media.server";
import { loadStoreCategories, loadStoreProducts } from "@/lib/inventory.server";
import { createOrderWithReservation, type OrderLine } from "@/lib/orders.server";
import { openDb } from "@/lib/db.server";
import type { AdminProduct } from "@/lib/catalogue-admin";
import { cleanupTestDatabase, createTestDatabase, type TestDatabase } from "./db-helper";

let pg: TestDatabase | undefined;
let dir = "";
let mediaDir = "";

const db = () => openDb();
const count = async (sql: string, ...params: Array<string | number>) => {
  const row = await db()
    .prepare(sql)
    .get<{ n: string }>(...params);
  return Number(row?.n ?? 0);
};

const csvBytes = (text: string) => new TextEncoder().encode(text);

const tinyPng = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const placeOrder = async (product: AdminProduct, quantity: number) => {
  const line: OrderLine = {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    options: {},
    unitAmount: product.priceMinor,
    quantity,
  };
  return createOrderWithReservation({
    customer: {
      name: "Catalogue Test",
      email: `catalogue-${Date.now()}@example.com`,
      phone: "+971500000001",
      address: "Test Warehouse 1",
      city: "Dubai",
      country: "United Arab Emirates",
      notes: "",
    },
    lines: [line],
    subtotal: product.priceMinor * quantity,
    currency: "AED",
    paymentMode: "stripe",
  });
};

const crc32 = (data: Buffer): number => {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const buildZip = (files: Array<{ name: string; data: Buffer; method: 0 | 8 }>): Uint8Array => {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const compressed = file.method === 8 ? deflateRawSync(file.data) : file.data;
    const checksum = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(file.method, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, compressed);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(file.method, 10);
    header.writeUInt32LE(0, 12);
    header.writeUInt32LE(0, 16);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(file.data.length, 24);
    header.writeUInt16LE(nameBuf.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...chunks, centralBuf, eocd]));
};

const buildWorkbook = (): Uint8Array => {
  const shared = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="10" uniqueCount="10">
  <si><t>SKU</t></si><si><t>Name</t></si><si><t>Category</t></si><si><t>Price</t></si><si><t>Stock</t></si>
  <si><t>XLS-1</t></si><si><t>Workbook Imported Lamp</t></si><si><t>Automotive lighting</t></si><si><t>Fog Light Kit</t></si>
</sst>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="s"><v>2</v></c>
      <c r="D1" t="s"><v>3</v></c>
      <c r="E1" t="s"><v>4</v></c>
    </row>
    <row r="3">
      <c r="A3" t="s"><v>5</v></c>
      <c r="B3" t="s"><v>6</v></c>
      <c r="C3" t="s"><v>7</v></c>
      <c r="D3"><v>88.5</v></c>
      <c r="E3"><v>3</v></c>
    </row>
  </sheetData>
</worksheet>`;
  // Rows intentionally skip row 2 to verify original Excel row numbers are preserved.
  return buildZip([
    { name: "xl/sharedStrings.xml", data: Buffer.from(shared, "utf8"), method: 0 },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet, "utf8"), method: 8 },
  ]);
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "aldoha-catalogue-"));
  mediaDir = join(dir, "media");
  process.env["CATALOGUE_MEDIA_DIR"] = mediaDir;
  pg = await createTestDatabase();
});

afterAll(async () => {
  await cleanupTestDatabase(pg);
  delete process.env["CATALOGUE_MEDIA_DIR"];
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("admin category CRUD", () => {
  it("creates, edits and protects categories", async () => {
    const created = await saveAdminCategory(
      {
        title: "Performance Parts",
        blurb: "Intakes, exhausts and performance upgrades.",
        image: "/light1.png",
        sortOrder: 42,
      },
      "user:test",
    );
    expect(created.slug).toBe("performance-parts");
    expect(created.productCount).toBe(0);
    expect((await listAdminCategories()).some((category) => category.slug === "performance-parts")).toBe(true);

    await expect(
      saveAdminCategory({ title: "Performance Parts" }, "user:test"),
    ).rejects.toThrow(/already exists/i);
    await expect(
      saveAdminCategory(
        { originalSlug: "performance-parts", slug: "renamed-slug", title: "Performance Parts" },
        "user:test",
      ),
    ).rejects.toThrow(/cannot be changed/i);

    const updated = await saveAdminCategory(
      {
        originalSlug: "performance-parts",
        title: "Performance Upgrades",
        blurb: "Updated blurb",
        sortOrder: 7,
      },
      "user:test",
    );
    expect(updated.title).toBe("Performance Upgrades");
    expect(updated.blurb).toBe("Updated blurb");
    expect(updated.sortOrder).toBe(7);
    expect(updated.image).toBe("/light1.png");

    await expect(deleteAdminCategory("automotive-lighting", "user:test")).rejects.toThrow(
      /Cannot delete/i,
    );
  });

  it("publishes category metadata to the storefront loader", async () => {
    const categories = await loadStoreCategories();
    const performance = categories.find((category) => category.slug === "performance-parts");
    expect(performance?.title).toBe("Performance Upgrades");
  });
});

describe("admin product CRUD", () => {
  let created: AdminProduct;

  it("creates a product with initial stock ledger movement", async () => {
    created = await saveAdminProduct(
      {
        sku: "test-100",
        name: "Test Cold Air Intake",
        categorySlug: "performance-parts",
        description: "Mandrel-bent intake kit.",
        priceMinor: 123456,
        currency: "AED",
        image: "/light2.png",
        options: [{ name: "Finish", values: ["Black", "Polished"] }],
        specs: [{ label: "Warranty", value: "12 months" }],
        status: "active",
        initialStock: 7,
      },
      "user:test",
    );
    expect(created.sku).toBe("TEST-100");
    expect(created.id.startsWith("p")).toBe(true);
    expect(created.slug).toBe("test-cold-air-intake");
    expect(created.priceMinor).toBe(123456);
    expect(created.quantity).toBe(7);
    expect(created.available).toBe(7);
    expect(created.options).toEqual([{ name: "Finish", values: ["Black", "Polished"] }]);
    expect(created.specs).toEqual([{ label: "Warranty", value: "12 months" }]);

    const ledger = await db()
      .prepare(
        "SELECT delta, reason, reference_type, balance_after FROM inventory_ledger WHERE product_id = ?",
      )
      .get<{ delta: number; reason: string; reference_type: string; balance_after: number }>(
        created.id,
      );
    expect(Number(ledger!.delta)).toBe(7);
    expect(ledger!.reason).toBe("initial_stock");
    expect(ledger!.reference_type).toBe("catalogue");
    expect(Number(ledger!.balance_after)).toBe(7);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'product.created' AND entity_id = ?",
        created.id,
      ),
    ).toBe(1);
  });

  it("validates SKU, slug and media constraints and updates metadata without changing SKU or stock", async () => {
    await expect(
      saveAdminProduct(
        { sku: "TEST-100", name: "Duplicate SKU", categorySlug: "performance-parts", priceMinor: 100 },
        "user:test",
      ),
    ).rejects.toThrow(/already exists/i);
    await expect(
      saveAdminProduct(
        {
          sku: "TEST-101",
          name: "Blocked Image",
          categorySlug: "performance-parts",
          priceMinor: 100,
          image: "ftp://evil.example/x.png",
        },
        "user:test",
      ),
    ).rejects.toThrow(/local path/i);
    await expect(
      saveAdminProduct(
        {
          sku: "TEST-102",
          name: "Duplicate Slug",
          slug: created.slug,
          categorySlug: "performance-parts",
          priceMinor: 100,
        },
        "user:test",
      ),
    ).rejects.toThrow(/already used/i);

    const updated = await saveAdminProduct(
      {
        id: created.id,
        sku: "TEST-100",
        name: "Test Cold Air Intake v2",
        slug: "test-intake-v2",
        categorySlug: "performance-parts",
        description: "Updated description",
        priceMinor: 130000,
        image: "/light3.png",
        options: [{ name: "Finish", values: ["Black"] }],
        specs: [],
        status: "draft",
      },
      "user:test",
    );
    expect(updated.id).toBe(created.id);
    expect(updated.sku).toBe("TEST-100");
    expect(updated.slug).toBe("test-intake-v2");
    expect(updated.quantity).toBe(7);
    expect(updated.status).toBe("draft");
    expect(
      await count("SELECT COUNT(*) AS n FROM inventory_ledger WHERE product_id = ?", created.id),
    ).toBe(1);

    await expect(
      saveAdminProduct(
        { id: created.id, sku: "OTHER-SKU", name: "Changed SKU", categorySlug: "performance-parts", priceMinor: 100 },
        "user:test",
      ),
    ).rejects.toThrow(/SKU cannot be changed/i);

    let storefront = await loadStoreProducts();
    expect(storefront.some((product) => product.id === created.id)).toBe(false);

    const active = await saveAdminProduct(
      {
        id: created.id,
        sku: "TEST-100",
        name: updated.name,
        categorySlug: "performance-parts",
        priceMinor: updated.priceMinor,
        status: "active",
      },
      "user:test",
    );
    expect(active.status).toBe("active");
    storefront = await loadStoreProducts();
    const storeProduct = storefront.find((product) => product.id === created.id);
    expect(storeProduct?.category).toBe("Performance Upgrades");
    expect(storeProduct?.inStock).toBe(true);
    expect(storeProduct?.["sku" as keyof typeof storeProduct]).toBe("TEST-100");
  });

  it("supports search, filters and pagination", async () => {
    const page = await listAdminProducts({
      query: "intake v2",
      category: "performance-parts",
      status: "active",
      page: 1,
      pageSize: 10,
    });
    expect(page.total).toBe(1);
    expect(page.items[0]?.id).toBe(created.id);
    expect(page.categories.some((category) => category.slug === "performance-parts")).toBe(true);
    expect(page.shopifyConfigured).toBe(false);
  });

  it("blocks deleting products referenced by orders and deletes unreferenced products", async () => {
    const deletable = await saveAdminProduct(
      { sku: "DEL-1", name: "Disposable Product", categorySlug: "performance-parts", priceMinor: 500, initialStock: 2 },
      "user:test",
    );
    await expect(deleteAdminProduct(deletable.id, "user:test")).resolves.toEqual({ ok: true });
    expect(await getAdminProduct(deletable.id)).toBeNull();
    expect(
      await count("SELECT COUNT(*) AS n FROM inventory_levels WHERE product_id = ?", deletable.id),
    ).toBe(0);

    const order = await placeOrder(created, 1);
    await expect(deleteAdminProduct(created.id, "user:test")).rejects.toThrow(
      /referenced by order/i,
    );
    expect(order.lines[0]?.productId).toBe(created.id);

    const blockedCategory = await saveAdminCategory({ title: "Temporary Category" }, "user:test");
    expect(blockedCategory.slug).toBe("temporary-category");
    await expect(deleteAdminCategory("temporary-category", "user:test")).resolves.toEqual({
      ok: true,
    });
  });
});

describe("catalogue import", () => {
  it("parses quoted CSV and alternate delimiters", () => {
    const table = parseCsvTable(
      'SKU;Name;Category;Price\nIMP-A;"Lamp, LED ""Pro""";Automotive lighting;99.5\n',
    );
    expect(table.headers).toEqual(["SKU", "Name", "Category", "Price"]);
    expect(table.rows[0]?.values[1]).toBe('Lamp, LED "Pro"');
    const tsv = parseCsvTable("SKU\tName\tCategory\tPrice\nIMP-B\tFog Lamp\tAutomotive lighting\t10\n");
    expect(tsv.rows[0]?.values[0]).toBe("IMP-B");
  });

  it("parses XLSX workbooks including deflated entries and preserves row numbers", () => {
    const table = parseXlsxTable(buildWorkbook());
    expect(table.headers).toEqual(["SKU", "Name", "Category", "Price", "Stock"]);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0]?.rowNumber).toBe(3);
    expect(table.rows[0]?.values).toEqual(["XLS-1", "Workbook Imported Lamp", "Automotive lighting", "88.5", "3"]);
  });

  it("rejects legacy .xls and invalid files", async () => {
    await expect(
      runCatalogueImport({ bytes: csvBytes("anything"), filename: "legacy.xls", mode: "validate" }),
    ).rejects.toThrow(/Legacy \.xls/i);
    await expect(
      runCatalogueImport({ bytes: csvBytes(""), filename: "empty.csv", mode: "validate" }),
    ).rejects.toThrow(CatalogueImportFileError);
  });

  it("validates without writing and reports row-level errors", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM products");
    const csv = [
      "sku,name,category,price,stock,options,specs,image,status",
      'IMP-1001,Import Test Lamp,Automotive lighting,99.50,5,"[{""name"":""Color"",""values"":[""Red"",""Blue""]}]","[{""label"":""Warranty"",""value"":""6 months""}]",/light2.png,active',
    ].join("\n");
    const dry = await runCatalogueImport({ bytes: csvBytes(csv), filename: "test.csv", mode: "validate" });
    expect(dry.applied).toBe(false);
    expect(dry.importId).toBeNull();
    expect(dry.validRows).toBe(1);
    expect(dry.createCount).toBe(1);
    expect(dry.errorCount).toBe(0);
    expect(dry.preview[0]?.action).toBe("create");
    expect(dry.preview[0]?.stock).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM products")).toBe(before);

    const bad = [
      "sku,name,category,price,stock,options,specs,image",
      "BAD-1,,Missing Category,abc,1,bad-json,[],uploads/x.png",
      "BAD-1,Duplicate SKU,Automotive lighting,10,1,,[],/light1.png",
      "BAD-2,Below Zero Stock,Automotive lighting,10,-3,,[],/ok.png",
    ].join("\n");
    const badResult = await runCatalogueImport({ bytes: csvBytes(bad), filename: "bad.csv", mode: "validate" });
    expect(badResult.errorCount).toBeGreaterThan(0);
    expect(badResult.errors.some((error) => error.rowNumber === 2 && error.field === "Name")).toBe(true);
    expect(badResult.errors.some((error) => error.field === "Category")).toBe(true);
    expect(badResult.errors.some((error) => error.field === "Price")).toBe(true);
    expect(badResult.errors.some((error) => error.field === "Options")).toBe(true);
    expect(badResult.errors.some((error) => error.field === "Image")).toBe(true);
    expect(badResult.errors.some((error) => error.field === "Status" || error.field === "Currency")).toBe(false);
    expect(badResult.validRows).toBe(0);
  });

  it("applies imports atomically, creates stock through the ledger and is idempotent", async () => {
    const csv = [
      "sku,name,category,price,stock,description,options,specs,image,status",
      'IMP-1001,Import Test Lamp,Automotive lighting,99.50,5,Imported description,"[{""name"":""Color"",""values"":[""Red"",""Blue""]}]","[{""label"":""Warranty"",""value"":""6 months""}]",/light2.png,active',
    ].join("\n");
    const applied = await runCatalogueImport({
      bytes: csvBytes(csv),
      filename: "test.csv",
      mode: "apply",
      actor: "user:test",
    });
    expect(applied.applied).toBe(true);
    expect(applied.importId).toBeTruthy();
    expect(applied.createCount).toBe(1);
    expect(applied.stockAdjustmentCount).toBe(1);

    const row = await db()
      .prepare(
        `SELECT p.*, l.quantity AS quantity FROM products p
         JOIN inventory_levels l ON l.product_id = p.id WHERE p.sku = 'IMP-1001'`,
      )
      .get<Record<string, unknown>>();
    expect(Number(row!["price_minor"])).toBe(9950);
    expect(Number(row!["quantity"])).toBe(5);
    expect(row!["status"]).toBe("active");
    expect(JSON.parse(String(row!["options"]))).toEqual([
      { name: "Color", values: ["Red", "Blue"] },
    ]);
    const productId = String(row!["id"]);
    const ledgerRows = () =>
      db()
        .prepare(
          "SELECT delta, reason, reference_type, reference_id FROM inventory_ledger WHERE product_id = ? ORDER BY seq ASC",
        )
        .all<{
          delta: number;
          reason: string;
          reference_type: string;
          reference_id: string;
        }>(productId);
    expect(await ledgerRows()).toHaveLength(1);
    expect((await ledgerRows())[0]?.reason).toBe("catalogue_import");
    expect((await ledgerRows())[0]?.reference_type).toBe("catalogue_import");
    expect((await ledgerRows())[0]?.reference_id).toBe(applied.importId);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'catalogue.import.applied' AND entity_id = ?",
        applied.importId ?? "",
      ),
    ).toBe(1);

    const repeat = await runCatalogueImport({ bytes: csvBytes(csv), filename: "test.csv", mode: "apply" });
    expect(repeat.applied).toBe(true);
    expect(repeat.unchangedCount).toBe(1);
    expect(repeat.createCount).toBe(0);
    expect(repeat.updateCount).toBe(0);
    expect(repeat.stockAdjustmentCount).toBe(0);
    expect(await ledgerRows()).toHaveLength(1);

    const updateCsv = [
      "sku,name,category,price,stock",
      "IMP-1001,Import Test Lamp Updated,Automotive lighting,110.00,8",
    ].join("\n");
    const updated = await runCatalogueImport({ bytes: csvBytes(updateCsv), filename: "update.csv", mode: "apply" });
    expect(updated.applied).toBe(true);
    expect(updated.updateCount).toBe(1);
    expect(updated.stockAdjustmentCount).toBe(1);
    const updatedRow = await db()
      .prepare("SELECT id, name, price_minor, slug FROM products WHERE sku = 'IMP-1001'")
      .get<Record<string, unknown>>();
    expect(String(updatedRow!["id"])).toBe(productId);
    expect(updatedRow!["name"]).toBe("Import Test Lamp Updated");
    expect(Number(updatedRow!["price_minor"])).toBe(11000);
    const ledgerAfter = await ledgerRows();
    expect(ledgerAfter).toHaveLength(2);
    expect(Number(ledgerAfter[1]?.delta)).toBe(3);
    const level = await db()
      .prepare("SELECT quantity FROM inventory_levels WHERE product_id = ?")
      .get<{ quantity: number }>(productId);
    expect(Number(level!.quantity)).toBe(8);
  });

  it("refuses to apply an import when any row has errors", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM products");
    const csv = [
      "sku,name,category,price,stock",
      "GOOD-1,Valid Row,Automotive lighting,10,2",
      "BAD-ROW,Invalid Row,Automotive lighting,not-a-price,2",
    ].join("\n");
    const result = await runCatalogueImport({ bytes: csvBytes(csv), filename: "mixed.csv", mode: "apply" });
    expect(result.applied).toBe(false);
    expect(result.importId).toBeNull();
    expect(result.errorCount).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM products")).toBe(before);
    expect(
      await count("SELECT COUNT(*) AS n FROM products WHERE sku IN ('GOOD-1', 'BAD-ROW')"),
    ).toBe(0);
  });

  it("creates missing categories only when enabled", async () => {
    const csv = [
      "sku,name,category,price,stock",
      "NEWCAT-1,New Category Product,Brand New Category,25,0",
    ].join("\n");
    const without = await runCatalogueImport({ bytes: csvBytes(csv), filename: "cat.csv", mode: "validate" });
    expect(without.errorCount).toBe(1);
    expect(without.errors[0]?.field).toBe("Category");

    const withFlag = await runCatalogueImport({
      bytes: csvBytes(csv),
      filename: "cat.csv",
      mode: "validate",
      createMissingCategories: true,
    });
    expect(withFlag.errorCount).toBe(0);
    expect(withFlag.categoriesToCreate).toEqual([
      { slug: "brand-new-category", title: "Brand New Category" },
    ]);
    expect(
      await count("SELECT COUNT(*) AS n FROM categories WHERE slug = 'brand-new-category'"),
    ).toBe(0);

    const applied = await runCatalogueImport({
      bytes: csvBytes(csv),
      filename: "cat.csv",
      mode: "apply",
      createMissingCategories: true,
    });
    expect(applied.applied).toBe(true);
    expect(applied.createCount).toBe(1);
    expect(
      await count("SELECT COUNT(*) AS n FROM categories WHERE slug = 'brand-new-category'"),
    ).toBe(1);
    const product = await db()
      .prepare("SELECT category_slug FROM products WHERE sku = 'NEWCAT-1'")
      .get<{ category_slug: string }>();
    expect(product!.category_slug).toBe("brand-new-category");
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM inventory_levels WHERE product_id = (SELECT id FROM products WHERE sku = 'NEWCAT-1') AND quantity = 0",
      ),
    ).toBe(1);
  });

  it("rejects stock below reserved quantities and supports XLSX validation", async () => {
    const existing = await db()
      .prepare("SELECT id, sku, name, price_minor FROM products WHERE sku = 'IMP-1001'")
      .get<{ id: string; sku: string; name: string; price_minor: number }>();
    const product = (await getAdminProduct(existing!.id))!;
    await placeOrder(product, 2);

    const belowReserved = await runCatalogueImport({
      bytes: csvBytes("sku,name,category,price,stock\nIMP-1001,Import Test Lamp Updated,Automotive lighting,110.00,1\n"),
      filename: "reserved.csv",
      mode: "validate",
    });
    expect(belowReserved.errorCount).toBe(1);
    expect(belowReserved.errors[0]?.field).toBe("Stock");
    expect(belowReserved.errors[0]?.message).toMatch(/reserved/i);

    const xlsxResult = await runCatalogueImport({
      bytes: buildWorkbook(),
      filename: "stock.xlsx",
      mode: "validate",
    });
    expect(xlsxResult.errorCount).toBe(0);
    expect(xlsxResult.validRows).toBe(1);
    expect(xlsxResult.preview[0]?.sku).toBe("XLS-1");
    expect(xlsxResult.preview[0]?.priceMinor).toBe(8850);
    expect(xlsxResult.preview[0]?.stock).toBe(3);
  });
});

describe("media library", () => {
  it("stores validated images locally, tracks usage and protects referenced files", async () => {
    await expect(
      storeMediaAsset({ bytes: csvBytes("not an image"), originalName: "x.txt", actor: "user:test" }),
    ).rejects.toThrow(/Only PNG, JPEG, WebP and GIF/i);
    await expect(
      storeMediaAsset({ bytes: new Uint8Array(0), originalName: "empty.png", actor: "user:test" }),
    ).rejects.toThrow(/empty/i);

    const asset = await storeMediaAsset({
      bytes: tinyPng,
      originalName: "../../Product Photo.png",
      altText: "Front lamp",
      actor: "user:test",
    });
    expect(asset.originalName).toBe("Product Photo.png");
    expect(asset.mimeType).toBe("image/png");
    expect(asset.url).toMatch(/^\/uploads\/catalogue\/[0-9a-f-]+\.png$/);
    const file = join(mediaDir, asset.filename);
    expect(existsSync(file)).toBe(true);
    expect((await listMediaAssets())[0]?.id).toBe(asset.id);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'media.uploaded' AND entity_id = ?",
        asset.id,
      ),
    ).toBe(1);

    const altUpdated = await updateMediaAlt({ id: asset.id, altText: "Updated alt", actor: "user:test" });
    expect(altUpdated.altText).toBe("Updated alt");

    const category = (await listAdminCategories()).find((item) => item.slug === "performance-parts")!;
    await saveAdminCategory(
      { originalSlug: category.slug, title: category.title, image: asset.url },
      "user:test",
    );
    const used = (await listMediaAssets()).find((item) => item.id === asset.id);
    expect(used?.usageCount).toBe(1);
    await expect(deleteMediaAsset({ id: asset.id, actor: "user:test" })).rejects.toThrow(/still used/i);
    expect(existsSync(file)).toBe(true);

    await saveAdminCategory(
      { originalSlug: category.slug, title: category.title, image: "/light1.png" },
      "user:test",
    );
    await expect(deleteMediaAsset({ id: asset.id, actor: "user:test" })).resolves.toEqual({ ok: true });
    expect(existsSync(file)).toBe(false);
    expect((await listMediaAssets()).some((item) => item.id === asset.id)).toBe(false);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'media.deleted' AND entity_id = ?",
        asset.id,
      ),
    ).toBe(1);
  });
});
