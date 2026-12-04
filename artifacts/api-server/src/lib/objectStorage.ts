import { randomUUID } from "node:crypto";
import { normalizeLegacyPrivateObjectPath } from "./objectPaths";
import { getSupabaseAdmin, SUPABASE_STORAGE_BUCKET } from "./supabase";

export type StoredObjectFile = {
  key: string;
  isPublic: boolean;
  buffer: Buffer;
  contentType: string;
};

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

function detectImageMimeType(sample: Buffer): string {
  const starts = (...bytes: number[]) =>
    bytes.every((byte, index) => sample[index] === byte);

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return "image/png";
  }
  if (starts(0xff, 0xd8, 0xff)) {
    return "image/jpeg";
  }
  if (sample.toString("ascii", 0, 3) === "GIF") {
    return "image/gif";
  }
  if (
    sample.toString("ascii", 0, 4) === "RIFF" &&
    sample.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    sample.toString("ascii", 4, 8) === "ftyp" &&
    ["avif", "avis"].includes(sample.toString("ascii", 8, 12))
  ) {
    return "image/avif";
  }
  return "";
}

export class ObjectStorageService {
  constructor() {}

  async searchPublicObject(filePath: string): Promise<StoredObjectFile | null> {
    const cleanPath = filePath.replace(/^\/+/, "");
    if (!cleanPath) return null;
    const key = `public/${cleanPath}`;
    try {
      const { data, error } = await getSupabaseAdmin()
        .storage
        .from(SUPABASE_STORAGE_BUCKET)
        .download(key);
      if (error || !data) return null;
      const buffer = Buffer.from(await data.arrayBuffer());
      return {
        key,
        isPublic: true,
        buffer,
        contentType: data.type || "application/octet-stream",
      };
    } catch {
      return null;
    }
  }

  async downloadObject(
    file: StoredObjectFile,
    cacheTtlSec: number = 3600,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "Content-Type": file.contentType || "application/octet-stream",
      "Cache-Control": `${file.isPublic ? "public" : "private"}, max-age=${cacheTtlSec}`,
      "Content-Length": String(file.buffer.byteLength),
    };
    return new Response(new Uint8Array(file.buffer), { headers });
  }

  async getObjectEntityUploadURL(userId: number): Promise<string> {
    const objectId = randomUUID();
    const objectKey = `uploads/${userId}/${objectId}`;
    const { data, error } = await getSupabaseAdmin()
      .storage
      .from(SUPABASE_STORAGE_BUCKET)
      .createSignedUploadUrl(objectKey);

    if (error || !data?.signedUrl) {
      throw new Error(error?.message || "Failed to create Supabase signed upload URL");
    }
    return data.signedUrl;
  }

  async validateUserImagePath(objectPath: string, userId: number): Promise<boolean> {
    const normalizedPath = this.normalizeObjectEntityPath(objectPath);
    if (!normalizedPath.startsWith(`/objects/uploads/${userId}/`)) return false;
    return (await this.getValidatedImageContentType(normalizedPath)) !== null;
  }

  async validateImageObjectPath(objectPath: string): Promise<boolean> {
    return (await this.getValidatedImageContentType(objectPath)) !== null;
  }

  async getValidatedImageContentType(
    objectPath: string,
    allowLegacyGenericMime = false,
  ): Promise<string | null> {
    const normalizedPath = this.normalizeObjectEntityPath(objectPath);
    if (!normalizedPath.startsWith("/objects/")) return null;
    try {
      const file = await this.getObjectEntityFile(normalizedPath);
      const size = file.buffer.byteLength;
      if (size < 12 || size > 8 * 1024 * 1024) return null;

      const contentType = file.contentType.toLowerCase();
      const detected = detectImageMimeType(file.buffer.subarray(0, 16));
      if (!detected) return null;

      const metadataMatches =
        detected === contentType ||
        (detected === "image/jpeg" && contentType === "image/jpg") ||
        (allowLegacyGenericMime &&
          ["", "application/octet-stream", "binary/octet-stream"].includes(contentType));

      return metadataMatches ? detected : null;
    } catch {
      return null;
    }
  }

  async getObjectEntityFile(objectPath: string): Promise<StoredObjectFile> {
    const normalizedPath = this.normalizeObjectEntityPath(objectPath);
    if (!normalizedPath.startsWith("/objects/")) {
      throw new ObjectNotFoundError();
    }

    const key = normalizedPath.slice("/objects/".length);
    if (!key || key.includes("..")) {
      throw new ObjectNotFoundError();
    }

    const { data, error } = await getSupabaseAdmin()
      .storage
      .from(SUPABASE_STORAGE_BUCKET)
      .download(key);

    if (error || !data) {
      throw new ObjectNotFoundError();
    }

    const buffer = Buffer.from(await data.arrayBuffer());
    return {
      key,
      isPublic: false,
      buffer,
      contentType: data.type || "application/octet-stream",
    };
  }

  normalizeObjectEntityPath(rawPath: string): string {
    const path = normalizeLegacyPrivateObjectPath(rawPath);
    if (!path.startsWith("http://") && !path.startsWith("https://")) {
      return path;
    }

    try {
      const url = new URL(path);
      const marker = `/${SUPABASE_STORAGE_BUCKET}/`;
      const idx = url.pathname.indexOf(marker);
      if (idx !== -1) {
        const key = url.pathname.slice(idx + marker.length).replace(/^\/+/, "");
        if (key) return `/objects/${key}`;
      }
      return url.pathname;
    } catch {
      return path;
    }
  }
}
