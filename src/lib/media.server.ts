import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MediaAsset } from "./catalogue-admin";
import { getDb, nowIso, transaction, type Db } from "./db.server";

export const MEDIA_URL_PREFIX = "/uploads/catalogue";
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MEDIA_BUCKET = "catalogue-media";

type MediaKind = { mimeType: string; extension: string };

type SupabaseStorageConfig = {
  url: string;
  serviceRoleKey: string;
  bucket: string;
};

export const supabaseStorageConfig = (): SupabaseStorageConfig | null => {
  const url = process.env["SUPABASE_URL"]?.trim().replace(/\/+$/, "");
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!url || !serviceRoleKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  } catch {
    return null;
  }
  return {
    url,
    serviceRoleKey,
    bucket: process.env["SUPABASE_MEDIA_BUCKET"]?.trim() || DEFAULT_MEDIA_BUCKET,
  };
};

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
    const header = String.fromCharCode(
      bytes[0]!,
      bytes[1]!,
      bytes[2]!,
      bytes[3]!,
      bytes[4]!,
      bytes[5]!,
    );
    if (header === "GIF87a" || header === "GIF89a") {
      return { mimeType: "image/gif", extension: "gif" };
    }
  }
  return null;
};

/** Root directory for uploaded catalogue media when Supabase Storage is not configured. */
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

const uploadToSupabase = async (
  config: SupabaseStorageConfig,
  filename: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> => {
  const objectUrl = `${config.url}/storage/v1/object/${encodeURIComponent(config.bucket)}/${encodeURIComponent(filename)}`;
  const response = await fetch(objectUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.serviceRoleKey}`,
      apikey: config.serviceRoleKey,
      "Content-Type": mimeType,
      "Cache-Control": "31536000",
      "x-upsert": "true",
    },
    body: Buffer.from(bytes),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(
      `Supabase Storage upload failed (${response.status}): ${detail || "no details"}`,
    );
  }
  return `${config.url}/storage/v1/object/public/${encodeURIComponent(config.bucket)}/${encodeURIComponent(filename)}`;
};

const deleteFromSupabase = async (
  config: SupabaseStorageConfig,
  filename: string,
): Promise<void> => {
  const objectUrl = `${config.url}/storage/v1/object/${encodeURIComponent(config.bucket)}/${encodeURIComponent(filename)}`;
  try {
    await fetch(objectUrl, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${config.serviceRoleKey}`,
        apikey: config.serviceRoleKey,
      },
    });
  } catch {
    // The database record is gone; a stale object is harmless.
  }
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
  usage_count?: string | number;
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

const getMediaRow = async (db: Db, id: string): Promise<MediaRow | undefined> =>
  await db.prepare(`${SELECT_MEDIA} WHERE m.id = ?`).get<MediaRow>(id);

const writeAudit = async (
  db: Db,
  actor: string,
  action: string,
  entityId: string,
  details?: Record<string, unknown>,
): Promise<void> => {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, 'media', ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actor,
      action,
      entityId,
      details ? JSON.stringify(details) : null,
      nowIso(),
    );
};

export const listMediaAssets = async (): Promise<MediaAsset[]> => {
  const rows = await getDb()
    .prepare(`${SELECT_MEDIA} ORDER BY m.created_at DESC`)
    .all<MediaRow>();
  return rows.map(toMediaAsset);
};

export const storeMediaAsset = async (input: {
  bytes: Uint8Array;
  originalName: string;
  altText?: string | undefined;
  actor?: string | undefined;
}): Promise<MediaAsset> => {
  if (input.bytes.byteLength === 0) throw new Error("The selected file is empty.");
  if (input.bytes.byteLength > MAX_MEDIA_BYTES) {
    throw new Error("Images must be 5 MB or smaller.");
  }
  const kind = detectImageKind(input.bytes);
  if (!kind) throw new Error("Only PNG, JPEG, WebP and GIF images are supported.");

  const id = randomUUID();
  const filename = `${id}.${kind.extension}`;
  const originalName = displayName(input.originalName);
  const altText = (input.altText ?? "").trim().slice(0, 200);
  const actor = input.actor?.trim() || "system";
  const now = nowIso();

  const supabase = supabaseStorageConfig();
  const written: string[] = [];
  let url: string;

  if (supabase) {
    url = await uploadToSupabase(supabase, filename, input.bytes, kind.mimeType);
  } else {
    url = `${MEDIA_URL_PREFIX}/${filename}`;
    try {
      for (const dir of storageDirs()) {
        mkdirSync(dir, { recursive: true });
        const target = resolve(dir, filename);
        writeFileSync(target, input.bytes);
        written.push(target);
      }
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
  }

  try {
    const db = getDb();
    await transaction(db, async () => {
      await db
        .prepare(
          `INSERT INTO media_assets
            (id, filename, original_name, url, mime_type, size_bytes, alt_text, created_at, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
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
      await writeAudit(db, actor, "media.uploaded", id, {
        filename,
        originalName,
        mimeType: kind.mimeType,
        sizeBytes: input.bytes.byteLength,
      });
    });
  } catch (error) {
    if (supabase) {
      await deleteFromSupabase(supabase, filename);
    }
    for (const file of written) {
      try {
        rmSync(file, { force: true });
      } catch {
        // Best-effort cleanup of the stored file.
      }
    }
    throw error;
  }

  return toMediaAsset((await getMediaRow(getDb(), id))!);
};

export const updateMediaAlt = async (input: {
  id: string;
  altText: string;
  actor?: string | undefined;
}): Promise<MediaAsset> => {
  const db = getDb();
  const altText = input.altText.trim().slice(0, 200);
  const actor = input.actor?.trim() || "system";
  await transaction(db, async () => {
    const existing = await getMediaRow(db, input.id);
    if (!existing) throw new Error("Media asset not found.");
    await db.prepare("UPDATE media_assets SET alt_text = ? WHERE id = ?").run(altText, input.id);
    await writeAudit(db, actor, "media.updated", input.id, { altText });
  });
  return toMediaAsset((await getMediaRow(db, input.id))!);
};

export const deleteMediaAsset = async (input: {
  id: string;
  actor?: string | undefined;
}): Promise<{ ok: true }> => {
  const db = getDb();
  const actor = input.actor?.trim() || "system";
  const filename = await transaction(db, async () => {
    const existing = await getMediaRow(db, input.id);
    if (!existing) throw new Error("Media asset not found.");
    const usage = Number(existing.usage_count ?? 0);
    if (usage > 0) {
      throw new Error(
        `This image is still used by ${usage} product or category image${usage === 1 ? "" : "s"}. Replace it before deleting.`,
      );
    }
    await db.prepare("DELETE FROM media_assets WHERE id = ?").run(input.id);
    await writeAudit(db, actor, "media.deleted", input.id, {
      filename: existing.filename,
      originalName: existing.original_name,
    });
    return existing.filename;
  });

  const supabase = supabaseStorageConfig();
  if (supabase) {
    await deleteFromSupabase(supabase, filename);
  }
  for (const dir of storageDirs()) {
    try {
      rmSync(resolve(dir, filename), { force: true });
    } catch {
      // The database record is gone; a stale local file is harmless.
    }
  }
  return { ok: true };
};
