import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { InputError, id, record, string } from "./enquiry-support.js";
import { prisma } from "./prisma.js";

function positiveInteger(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) {
    throw new InputError(`${label} must be a positive whole number within the supported range.`);
  }
  return value;
}

export const requirePricingAdmin: RequestHandler = (request, response, next) => {
  const key = process.env.PRICING_ADMIN_KEY?.trim();
  if (!key) {
    response.status(503).json({ error: "Pricing admin access is unavailable." });
    return;
  }
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(request.get("Authorization") ?? ""), digest(`Bearer ${key}`))) {
    response.status(401).json({ error: "Enter a valid pricing admin key." });
    return;
  }
  next();
};

const subscriptionFields = {
  id: true, name: true, coinAmount: true, pricePaise: true, isActive: true,
} as const;

function subscriptionData(value: unknown) {
  const body = record(value);
  if (typeof body.isActive !== "boolean") throw new InputError("Specify bundle availability.");
  return {
    name: string(body.name, "a bundle name", 80),
    coinAmount: positiveInteger(body.coinAmount, "Coins"),
    pricePaise: positiveInteger(body.pricePaise, "Price in paise"),
    isActive: body.isActive,
  };
}

async function listSubscriptions(activeOnly: boolean) {
  return prisma.subscription.findMany({
    where: activeOnly ? { isActive: true } : {},
    select: subscriptionFields,
    orderBy: [{ coinAmount: "asc" }, { id: "asc" }],
  });
}

export const listAppSubscriptions: RequestHandler = async (_request, response) => {
  response.json({ subscriptions: await listSubscriptions(true) });
};

export const listAdminSubscriptions: RequestHandler = async (_request, response) => {
  response.json({ subscriptions: await listSubscriptions(false) });
};

export const createSubscription: RequestHandler = async (request, response) => {
  const subscription = await prisma.subscription.create({
    data: subscriptionData(request.body), select: subscriptionFields,
  });
  response.status(201).json({ subscription });
};

export const updateSubscription: RequestHandler = async (request, response) => {
  const subscription = await prisma.subscription.update({
    where: { id: id(request.params.id) }, data: subscriptionData(request.body), select: subscriptionFields,
  });
  response.json({ subscription });
};

const planFields = {
  id: true, voiceCoinsPerMinute: true, videoCoinsPerMinute: true,
  chatCoinsPerMessage: true, photoCoinsPerPhoto: true,
} as const;

export const getActivePlan: RequestHandler = async (_request, response) => {
  const plan = await prisma.plan.findFirst({ where: { isActive: true }, select: planFields });
  response.json({ plan });
};

export const publishPlan: RequestHandler = async (request, response) => {
  const body = record(request.body);
  const data = {
    voiceCoinsPerMinute: positiveInteger(body.voiceCoinsPerMinute, "Voice coins per minute"),
    videoCoinsPerMinute: positiveInteger(body.videoCoinsPerMinute, "Video coins per minute"),
    chatCoinsPerMessage: positiveInteger(body.chatCoinsPerMessage, "Chat coins per message"),
    photoCoinsPerPhoto: positiveInteger(body.photoCoinsPerPhoto, "Coins per photo"),
  };
  const plan = await prisma.$transaction(async transaction => {
    await transaction.$executeRaw`LOCK TABLE "Plan" IN SHARE ROW EXCLUSIVE MODE`;
    await transaction.plan.updateMany({ where: { isActive: true }, data: { isActive: false } });
    return transaction.plan.create({ data, select: planFields });
  });
  response.status(201).json({ plan });
};
