import { randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { OAuth2Client } from "google-auth-library";
import { config } from "../config.js";
import { Prisma, Gender } from "../generated/prisma/client.js";
import { hashSessionToken, isSessionToken } from "../middleware/require-session.js";
import { prisma } from "../models/prisma.js";

const google = new OAuth2Client();
const accessMs = 15 * 60_000;
const refreshMs = 30 * 24 * 60 * 60_000;
const creatorSummary = { select: { isActive: true, tagline: true } } as const;
const userProfile = {
  id: true, displayName: true, dateOfBirth: true, gender: true, avatarUrl: true, vibe: true,
  onboardingCompletedAt: true, createdAt: true, creatorProfile: creatorSummary,
} satisfies Prisma.UserSelect;

function sessionTokens(now: Date, expiresAt = new Date(+now + refreshMs)) {
  const accessToken = randomBytes(32).toString("base64url");
  const refreshToken = randomBytes(32).toString("base64url");
  const accessExpiresAt = new Date(Math.min(+now + accessMs, +expiresAt));
  return {
    publicTokens: { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt: expiresAt },
    storage: {
      expiresAt, accessExpiresAt,
      accessTokenHash: hashSessionToken(accessToken),
      refreshTokenHash: hashSessionToken(refreshToken),
    },
  };
}

export const getGoogleConfig: RequestHandler = (_request, response) => {
  response.json({ webClientId: config.google.webClientId ?? null, iosClientId: config.google.iosClientId ?? null });
};

export const signInWithGoogle: RequestHandler = async (request, response) => {
  const idToken: unknown = request.body?.idToken;
  if (typeof idToken !== "string" || !idToken || idToken.length > 8192) {
    response.status(400).json({ error: "Provide a Google ID token." });
    return;
  }
  if (!config.google.webClientId) {
    response.status(503).json({ error: "Google sign-in is not configured." });
    return;
  }

  let subject: string | undefined;
  try {
    const ticket = await google.verifyIdToken({ idToken, audience: config.google.webClientId });
    subject = ticket.getPayload()?.sub;
  } catch {
    response.status(401).json({ error: "Invalid Google ID token." });
    return;
  }
  if (!subject) {
    response.status(401).json({ error: "Invalid Google ID token." });
    return;
  }

  const identity = { provider: "GOOGLE", providerSubject: subject } as const;
  const where = { provider_providerSubject: identity };
  const select = { user: { select: userProfile } };
  let account = await prisma.authIdentity.findUnique({ where, select });
  if (!account) {
    try {
      account = await prisma.authIdentity.create({
        data: { ...identity, user: { create: {} } }, select,
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      account = await prisma.authIdentity.findUniqueOrThrow({ where, select });
    }
  }
  const tokens = sessionTokens(new Date());
  await prisma.authSession.create({ data: { userId: account.user.id, ...tokens.storage } });
  response.json({ user: account.user, ...tokens.publicTokens });
};

export const refreshSession: RequestHandler = async (request, response) => {
  const refreshToken: unknown = request.body?.refreshToken;
  if (!isSessionToken(refreshToken)) {
    response.status(401).json({ error: "A valid refresh token is required." });
    return;
  }
  const now = new Date();
  const where = { refreshTokenHash: hashSessionToken(refreshToken), revokedAt: null, expiresAt: { gt: now } };
  const session = await prisma.authSession.findUnique({ where, select: { id: true, expiresAt: true } });
  if (session) {
    const tokens = sessionTokens(now, session.expiresAt);
    const { count } = await prisma.authSession.updateMany({ where: { id: session.id, ...where }, data: tokens.storage });
    if (count) {
      response.json(tokens.publicTokens);
      return;
    }
  }
  response.status(401).json({ error: "A valid refresh token is required." });
};

export const logout: RequestHandler = async (request, response) => {
  if (isSessionToken(request.body?.refreshToken)) {
    await prisma.authSession.updateMany({
      where: { refreshTokenHash: hashSessionToken(request.body.refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  response.status(204).end();
};

export const getMe: RequestHandler = async (_request, response) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: response.locals.userId }, select: userProfile });
  response.json({ user });
};

function validBirthDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value &&
    value >= "1900-01-01" && +date < Date.now();
}

export const updateMe: RequestHandler = async (request, response) => {
  const { displayName, dateOfBirth, gender, avatarUrl, vibe, completeOnboarding } = request.body ?? {};
  const name = typeof displayName === "string" ? displayName.trim() : "";
  if ((displayName !== undefined && (!name || name.length > 80)) ||
      (dateOfBirth !== undefined && !validBirthDate(dateOfBirth)) ||
      (gender !== undefined && !Object.values(Gender).includes(gender)) ||
      (avatarUrl !== undefined && avatarUrl !== null &&
        (typeof avatarUrl !== "string" || avatarUrl.length > 2048 || URL.parse(avatarUrl)?.protocol !== "https:")) ||
      (vibe !== undefined && vibe !== null && (typeof vibe !== "string" || vibe.length > 120)) ||
      (completeOnboarding !== undefined && typeof completeOnboarding !== "boolean") ||
      (completeOnboarding && (!name || !dateOfBirth || !gender))) {
    response.status(400).json({ error: "Invalid profile fields. Onboarding requires display name, date of birth, and gender." });
    return;
  }

  const userId: string = response.locals.userId;
  const user = await prisma.$transaction(async db => {
    if (completeOnboarding) {
      await db.user.updateMany({ where: { id: userId, onboardingCompletedAt: null }, data: { onboardingCompletedAt: new Date() } });
    }
    return db.user.update({
      where: { id: userId }, select: userProfile,
      data: {
        displayName: displayName === undefined ? undefined : name,
        gender, dateOfBirth: dateOfBirth === undefined ? undefined : new Date(dateOfBirth), avatarUrl, vibe,
      },
    });
  });
  response.json({ user });
};

export const updateCreator: RequestHandler = async (request, response) => {
  const { isActive, tagline } = request.body ?? {};
  if (typeof isActive !== "boolean" ||
      (tagline !== undefined && tagline !== null && (typeof tagline !== "string" || tagline.length > 160))) {
    response.status(400).json({ error: "Provide isActive and an optional tagline of up to 160 characters." });
    return;
  }
  const userId: string = response.locals.userId;
  if (isActive && !await prisma.user.findUnique({ where: { id: userId, onboardingCompletedAt: { not: null } }, select: { id: true } })) {
    response.status(409).json({ error: "Complete onboarding before enabling creator mode." });
    return;
  }
  const creatorProfile = await prisma.creatorProfile.upsert({
    where: { userId }, create: { userId, isActive, tagline }, update: { isActive, tagline },
    ...creatorSummary,
  });
  response.json({ creatorProfile });
};

export const listPeople: RequestHandler = async (request, response) => {
  const creatorsOnly = request.query.creators === "true";
  const people = await prisma.user.findMany({
    where: {
      id: { not: response.locals.userId },
      onboardingCompletedAt: { not: null },
      ...(creatorsOnly && { creatorProfile: { isActive: true } }),
    },
    select: { id: true, displayName: true, avatarUrl: true, vibe: true, creatorProfile: creatorSummary },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
  });
  response.json({ people });
};
