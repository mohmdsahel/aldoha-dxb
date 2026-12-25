import { createFileRoute } from "@tanstack/react-router";
import { authErrorStatus, errorMessage, isSameOriginRequest } from "@/lib/admin-api.server";

export const Route = createFileRoute("/api/admin/catalogue/import")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isSameOriginRequest(request)) {
          return Response.json({ error: "Cross-site requests are not allowed." }, { status: 403 });
        }
        try {
          const auth = await import("@/lib/auth.server");
          const actor = await auth.requirePermission("catalogue.write");
          const importer = await import("@/lib/catalogue-import.server");
          const contentLength = Number(request.headers.get("content-length") ?? "0");
          if (contentLength > importer.MAX_IMPORT_BYTES + 512 * 1024) {
            return Response.json(
              { error: "Import files must be 8 MB or smaller." },
              { status: 413 },
            );
          }
          let form: FormData;
          try {
            form = await request.formData();
          } catch {
            return Response.json({ error: "Upload must be multipart form data." }, { status: 400 });
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return Response.json({ error: "Select a CSV, TSV or XLSX file to import." }, { status: 400 });
          }
          if (file.size > importer.MAX_IMPORT_BYTES) {
            return Response.json(
              { error: "Import files must be 8 MB or smaller." },
              { status: 413 },
            );
          }
          const rawMode = String(form.get("mode") ?? "validate");
          if (rawMode !== "validate" && rawMode !== "apply") {
            return Response.json({ error: "Import mode must be validate or apply." }, { status: 400 });
          }
          const createMissingCategories = String(form.get("createMissingCategories") ?? "") === "true";
          const bytes = new Uint8Array(await file.arrayBuffer());
          const actorLabel = `user:${actor.id}`;
          const isApply = rawMode === "apply";

          const result = await importer.runCatalogueImport({
            bytes,
            filename: file.name || "catalogue.csv",
            mode: rawMode,
            createMissingCategories,
            actor: actorLabel,
          });

          if (isApply && !result.applied && result.errorCount > 0) {
            return Response.json(
              {
                error: "Import failed validation; no changes were applied.",
                result,
              },
              { status: 422 },
            );
          }
          return Response.json({ result });
        } catch (error) {
          const message = errorMessage(error);
          if (message === "Please sign in to continue." || message === "You do not have permission to do that.") {
            return Response.json({ error: message }, { status: authErrorStatus(message) });
          }
          const importer = await import("@/lib/catalogue-import.server");
          if (error instanceof importer.CatalogueImportFileError) {
            return Response.json({ error: message }, { status: 400 });
          }
          console.error("Catalogue import failed", error);
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});
