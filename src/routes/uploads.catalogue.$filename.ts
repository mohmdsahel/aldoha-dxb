import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { createFileRoute } from "@tanstack/react-router";

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export const Route = createFileRoute("/uploads/catalogue/$filename")({
  server: {
    handlers: {
      GET: ({ params }) => {
        const filename = params.filename;
        const extension = filename.split(".").pop()?.toLowerCase() ?? "";
        const contentType = CONTENT_TYPES[extension];
        if (!contentType || !/^[A-Za-z0-9._-]+$/.test(filename)) {
          return new Response("Not found", { status: 404 });
        }
        const root = resolve(process.cwd(), "public", "uploads", "catalogue");
        const custom = process.env["CATALOGUE_MEDIA_DIR"]?.trim();
        const dir = custom ? resolve(custom) : root;
        const target = resolve(dir, filename);
        if (!target.startsWith(dir + sep) || !existsSync(target)) {
          return new Response("Not found", { status: 404 });
        }
        return new Response(readFileSync(target), {
          headers: {
            "content-type": contentType,
            "cache-control": "public, max-age=31536000, immutable",
            "x-content-type-options": "nosniff",
          },
        });
      },
    },
  },
});
