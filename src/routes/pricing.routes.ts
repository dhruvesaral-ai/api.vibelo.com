import { Router } from "express";
import { getPricing, renderPricing } from "../controllers/pricing.controller.js";

export const pricingRoutes = Router();

pricingRoutes.get("/pricing", renderPricing);
pricingRoutes.get("/api/pricing", getPricing);
