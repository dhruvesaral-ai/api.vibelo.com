import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { creatorPhone } from "../../shared/creator-phone.js";
import { prisma } from "../../shared/prisma.js";
import { serializeOwnerUser, sessionTokens, userProfile } from "./account.controller.js";

const minute = 60_000;
const ttl = 5 * minute;
const attempts = 5;
const throttle = new Map<string, { count: number; until: number }>();

function rateLimited(request: Request) {
  const now = Date.now();
  const address = request.socket.remoteAddress ?? "";
  const source = (/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(address)
    ? request.get("x-real-ip") : undefined) ?? address;
  if (throttle.size >= 1000) {
    for (const [key, entry] of throttle) if (entry.until <= now) throttle.delete(key);
    if (throttle.size >= 1000 && !throttle.has(source)) return true;
  }
  const previous = throttle.get(source);
  if (!previous || previous.until <= now) {
    throttle.set(source, { count: 1, until: now + minute });
    return false;
  }
  return ++previous.count > 15;
}

function credentials() {
  return { key: process.env.MSG91_AUTH_KEY?.trim(), template: process.env.MSG91_TEMPLATE_ID?.trim() };
}

function digest(key: string, phone: string, challengeId: string, code: string) {
  return createHmac("sha256", key).update(`vibelo-creator:${phone}:${challengeId}:${code}`).digest();
}

export const requestCreatorOtp: RequestHandler = async (request, response) => {
  const phone = creatorPhone(request.body?.phone);
  if (!phone) return void response.status(400).json({ error: "Enter a valid 10-digit Indian mobile number." });
  if (rateLimited(request)) return void response.status(429).json({ error: "Too many requests. Try again shortly." });
  const { key, template } = credentials();
  if (!key || !template) return void response.status(503).json({ error: "Creator sign-in is temporarily unavailable." });
  const challengeId = randomUUID();
  const code = String(randomInt(10000)).padStart(4, "0");
  const pending = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 19))) AS lock`;
    const creator = await tx.creatorProfile.findUnique({ where: { loginPhone: phone, isActive: true, user: { role: "user" } } });
    if (!creator) return false;
    const existing = await tx.creatorOtp.findUnique({ where: { phone } });
    const now = new Date();
    const sameWindow = existing && +now - +existing.windowStart < 60 * minute;
    if (existing && (+now - +existing.sentAt < minute || (sameWindow && existing.sendCount >= 5))) return false;
    const data = {
      creatorUserId: creator.userId, challengeId, codeHash: digest(key, phone, challengeId, code).toString("hex"), attempts: 0,
      sendCount: sameWindow ? existing.sendCount + 1 : 1,
      windowStart: sameWindow ? existing.windowStart : now,
      sentAt: now, expiresAt: new Date(+now + ttl), verifiedAt: null, delivered: false,
    };
    await tx.creatorOtp.upsert({ where: { phone }, create: { phone, ...data }, update: data });
    return true;
  });
  if (pending) {
    try {
      const url = new URL("https://control.msg91.com/api/v5/otp");
      url.search = new URLSearchParams({
        mobile: phone.slice(1), template_id: template, otp: code,
        otp_length: "4", otp_expiry: "5", realTimeResponse: "1",
      }).toString();
      const sent = await fetch(url, {
        method: "POST", headers: { authkey: key, "Content-Type": "application/json" },
        body: "{}", signal: AbortSignal.timeout(8000),
      });
      const result = await sent.json() as { type?: string };
      if (!sent.ok || result.type !== "success") throw new Error("Delivery rejected");
      await prisma.creatorOtp.updateMany({ where: { phone, challengeId }, data: { delivered: true } });
    } catch {
      await prisma.creatorOtp.updateMany({ where: { phone, challengeId }, data: { expiresAt: new Date() } });
      console.error("MSG91 creator OTP delivery failed");
    }
  }
  response.status(202).json({ challengeId, retryAfterSeconds: 60 });
};

export const verifyCreatorOtp: RequestHandler = async (request, response) => {
  const phone = creatorPhone(request.body?.phone);
  const { challengeId, code } = request.body ?? {};
  if (!phone || typeof challengeId !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(challengeId) ||
      typeof code !== "string" || !/^\d{4}$/.test(code)) {
    return void response.status(400).json({ error: "Enter the four-digit code." });
  }
  if (rateLimited(request)) return void response.status(429).json({ error: "Too many requests. Try again shortly." });
  const { key } = credentials();
  if (!key) return void response.status(503).json({ error: "Creator sign-in is temporarily unavailable." });
  const result = await prisma.$transaction(async tx => {
    const now = new Date();
    const [challenge] = await tx.creatorOtp.updateManyAndReturn({
      where: { phone, challengeId, delivered: true, expiresAt: { gt: now }, attempts: { lt: attempts }, verifiedAt: null },
      data: { attempts: { increment: 1 } },
    });
    if (!challenge || !timingSafeEqual(Buffer.from(challenge.codeHash, "hex"), digest(key, phone, challengeId, code))) return null;
    const [creator] = await tx.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM "CreatorProfile" WHERE "loginPhone" = ${phone} AND "isActive" FOR UPDATE
    `;
    if (!creator || creator.userId !== challenge.creatorUserId) return null;
    const user = await tx.user.findUnique({ where: { id: creator.userId, role: "user" }, select: userProfile });
    if (!user) return null;
    await tx.creatorOtp.update({ where: { phone }, data: { verifiedAt: now } });
    const tokens = sessionTokens(now);
    await tx.authSession.create({ data: { userId: user.id, ...tokens.storage } });
    return { user: serializeOwnerUser(user), ...tokens.publicTokens };
  });
  if (!result) return void response.status(401).json({ error: "That code is invalid or expired. Try again or request a new code." });
  response.json(result);
};
