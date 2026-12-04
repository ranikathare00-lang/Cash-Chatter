import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "stream";
import {
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from "@workspace/api-zod";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { db, entriesTable, storesTable, invoicesTable, businessRecordsTable } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * POST /storage/uploads/request-url
 *
 * Request a presigned URL for file upload.
 * The client sends JSON metadata (name, size, contentType) — NOT the file.
 * Then uploads the file directly to the returned presigned URL.
 */
router.post("/storage/uploads/request-url", async (req: Request, res: Response) => {
  const userId = (req as any).session?.userId as number | undefined;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid required fields" });
    return;
  }

  try {
    const { name, size, contentType } = parsed.data;
    if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(contentType) || size < 1 || size > 8 * 1024 * 1024 ||
        name.length > 180 || name.includes("/") || name.includes("\\")) {
      res.status(400).json({ error: "Upload must be a supported image smaller than 8 MiB" });
      return;
    }

    const uploadURL = await objectStorageService.getObjectEntityUploadURL(userId);
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: { name, size, contentType },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, "Error generating upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * These are served from a separate path from /public-objects and can optionally
 * be protected with authentication or ACL checks based on the use case.
 */
router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  try {
    const userId = (req as any).session?.userId as number | undefined;
    if (!userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const objectPath = `/objects/${wildcardPath}`;
    const aliases = [objectPath, `/api/storage${objectPath}`];
    const [entryAttachment] = await db.select({ id: entriesTable.id }).from(entriesTable)
      .innerJoin(storesTable, eq(entriesTable.storeId, storesTable.id))
      .where(and(inArray(entriesTable.imageUrl, aliases), eq(storesTable.userId, userId))).limit(1);
    const [storeLogo] = await db.select({ id: storesTable.id }).from(storesTable)
      .where(and(inArray(storesTable.logoPath, aliases), eq(storesTable.userId, userId))).limit(1);
    const [invoiceLogo] = await db.select({ id: invoicesTable.id }).from(invoicesTable)
      .innerJoin(storesTable, eq(invoicesTable.storeId, storesTable.id))
      .where(and(inArray(invoicesTable.storeLogoPath, aliases), eq(storesTable.userId, userId))).limit(1);
    const savedDocuments = await db.select({ kind: businessRecordsTable.kind, payload: businessRecordsTable.payload })
      .from(businessRecordsTable).where(eq(businessRecordsTable.userId, userId));
    const paymentImage = savedDocuments.some(r => r.kind === "qr" && r.payload.kind === "image" && aliases.includes(String(r.payload.value)));
    const frozenBillImage = savedDocuments.some(r => {
      const snapshot = r.payload.snapshot as Record<string, unknown> | undefined;
      return r.kind === "bill" && snapshot?.qrKind === "image" && aliases.includes(String(snapshot.qrValue));
    });
    if (!entryAttachment && !storeLogo && !invoiceLogo && !paymentImage && !frozenBillImage) {
      res.status(403).json({ error: "Private object is not attached to an entry or store owned by this account" });
      return;
    }
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const validatedImageType = await objectStorageService.getValidatedImageContentType(objectPath, true);
    if (!validatedImageType) {
      res.status(415).json({ error: "Private object is not a valid supported image" });
      return;
    }

    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader("Content-Type", validatedImageType);
    res.setHeader("Cache-Control", "private, no-store");

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
