import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { MediaAsset } from "./catalogue-admin";
import { getDb, nowIso, transaction } from "./db.server";

export const MEDIA_URL_PREFIX = "/uploads/catalogue";
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

type MediaKind = { mimeType: string; extension: string };

const detectImageKind = (bytes: Uint8Array): MediaKind | null => {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: "image/webp", extension: "webp" };
  }
  if (bytes.length >= 6) {
    const header = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!, bytes[4]!, bytes[5]!);
    if (header === "GIF87a" || header === "GIF89a") {
      return { mimeType: "image/gif", extension: "gif" };
    }
  }
  return null;
};

/** Root directory for uploaded catalogue media. Override with CATALOGUE_MEDIA_DIR in tests or custom hosts. */
export const mediaRootDir = (): string =>
  process.env["CATALOGUE_MEDIA_DIR"]?.trim() ||
  resolve(process.cwd(), "public", "uploads", "catalogue");

const storageDirs = (): string[] => {
  const dirs = [mediaRootDir()];
  if (!process.env["CATALOGUE_MEDIA_DIR"]?.trim()) {
    const outputPublic = resolve(process.cwd(), ".output", "public");
    if (existsSync(outputPublic)) {
      dirs.push(resolve(outputPublic, "uploads", "catalogue"));
    }
  }
  return dirs;
};

const displayName = (value: string): string => {
  const base = value.split(/[\\/]/).pop() ?? "";
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "image";
};

type MediaRow = {
  id: string;
  filename: string;
  original_name: string;
  url: string;
  mime_type: string;
  size_bytes: number;
  alt_text: string;
  created_at: string;
  created_by: string | null;
  usage_count?: number;
};

const toMediaAsset = (row: MediaRow): MediaAsset => ({
  id: row.id,
  filename: row.filename,
  originalName: row.original_name,
  url: row.url,
  mimeType: row.mime_type,
  sizeBytes: Number(row.size_bytes),
  altText: row.alt_text,
  createdAt: row.created_at,
  createdBy: row.created_by,
  usageCount: Number(row.usage_count ?? 0),
});

const SELECT_MEDIA = `
  SELECT m.*,
    ((SELECT COUNT(*) FROM products p WHERE p.image = m.url) +
     (SELECT COUNT(*) FROM categories c WHERE c.image = m.url)) AS usage_count
  FROM media_assets m
`;

const getMediaRow = (db: DatabaseSync, id: string): MediaRow | undefined =>
  db.prepare(`${SELECT_MEDIA} WHERE m.id = ?`).get(id) as MediaRow | undefined;

const writeAudit = (
  db: DatabaseSync,
  actor: string,
  action: string,
  entityId: string,
  details?: Record<string, unknown>,
) => {
  db.prepare(
    `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
     VALUES (?, ?, ?, 'media', ?, ?, ?)`,
  ).run(
    randomUUID(),
    actor,
    action,
    entityId,
    details ? JSON.stringify(details) : null,
    nowIso(),
  );
};

export const listMediaAssets = (): MediaAsset[] => {
  const rows = getDb()
    .prepare(`${SELECT_MEDIA} ORDER BY m.created_at DESC`)
    .all() as unknown as MediaRow[];
  return rows.map(toMediaAsset);
};

export const storeMediaAsset = (input: {
  bytes: Uint8Array;
  originalName: string;
  altText?: string | undefined;
  actor?: string | undefined;
}): MediaAsset => {
  if (input.bytes.byteLength === 0) throw new Error("The selected file is empty.");
  if (input.bytes.byteLength > MAX_MEDIA_BYTES) {
    throw new Error("Images must be 5 MB or smaller.");
  }
  const kind = detectImageKind(input.bytes);
  if (!kind) throw new Error("Only PNG, JPEG, WebP and GIF images are supported.");

  const id = randomUUID();
  const filename = `${id}.${kind.extension}`;
  const url = `${MEDIA_URL_PREFIX}/${filename}`;
  const originalName = displayName(input.originalName);
  const altText = (input.altText ?? "").trim().slice(0, 200);
  const actor = input.actor?.trim() || "system";
  const now = nowIso();

  const written: string[] = [];
  try {
    for (const dir of storageDirs()) {
      mkdirSync(dir, { recursive: true });
      const target = resolve(dir, filename);
      writeFileSync(target, input.bytes);
      written.push(target);
    }
    const db = getDb();
    transaction(db, () => {
      db.prepare(
        `INSERT INTO media_assets
          (id, filename, original_name, url, mime_type, size_bytes, alt_text, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        filename,
        originalName,
        url,
        kind.mimeType,
        input.bytes.byteLength,
        altText,
        now,
        actor,
      );
      writeAudit(db, actor, "media.uploaded", id, {
        filename,
        originalName,
        mimeType: kind.mimeType,
        sizeBytes: input.bytes.byteLength,
      });
    });
  } catch (error) {
    for (const file of written) {
      try {
        rmSync(file, { force: true });
      } catch {
        // Best-effort cleanup of the stored file.
      }
    }
    throw error;
  }

  return toMediaAsset(getMediaRow(getDb(), id)!);
};

export const updateMediaAlt = (input: {
  id: string;
  altText: string;
  actor?: string | undefined;
}): MediaAsset => {
  const db = getDb();
  const altText = input.altText.trim().slice(0, 200);
  const actor = input.actor?.trim() || "system";
  transaction(db, () => {
    const existing = getMediaRow(db, input.id);
    if (!existing) throw new Error("Media asset not found.");
    db.prepare("UPDATE media_assets SET alt_text = ? WHERE id = ?").run(altText, input.id);
    writeAudit(db, actor, "media.updated", input.id, { altText });
  });
  return toMediaAsset(getMediaRow(db, input.id)!);
};

export const deleteMediaAsset = (input: {
  id: string;
  actor?: string | undefined;
}): { ok: true } => {
  const db = getDb();
  const actor = input.actor?.trim() || "system";
  const filename = transaction(db, () => {
    const existing = getMediaRow(db, input.id);
    if (!existing) throw new Error("Media asset not found.");
    const usage = Number(existing.usage_count ?? 0);
    if (usage > 0) {
      throw new Error(
        `This image is still used by ${usage} product or category image${usage === 1 ? "" : "s"}. Replace it before deleting.`,
      );
    }
    db.prepare("DELETE FROM media_assets WHERE id = ?").run(input.id);
    writeAudit(db, actor, "media.deleted", input.id, {
      filename: existing.filename,
      originalName: existing.original_name,
    });
    return existing.filename;
  });

  for (const dir of storageDirs()) {
    try {
      rmSync(resolve(dir, filename), { force: true });
    } catch {
      // The database record is gone; a stale local file is harmless.
    }
  }
  return { ok: true };
};
