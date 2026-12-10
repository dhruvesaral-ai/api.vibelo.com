import { Router } from "express";
import { getPricing } from "../controllers/pricing.controller.js";

export const pricingRoutes = Router();

pricingRoutes.get("/pricing", getPricing);
pricingRoutes.get("/api/pricing", getPricing);
