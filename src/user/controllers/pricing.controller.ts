import type { PricingProduct } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";
import type { Request, Response } from "express";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function readCatalog(creatorId: unknown) {
  if (creatorId !== undefined && (typeof creatorId !== "string" || !uuid.test(creatorId))) {
    return { status: 400, message: "creatorId must be a UUID." } as const;
  }

  try {
    const offers = await loadPricingCatalog(creatorId);
    if (!offers) return { status: 404, message: "Active creator not found." } as const;
    return { status: 200, offers } as const;
  } catch (error) {
    console.error("Could not load pricing catalog", error instanceof Error ? error.name : "");
    return { status: 503, message: "Pricing is temporarily unavailable. Try again shortly." } as const;
  }
}

export async function getPricing(request: Request, response: Response): Promise<void> {
  const catalog = await readCatalog(request.query.creatorId);
  if (catalog.status === 200) {
    response.json({ offers: catalog.offers });
    return;
  }
  response.status(catalog.status).json({ error: catalog.message });
}

const productDetails = {
  CHAT: { label: "Chat pack", unit: "10 messages", scope: "User-side messages per conversation" },
  VOICE: { label: "Voice call", unit: "minute", scope: "Connected call time" },
  VIDEO: { label: "Video call", unit: "minute", scope: "Connected call time" },
  PHOTO_PACK: { label: "Photo pack", unit: "photo", scope: "Successful photo sends" },
} as const satisfies Record<PricingProduct, { label: string; unit: string; scope: string }>;

async function loadPricingCatalog(creatorId?: string) {
  if (creatorId) {
    const creator = await prisma.creatorProfile.findUnique({
      where: { userId: creatorId, isActive: true },
      select: { userId: true },
    });
    if (!creator) return null;
  }

  const offers = await prisma.pricingOffer.findMany({
    where: {
      isActive: true,
      OR: creatorId ? [{ creatorId: null }, { creatorId }] : [{ creatorId: null }],
    },
    select: { id: true, product: true, quantity: true, amountPaise: true, creatorId: true },
    orderBy: [{ product: "asc" }, { quantity: "asc" }],
  });

  const overrides = new Set(offers.filter(offer => offer.creatorId).map(offer => offer.product));
  return offers
    .filter(offer => offer.creatorId || !overrides.has(offer.product))
    .map(offer => ({ ...offer, ...productDetails[offer.product], currency: "INR" as const }));
}
