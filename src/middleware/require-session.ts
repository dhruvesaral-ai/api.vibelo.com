import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { prisma } from "../models/prisma.js";

export function activeAccessSessionFilter(now = new Date()) {
  return { accessExpiresAt: { gt: now }, expiresAt: { gt: now }, revokedAt: null };
}

export function isSessionToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{43}$/.test(value);
}

export function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function findAccessSession(token: unknown) {
  if (!isSessionToken(token)) return null;
  return prisma.authSession.findUnique({
    where: {
      ...activeAccessSessionFilter(),
      accessTokenHash: hashSessionToken(token),
    },
    select: { userId: true, accessTokenHash: true, accessExpiresAt: true, expiresAt: true },
  });
}

export const requireSession: RequestHandler = async (request, response, next) => {
  response.set("Cache-Control", "no-store");
  const token = /^Bearer (\S+)$/i.exec(request.get("authorization") ?? "")?.[1];
  const session = await findAccessSession(token);
  if (!session) {
    response.status(401).json({ error: "A valid access token is required." });
    return;
  }

  response.locals.userId = session.userId;
  next();
};
