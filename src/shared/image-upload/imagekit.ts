import type { ImageUploadProvider } from "./index.js";

const endpoint = "https://upload.imagekit.io/api/v1/files/upload";

export function imageKitProvider(privateKey: string | undefined): ImageUploadProvider {
  if (!privateKey) throw new Error("ImageKit upload credentials are missing.");

  return {
    async upload({ bytes, mimeType, fileName, folder, visibility }) {
      const body = new FormData();
      body.set("file", new Blob([Uint8Array.from(bytes)], { type: mimeType }), fileName);
      body.set("fileName", fileName);
      body.set("folder", folder);
      body.set("isPrivateFile", String(visibility === "private"));
      body.set("useUniqueFileName", "false");
      body.set("overwriteFile", "false");
      body.set("checks", `"file.mime" == "${mimeType}"`);

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(privateKey + ":").toString("base64")}` },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`ImageKit upload failed (HTTP ${response.status}).`);
      }

      const file = await response.json() as { fileId?: unknown; url?: unknown } | null;
      if (typeof file?.fileId !== "string" || !file.fileId ||
          typeof file.url !== "string" || URL.parse(file.url)?.protocol !== "https:") {
        throw new Error("ImageKit returned an invalid upload response.");
      }
      return { provider: "imagekit", id: file.fileId, url: file.url };
    },
  };
}
