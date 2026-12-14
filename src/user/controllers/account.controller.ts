import { randomBytes } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { config } from "../../config.js";
import { Prisma, Gender, OnboardingStep } from "../../generated/prisma/client.js";
import { hashSessionToken, isSessionToken } from "../require-session.js";
import { prisma } from "../../shared/prisma.js";
import { adultBirthDate } from "../../shared/onboarding.js";

const google = new OAuth2Client();
const accessMs = 15 * 60_000;
const refreshMs = 30 * 24 * 60 * 60_000;
const creatorSummary = {
  select: {
    isActive: true,
    isOnline: true,
    mediaReady: true,
    upiId: true,
    bankAccountHolder: true,
    bankAccountNumber: true,
    bankIfsc: true,
    bankName: true,
  },
} as const;
export const userProfile = {
  role: true,
  id: true, displayName: true, dateOfBirth: true, gender: true, avatarUrl: true, vibe: true,
  email: true, city: true, shortBio: true, languages: true, location: true,
  onboardingStep: true, onboardingCompletedAt: true, createdAt: true, creatorProfile: creatorSummary,
} satisfies Prisma.UserSelect;

type CreatorProfileRow = {
  isActive: boolean;
  isOnline: boolean;
  mediaReady: boolean;
  upiId: string | null;
  bankAccountHolder: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankName: string | null;
};

function maskAccountNumber(accountNumber: string): string {
  const tail = accountNumber.slice(-4);
  return `${"•".repeat(Math.max(4, accountNumber.length - 4))}${tail}`;
}

function serializeOwnerCreatorProfile(profile: CreatorProfileRow | null) {
  if (!profile) return null;
  return {
    isActive: profile.isActive,
    isOnline: profile.isOnline,
    mediaReady: profile.mediaReady,
    upiId: profile.upiId,
    bankDetails: profile.bankAccountNumber && profile.bankAccountHolder && profile.bankIfsc
      ? {
          accountHolderName: profile.bankAccountHolder,
          accountNumberMasked: maskAccountNumber(profile.bankAccountNumber),
          ifsc: profile.bankIfsc,
          bankName: profile.bankName,
        }
      : null,
  };
}

export function serializeOwnerUser<T extends { creatorProfile: CreatorProfileRow | null }>(user: T) {
  return {
    ...user,
    creatorProfile: serializeOwnerCreatorProfile(user.creatorProfile),
  };
}

export function sessionTokens(now: Date, expiresAt = new Date(+now + refreshMs)) {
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

async function googleSignIn(request: Request, response: Response, adminOnly: boolean) {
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
  let verifiedEmail: string | undefined;
  try {
    const ticket = await google.verifyIdToken({ idToken, audience: config.google.webClientId });
    const payload = ticket.getPayload();
    subject = payload?.sub;
    if (payload?.email_verified && payload.email) verifiedEmail = payload.email;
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
  if (adminOnly && account?.user.role !== "admin") {
    response.status(403).json({ error: "This Google account has not been assigned the Admin role." });
    return;
  }
  if (!account) {
    try {
      account = await prisma.authIdentity.create({
        data: { ...identity, user: { create: { email: verifiedEmail } } }, select,
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      account = await prisma.authIdentity.findUniqueOrThrow({ where, select });
    }
  }
  const user = verifiedEmail && verifiedEmail !== account.user.email
    ? await prisma.user.update({ where: { id: account.user.id }, data: { email: verifiedEmail }, select: userProfile })
    : account.user;
  const tokens = sessionTokens(new Date());
  await prisma.authSession.create({ data: { userId: user.id, ...tokens.storage } });
  response.json({ user: serializeOwnerUser(user), ...tokens.publicTokens });
}

export const signInWithGoogle: RequestHandler = (request, response) => googleSignIn(request, response, false);
export const signInAsAdmin: RequestHandler = (request, response) => googleSignIn(request, response, true);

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
  response.json({ user: serializeOwnerUser(user) });
};

function validBirthDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value &&
    value >= "1900-01-01" && +date < Date.now();
}

function profileLocation(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  if (typeof value !== "object") return false;
  const { latitude, longitude } = value as Record<string, unknown>;
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return false;
  return { latitude, longitude, updatedAt: new Date().toISOString() };
}

class IncompleteOnboardingError extends Error {}

export const updateMe: RequestHandler = async (request, response) => {
  const { displayName, dateOfBirth, gender, avatarUrl, vibe, completeOnboarding,
    city, shortBio, languages, location, onboardingStep } = request.body ?? {};
  const name = typeof displayName === "string" ? displayName.trim() : "";
  const nextLocation = profileLocation(location);
  if ((displayName !== undefined && (!name || name.length > 80)) ||
      (dateOfBirth !== undefined && !validBirthDate(dateOfBirth)) ||
      (gender !== undefined && !Object.values(Gender).includes(gender)) ||
      (avatarUrl !== undefined && avatarUrl !== null &&
        (typeof avatarUrl !== "string" || avatarUrl.length > 2048 || URL.parse(avatarUrl)?.protocol !== "https:")) ||
      (vibe !== undefined && vibe !== null && (typeof vibe !== "string" || vibe.length > 120)) ||
      (city !== undefined && city !== null && (typeof city !== "string" || city.trim().length > 120)) ||
      (shortBio !== undefined && shortBio !== null && (typeof shortBio !== "string" || shortBio.trim().length > 300)) ||
      (languages !== undefined && (!Array.isArray(languages) || languages.length > 12 ||
        languages.some(language => typeof language !== "string" || !language.trim() || language.trim().length > 40))) ||
      nextLocation === false ||
      (completeOnboarding !== undefined && typeof completeOnboarding !== "boolean") ||
      (onboardingStep !== undefined && !Object.values(OnboardingStep).includes(onboardingStep))) {
    response.status(400).json({ error: "Invalid profile fields." });
    return;
  }
  if (dateOfBirth !== undefined && !adultBirthDate(dateOfBirth)) {
    response.status(400).json({ error: "You must be at least 18 to use Vibelo." });
    return;
  }

  const userId: string = response.locals.userId;
  const user = await prisma.$transaction(async db => {
    const updated = await db.user.update({
      where: { id: userId }, select: userProfile,
      data: {
        displayName: displayName === undefined ? undefined : name,
        gender, dateOfBirth: dateOfBirth === undefined ? undefined : new Date(dateOfBirth), avatarUrl, vibe,
        city: typeof city === "string" ? city.trim() || null : city,
        shortBio: typeof shortBio === "string" ? shortBio.trim() || null : shortBio,
        languages: languages === undefined ? undefined : [...new Set<string>(languages.map((language: string) => language.trim()))],
        location: nextLocation,
        onboardingStep,
        updatedAt: completeOnboarding ? new Date() : undefined,
      },
    });
    if (!completeOnboarding || updated.onboardingCompletedAt) return updated;
    if (updated.creatorProfile?.isActive && !updated.creatorProfile.mediaReady) {
      throw new IncompleteOnboardingError();
    }
    if (!updated.displayName?.trim() || !updated.gender || !updated.dateOfBirth ||
        !adultBirthDate(updated.dateOfBirth.toISOString().slice(0, 10)) ||
        (!(name && gender && dateOfBirth) &&
          (updated.onboardingStep !== OnboardingStep.Complete || !updated.languages.length))) {
      throw new IncompleteOnboardingError();
    }
    return db.user.update({
      where: { id: userId }, select: userProfile,
      data: { onboardingStep: OnboardingStep.Complete, onboardingCompletedAt: new Date() },
    });
  }).catch(error => {
    if (error instanceof IncompleteOnboardingError) return null;
    throw error;
  });
  if (!user) {
    response.status(400).json({ error: "Finish the required onboarding steps before continuing." });
    return;
  }
  response.json({ user: serializeOwnerUser(user) });
};

const upiPattern = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;
const accountNumberPattern = /^\d{9,18}$/;
const ifscPattern = /^[A-Z]{4}0[A-Z0-9]{6}$/;

type ParsedBankInput =
  | { kind: "omit" }
  | { kind: "clear" }
  | { kind: "set"; accountHolderName: string; accountNumber: string; ifsc: string; bankName: string | null }
  | { kind: "error"; message: string };

function parseBankInput(raw: unknown): ParsedBankInput {
  if (raw === undefined) return { kind: "omit" };
  if (raw === null) return { kind: "clear" };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "error", message: "Bank details must be an object." };
  }

  const record = raw as Record<string, unknown>;
  const accountHolderName = typeof record.accountHolderName === "string" ? record.accountHolderName.trim() : "";
  const accountNumber = typeof record.accountNumber === "string" ? record.accountNumber.replace(/\s+/g, "") : "";
  const ifsc = typeof record.ifsc === "string" ? record.ifsc.trim().toUpperCase() : "";
  const bankName = typeof record.bankName === "string" ? record.bankName.trim() : "";

  if (!accountHolderName && !accountNumber && !ifsc && !bankName) {
    return { kind: "clear" };
  }
  if (accountHolderName.length < 2 || accountHolderName.length > 100) {
    return { kind: "error", message: "Provide the bank account holder name (2 to 100 characters)." };
  }
  if (!accountNumberPattern.test(accountNumber)) {
    return { kind: "error", message: "Provide a valid bank account number (9 to 18 digits)." };
  }
  if (!ifscPattern.test(ifsc)) {
    return { kind: "error", message: "Provide a valid 11-character IFSC code (e.g. HDFC0001234)." };
  }
  if (bankName.length > 100) {
    return { kind: "error", message: "Bank name must be at most 100 characters." };
  }
  return { kind: "set", accountHolderName, accountNumber, ifsc, bankName: bankName || null };
}

export const updateCreator: RequestHandler = async (request, response) => {
  const { isActive, upiId, bankDetails } = request.body ?? {};
  if (typeof isActive !== "boolean") {
    response.status(400).json({ error: "Provide isActive as a boolean." });
    return;
  }

  let nextUpi: string | null | undefined;
  if (upiId === undefined) {
    nextUpi = undefined;
  } else if (upiId === null) {
    nextUpi = null;
  } else if (typeof upiId === "string") {
    const normalized = upiId.trim().toLowerCase();
    if (!normalized) {
      nextUpi = null;
    } else if (normalized.length > 100 || !upiPattern.test(normalized)) {
      response.status(400).json({ error: "Provide a valid UPI ID (e.g. name@bank)." });
      return;
    } else {
      nextUpi = normalized;
    }
  } else {
    response.status(400).json({ error: "UPI ID must be a string." });
    return;
  }

  const parsedBank = parseBankInput(bankDetails);
  if (parsedBank.kind === "error") {
    response.status(400).json({ error: parsedBank.message });
    return;
  }

  const userId: string = response.locals.userId;
  const existing = await prisma.creatorProfile.findUnique({ where: { userId }, ...creatorSummary });
  if (!existing || isActive !== existing.isActive) {
    response.status(403).json({ error: "Creator access is managed by Vibelo staff." });
    return;
  }

  const bank = parsedBank.kind === "omit" ? undefined : parsedBank.kind === "clear"
    ? { bankAccountHolder: null, bankAccountNumber: null, bankIfsc: null, bankName: null }
    : {
        bankAccountHolder: parsedBank.accountHolderName,
        bankAccountNumber: parsedBank.accountNumber,
        bankIfsc: parsedBank.ifsc,
        bankName: parsedBank.bankName,
      };
  const creatorProfile = await prisma.creatorProfile.update({
    where: { userId },
    data: { upiId: nextUpi, ...bank },
    ...creatorSummary,
  });
  response.json({ creatorProfile: serializeOwnerCreatorProfile(creatorProfile) });
};

export const listPeople: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  if (await prisma.creatorProfile.findUnique({ where: { userId, isActive: true }, select: { userId: true } })) {
    return void response.status(403).json({ error: "Creator accounts can access customers through their chats." });
  }
  const creatorsOnly = request.query.creators === "true";
  const sentByViewer = { some: { senderId: userId } };
  const people = await prisma.user.findMany({
    where: {
      id: { not: userId },
      onboardingCompletedAt: { not: null },
      ...(creatorsOnly
        ? { creatorProfile: { isActive: true, mediaReady: true } }
        : { NOT: { creatorProfile: { isActive: true } } }),
    },
    select: {
      id: true, displayName: true, avatarUrl: true, vibe: true,
      firstConversations: {
        where: { secondUserId: userId, messages: sentByViewer },
        select: { id: true }, take: 1,
      },
      secondConversations: {
        where: { firstUserId: userId, messages: sentByViewer },
        select: { id: true }, take: 1,
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
  });
  response.json({
    people: people.map(({ firstConversations, secondConversations, ...person }) => ({
      ...person,
      hasMessaged: firstConversations.length > 0 || secondConversations.length > 0,
    })),
  });
};
