import { createFileRoute } from "@tanstack/react-router";
import { authErrorStatus, errorMessage, isSameOriginRequest } from "@/lib/admin-api.server";

export const Route = createFileRoute("/api/admin/media")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isSameOriginRequest(request)) {
          return Response.json({ error: "Cross-site requests are not allowed." }, { status: 403 });
        }
        try {
          const auth = await import("@/lib/auth.server");
          const actor = await auth.requirePermission("catalogue.write");
          const media = await import("@/lib/media.server");
          const maxBytes = media.MAX_MEDIA_BYTES;
          const contentLength = Number(request.headers.get("content-length") ?? "0");
          if (contentLength > maxBytes + 256 * 1024) {
            return Response.json({ error: "Images must be 5 MB or smaller." }, { status: 413 });
          }
          let form: FormData;
          try {
            form = await request.formData();
          } catch {
            return Response.json({ error: "Upload must be multipart form data." }, { status: 400 });
          }
          const file = form.get("file");
          if (!(file instanceof File)) {
            return Response.json({ error: "Select an image file to upload." }, { status: 400 });
          }
          if (file.size > maxBytes) {
            return Response.json({ error: "Images must be 5 MB or smaller." }, { status: 413 });
          }
          const altText = typeof form.get("altText") === "string" ? String(form.get("altText")) : "";
          const bytes = new Uint8Array(await file.arrayBuffer());
          const asset = await media.storeMediaAsset({
            bytes,
            originalName: file.name || "image",
            altText,
            actor: `user:${actor.id}`,
          });
          return Response.json({ asset }, { status: 201 });
        } catch (error) {
          const message = errorMessage(error);
          const status = message === "Please sign in to continue." || message === "You do not have permission to do that."
            ? authErrorStatus(message)
            : 400;
          return Response.json({ error: message }, { status });
        }
      },
    },
  },
});
