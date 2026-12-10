import type { RequestHandler } from "express";
import { PushPlatform } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";

function parseToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || /\s/.test(trimmed)) return null;
  return trimmed;
}

export const registerPushToken: RequestHandler = async (request, response) => {
  const token = parseToken(request.body?.token);
  const platform = request.body?.platform;
  if (!token || (platform !== PushPlatform.ANDROID && platform !== PushPlatform.IOS)) {
    response.status(400).json({ error: "Provide a valid push token and platform (ANDROID or IOS)." });
    return;
  }

  const userId: string = response.locals.userId;
  await prisma.pushToken.upsert({
    where: { token },
    create: { userId, token, platform },
    update: { userId, platform },
  });
  response.status(204).end();
};

export const unregisterPushToken: RequestHandler = async (request, response) => {
  const token = parseToken(request.body?.token);
  if (!token) {
    response.status(400).json({ error: "Provide a valid push token." });
    return;
  }

  const userId: string = response.locals.userId;
  await prisma.pushToken.deleteMany({
    where: { token, userId },
  });
  response.status(204).end();
};
