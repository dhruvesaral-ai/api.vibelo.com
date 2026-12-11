import "dotenv/config";
import { randomUUID } from "node:crypto";
import { imageKitProvider } from "./imagekit.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export class InvalidImageError extends Error {}

export type UploadedImage = {
  provider: string;
  id: string;
  url: string;
};

type ImageUpload = {
  bytes: Buffer;
  folder: string;
  visibility: "public" | "private";
};

export type ImageUploadProvider = {
  upload(image: ImageUpload & { mimeType: string; fileName: string }): Promise<UploadedImage>;
};

export function imageFormat(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))) {
    return { mimeType: "image/webp", extension: "webp" };
  }
  throw new InvalidImageError("Choose a JPEG, PNG, or WebP image.");
}

export function configuredProvider(): ImageUploadProvider {
  const name = process.env.IMAGE_UPLOAD_PROVIDER?.trim() || "imagekit";
  switch (name) {
    case "imagekit":
      return imageKitProvider(process.env.IMAGE_KIT_PRIVATE_KEY?.trim());
    default:
      throw new Error("Unsupported image upload provider.");
  }
}

export async function uploadImage(image: ImageUpload): Promise<UploadedImage> {
  if (image.bytes.length === 0 || image.bytes.length > MAX_IMAGE_BYTES) {
    throw new InvalidImageError("Choose an image no larger than 5 MiB.");
  }
  if (!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(image.folder)) {
    throw new Error("Invalid image upload folder.");
  }

  const { mimeType, extension } = imageFormat(image.bytes);
  return configuredProvider().upload({ ...image, mimeType, fileName: `${randomUUID()}.${extension}` });
}
