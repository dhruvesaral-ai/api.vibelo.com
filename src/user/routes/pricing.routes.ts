import { Router } from "express";
import { getPricing } from "../controllers/pricing.controller.js";
import { getActivePlan, listAppSubscriptions } from "../../shared/pricing-catalog.js";
import { operationErrors } from "../../shared/enquiry-support.js";

export const pricingRoutes = Router();

pricingRoutes.get("/pricing", getPricing);
pricingRoutes.get("/api/pricing", getPricing);
pricingRoutes.get("/api/subscriptions", listAppSubscriptions, operationErrors);
pricingRoutes.get("/api/plans", getActivePlan, operationErrors);
