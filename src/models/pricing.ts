import type { PricingProduct } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

const productDetails = {
  CHAT: { label: "Chat pack", unit: "10 messages", scope: "User-side messages per conversation" },
  VOICE: { label: "Voice call", unit: "minute", scope: "Connected call time" },
  VIDEO: { label: "Video call", unit: "minute", scope: "Connected call time" },
  PHOTO_PACK: { label: "Photo pack", unit: "photo", scope: "Successful photo sends" },
} as const satisfies Record<PricingProduct, { label: string; unit: string; scope: string }>;

export async function loadPricingCatalog(creatorId?: string) {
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
