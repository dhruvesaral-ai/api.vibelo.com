import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { OAuth2Client } from "google-auth-library";
import { config } from "../config.js";
import { Prisma, Gender } from "../generated/prisma/client.js";
import { hashSessionToken, isSessionToken } from "../middleware/require-session.js";
import { prisma } from "../models/prisma.js";
import { testAccounts } from "../models/test-accounts.js";

const google = new OAuth2Client();
const accessMs = 15 * 60_000;
const refreshMs = 30 * 24 * 60 * 60_000;
const creatorSummary = {
  select: {
    isActive: true,
    upiId: true,
    bankAccountHolder: true,
    bankAccountNumber: true,
    bankIfsc: true,
    bankName: true,
  },
} as const;
const userProfile = {
  id: true, displayName: true, dateOfBirth: true, gender: true, avatarUrl: true, vibe: true,
  onboardingCompletedAt: true, createdAt: true, creatorProfile: creatorSummary,
} satisfies Prisma.UserSelect;

type CreatorProfileRow = {
  isActive: boolean;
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

function serializeOwnerUser<T extends { creatorProfile: CreatorProfileRow | null }>(user: T) {
  return {
    ...user,
    creatorProfile: serializeOwnerCreatorProfile(user.creatorProfile),
  };
}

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
  response.json({
    webClientId: config.google.webClientId ?? null,
    iosClientId: config.google.iosClientId ?? null,
    testLoginEnabled: Boolean(config.testLoginKey),
  });
};

export const signInWithTestAccount: RequestHandler = async (request, response) => {
  if (!config.testLoginKey) {
    response.sendStatus(404);
    return;
  }

  const { account, key }: { account?: unknown; key?: unknown } = request.body ?? {};
  if (typeof key !== "string" || key.length > 512 ||
      !timingSafeEqual(createHash("sha256").update(key).digest(), createHash("sha256").update(config.testLoginKey).digest())) {
    response.status(401).json({ error: "Invalid test access key." });
    return;
  }
  if (account !== "a" && account !== "b") {
    response.status(400).json({ error: "Choose test account A or B." });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: testAccounts[account], identities: { none: {} } },
    select: userProfile,
  });
  if (!user?.onboardingCompletedAt || !user.creatorProfile?.isActive) {
    response.status(404).json({ error: "Test account unavailable. Seed the development database and try again." });
    return;
  }
  const now = new Date();
  const tokens = sessionTokens(now, new Date(+now + 8 * 60 * 60_000));
  await prisma.authSession.create({ data: { userId: user.id, ...tokens.storage } });
  response.json({ user: serializeOwnerUser(user), ...tokens.publicTokens });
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
  response.json({ user: serializeOwnerUser(account.user), ...tokens.publicTokens });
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
  response.json({ user: serializeOwnerUser(user) });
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
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { onboardingCompletedAt: true, creatorProfile: creatorSummary },
  });
  if (!user) {
    response.status(404).json({ error: "Account not found." });
    return;
  }
  if (isActive && !user.onboardingCompletedAt) {
    response.status(409).json({ error: "Complete onboarding before enabling creator mode." });
    return;
  }

  const existing = user.creatorProfile;
  const resolvedUpi = nextUpi === undefined ? (existing?.upiId ?? null) : nextUpi;
  const resolvedBank = parsedBank.kind === "omit"
    ? {
        bankAccountHolder: existing?.bankAccountHolder ?? null,
        bankAccountNumber: existing?.bankAccountNumber ?? null,
        bankIfsc: existing?.bankIfsc ?? null,
        bankName: existing?.bankName ?? null,
      }
    : parsedBank.kind === "clear"
      ? { bankAccountHolder: null, bankAccountNumber: null, bankIfsc: null, bankName: null }
      : {
          bankAccountHolder: parsedBank.accountHolderName,
          bankAccountNumber: parsedBank.accountNumber,
          bankIfsc: parsedBank.ifsc,
          bankName: parsedBank.bankName,
        };

  const hasUpi = Boolean(resolvedUpi);
  const hasBank = Boolean(resolvedBank.bankAccountHolder && resolvedBank.bankAccountNumber && resolvedBank.bankIfsc);
  if (isActive && !hasUpi && !hasBank) {
    response.status(400).json({
      error: "Add a UPI ID or bank account details to activate your creator account.",
    });
    return;
  }

  const payload = { isActive, upiId: resolvedUpi, ...resolvedBank };
  const creatorProfile = await prisma.creatorProfile.upsert({
    where: { userId },
    create: { userId, ...payload },
    update: payload,
    ...creatorSummary,
  });
  response.json({ creatorProfile: serializeOwnerCreatorProfile(creatorProfile) });
};

export const listPeople: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  const creatorsOnly = request.query.creators === "true";
  const sentByViewer = { some: { senderId: userId } };
  const people = await prisma.user.findMany({
    where: {
      id: { not: userId },
      onboardingCompletedAt: { not: null },
      ...(creatorsOnly && { creatorProfile: { isActive: true } }),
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
