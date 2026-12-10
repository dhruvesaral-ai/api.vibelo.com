import type { RequestHandler } from "express";
import { InputError, record } from "../../shared/enquiry-support.js";
import { InvalidImageError, uploadImage } from "../../shared/image-upload/index.js";
import { prisma } from "../../shared/prisma.js";
import { uploadVoiceSample } from "../../shared/upload-voice-sample.js";
import { readMediaFile } from "./profile-avatar.controller.js";

const maxPhotos = 5;
const maxBytes = 4 * 1024 * 1024;
const mediaSelect = { photoUrls: true, voiceSampleUrl: true } as const;

async function mediaFor(userId: string) {
  const media = await prisma.creatorProfile.findUnique({
    where: { userId, isActive: true }, select: mediaSelect,
  });
  if (!media) throw new InputError("Creator access is required.", 403);
  return media;
}

function orderedPhotos(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > maxPhotos ||
      value.some(url => typeof url !== "string" || url.length > 2048) ||
      new Set(value).size !== value.length) {
    throw new InputError("Provide up to five distinct creator photos.");
  }
  return value;
}

export const getCreatorMedia: RequestHandler = async (_request, response) => {
  response.json({ media: await mediaFor(response.locals.userId) });
};

export const updateCreatorMedia: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  const body = record(request.body);
  const current = await mediaFor(userId);
  const photoUrls = orderedPhotos(body.photoUrls);
  const previousPhotoUrls = orderedPhotos(body.previousPhotoUrls);
  if (previousPhotoUrls.length !== current.photoUrls.length ||
      previousPhotoUrls.some((url, index) => url !== current.photoUrls[index])) {
    throw new InputError("Your gallery changed. Refresh and try again.", 409);
  }
  if (photoUrls.some(url => !current.photoUrls.includes(url))) {
    throw new InputError("Only your uploaded photos can be reordered.");
  }
  const result = await prisma.creatorProfile.updateMany({
    where: { userId, isActive: true, photoUrls: { equals: previousPhotoUrls } },
    data: { photoUrls },
  });
  if (!result.count) throw new InputError("Your gallery changed. Refresh and try again.", 409);
  response.json({ media: await mediaFor(userId) });
};

function uploadCreatorMedia(voice: boolean): RequestHandler {
  return async (request, response) => {
    const userId: string = response.locals.userId;
    const current = await mediaFor(userId);
    if (!voice && current.photoUrls.length >= maxPhotos) {
      throw new InputError("A creator profile can have up to five photos.", 409);
    }
    try {
      const bytes = await readMediaFile(request, maxBytes);
      const asset = voice
        ? await uploadVoiceSample(bytes)
        : await uploadImage({ bytes, folder: "/creator-photos", visibility: "public" });
      const result = await prisma.creatorProfile.updateMany({
        where: {
          userId, isActive: true,
          ...(voice ? { voiceSampleUrl: current.voiceSampleUrl } : { photoUrls: { equals: current.photoUrls } }),
        },
        data: voice ? { voiceSampleUrl: asset.url } : { photoUrls: { push: asset.url } },
      });
      if (!result.count) throw new InputError("Your profile changed. Refresh and try again.", 409);
      response.status(201).json({ media: await mediaFor(userId) });
    } catch (error) {
      if (error instanceof InvalidImageError) throw new InputError(error.message);
      throw error;
    }
  };
}

export const uploadCreatorPhoto = uploadCreatorMedia(false);
export const uploadCreatorVoice = uploadCreatorMedia(true);

export const removeCreatorVoice: RequestHandler = async (_request, response) => {
  const userId: string = response.locals.userId;
  const result = await prisma.creatorProfile.updateMany({
    where: { userId, isActive: true }, data: { voiceSampleUrl: null },
  });
  if (!result.count) throw new InputError("Creator access is required.", 403);
  response.json({ media: await mediaFor(userId) });
};
