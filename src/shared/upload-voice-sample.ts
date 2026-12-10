import { randomUUID } from "node:crypto";
import { configuredProvider, InvalidImageError } from "./image-upload/index.js";

export async function uploadVoiceSample(bytes: Buffer) {
  const mp3 = bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2 &&
      (bytes[2] & 0xf0) !== 0xf0);
  const m4a = bytes.length >= 16 &&
    bytes.toString("ascii", 4, 12) === "ftypM4A ";
  if (!mp3 && !m4a) throw new InvalidImageError("Choose an MP3 or M4A voice sample.");
  return configuredProvider().upload({
    bytes,
    mimeType: mp3 ? "audio/mpeg" : "audio/mp4",
    fileName: `${randomUUID()}.${mp3 ? "mp3" : "m4a"}`,
    folder: "/creator-voice-samples",
    visibility: "public",
  });
}
