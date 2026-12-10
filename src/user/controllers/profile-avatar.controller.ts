import { Busboy, type BusboyInstance } from "@fastify/busboy";
import type { Request, RequestHandler } from "express";
import { InvalidImageError, MAX_IMAGE_BYTES, uploadImage } from "../../shared/image-upload/index.js";

export function readMediaFile(request: Request, limit = MAX_IMAGE_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let parser: BusboyInstance;
    try {
      const contentType = request.get("content-type");
      if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
        throw new InvalidImageError("Send one file in the file field.");
      }
      parser = new Busboy({ headers: { ...request.headers, "content-type": contentType }, limits: { files: 1, fields: 0, fileSize: limit + 1 } });
    } catch {
      reject(new InvalidImageError("Send one file in the file field."));
      return;
    }

    const chunks: Buffer[] = [];
    let invalid = false;
    parser.on("file", (field, stream) => {
      if (field !== "file") invalid = true;
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("limit", () => { invalid = true; });
      stream.on("error", reject);
    });
    parser.on("filesLimit", () => { invalid = true; });
    parser.on("fieldsLimit", () => { invalid = true; });
    parser.on("error", () => reject(new InvalidImageError("The image upload is incomplete.")));
    function abort() {
      parser.destroy();
      reject(new InvalidImageError("The image upload is incomplete."));
    }
    request.once("aborted", abort);
    parser.once("close", () => request.off("aborted", abort));
    parser.once("finish", () => {
      request.off("aborted", abort);
      const bytes = Buffer.concat(chunks);
      if (invalid || !bytes.length || bytes.length > limit) {
        reject(new InvalidImageError(`Send one file no larger than ${limit / 1024 / 1024} MiB.`));
      } else resolve(bytes);
    });
    request.pipe(parser);
  });
}

export const uploadProfileAvatar: RequestHandler = async (request, response) => {
  try {
    const bytes = await readMediaFile(request);
    const image = await uploadImage({ bytes, folder: "/avatars", visibility: "public" });
    response.status(201).json({ avatarUrl: image.url });
  } catch (error) {
    if (error instanceof InvalidImageError) {
      response.status(400).json({ error: error.message });
      return;
    }
    console.error("Avatar upload failed", error instanceof Error ? error.message : "");
    response.status(503).json({ error: "Could not upload your photo. Try again shortly." });
  }
};
