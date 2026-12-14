import { randomUUID } from "node:crypto";
import { configuredProvider, InvalidImageError } from "./image-upload/index.js";

function* mp4Boxes(bytes: Buffer) {
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (length < 8 || offset + length > bytes.length) return;
    yield {
      name: bytes.toString("ascii", offset + 4, offset + 8),
      contents: bytes.subarray(offset + 8, offset + length),
    };
    offset += length;
  }
}

function isM4a(bytes: Buffer) {
  if (bytes.length < 16 || bytes.toString("ascii", 4, 8) !== "ftyp") return false;
  const movie = Array.from(mp4Boxes(bytes)).find(box => box.name === "moov");
  if (!movie) return false;
  const tracks = Array.from(mp4Boxes(movie.contents)).filter(box => box.name === "trak");
  return tracks.length > 0 && tracks.every(track => {
    const media = Array.from(mp4Boxes(track.contents)).find(box => box.name === "mdia");
    const handler = media && Array.from(mp4Boxes(media.contents)).find(box => box.name === "hdlr");
    return handler?.contents.toString("ascii", 8, 12) === "soun";
  });
}

export async function uploadVoiceSample(bytes: Buffer) {
  const mp3 = bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2 &&
      (bytes[2] & 0xf0) !== 0xf0);
  const m4a = !mp3 && isM4a(bytes);
  if (!mp3 && !m4a) throw new InvalidImageError("Choose an MP3 or M4A voice sample.");
  return configuredProvider().upload({
    bytes,
    mimeType: mp3 ? "audio/mpeg" : "audio/mp4",
    fileName: `${randomUUID()}.${mp3 ? "mp3" : "m4a"}`,
    folder: "/creator-voice-samples",
    visibility: "public",
  });
}
