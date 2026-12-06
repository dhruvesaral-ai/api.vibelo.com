import type { Request, Response } from "express";
import { loadPricingCatalog } from "../models/pricing.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
});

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

export async function renderPricing(request: Request, response: Response): Promise<void> {
  const catalog = await readCatalog(request.query.creatorId);
  response.status(catalog.status).render("pricing", {
    offers: catalog.status === 200 ? catalog.offers : [],
    message: catalog.status === 200 ? null : catalog.message,
    creatorPricing: request.query.creatorId !== undefined,
    formatPaise: (paise: number) => inr.format(paise / 100),
  });
}
