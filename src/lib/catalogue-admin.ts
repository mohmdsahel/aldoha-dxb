import type { ProductOption, ProductSpec } from "./catalog-meta";

export const PRODUCT_STATUSES = ["active", "draft", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export type AdminProduct = {
  id: string;
  sku: string;
  slug: string;
  name: string;
  categorySlug: string;
  categoryTitle: string;
  description: string;
  priceMinor: number;
  currency: string;
  image: string;
  options: ProductOption[];
  specs: ProductSpec[];
  status: ProductStatus;
  quantity: number;
  reserved: number;
  available: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminCategory = {
  slug: string;
  title: string;
  blurb: string;
  image: string;
  sortOrder: number;
  productCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminProductListResult = {
  items: AdminProduct[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  categories: AdminCategory[];
  shopifyConfigured: boolean;
};

export type MediaAsset = {
  id: string;
  filename: string;
  originalName: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  altText: string;
  createdAt: string;
  createdBy: string | null;
  usageCount: number;
};

export type CatalogueImportError = {
  rowNumber: number;
  sku: string;
  field: string;
  message: string;
};

export type CatalogueImportPreviewRow = {
  rowNumber: number;
  sku: string;
  name: string;
  action: "create" | "update" | "unchanged";
  categorySlug: string;
  categoryTitle: string;
  priceMinor: number;
  stock: number | null;
  stockDelta: number;
  status: ProductStatus;
};

export type CatalogueImportResult = {
  mode: "validate" | "apply";
  filename: string;
  totalRows: number;
  validRows: number;
  createCount: number;
  updateCount: number;
  unchangedCount: number;
  stockAdjustmentCount: number;
  errorCount: number;
  errors: CatalogueImportError[];
  categoriesToCreate: Array<{ slug: string; title: string }>;
  preview: CatalogueImportPreviewRow[];
  applied: boolean;
  importId: string | null;
};

export const IMPORT_COLUMNS = [
  "sku",
  "name",
  "category",
  "price",
  "stock",
  "status",
  "slug",
  "description",
  "image",
  "options",
  "specs",
  "currency",
] as const;
