import { Router } from "express";
import { operationErrors } from "../../shared/enquiry-support.js";
import { signInAsAdmin } from "../../user/controllers/account.controller.js";
import { requireSession } from "../../user/require-session.js";
import { prisma } from "../../shared/prisma.js";
import { createSubscription, getActivePlan, listAdminSubscriptions, publishPlan, updateSubscription } from "../../shared/pricing-catalog.js";
import { getCreatorMedia, removeCreatorVoice, updateCreatorMedia, uploadCreatorPhoto, uploadCreatorVoice } from "../controllers/creator-media.controller.js";
import {
  createUser, deleteEnquiry, getEnquiry, getUser, listEnquiries, listUsers, updateEnquiry, updateUser,
} from "../controllers/operations.controller.js";

export const adminRoutes = Router();
adminRoutes.use((_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
adminRoutes.post("/login", signInAsAdmin);
adminRoutes.use(requireSession, async (_request, response, next) => {
  const admin = await prisma.user.findUnique({
    where: { id: response.locals.userId, role: "admin" }, select: { id: true },
  });
  if (!admin) return void response.status(403).json({ error: "Admin access is required." });
  next();
});
adminRoutes.get("/session", (_request, response) => { response.sendStatus(204); });

adminRoutes.get("/enquiries", listEnquiries);
adminRoutes.get("/enquiries/:id", getEnquiry);
adminRoutes.patch("/enquiries/:id", updateEnquiry);
adminRoutes.delete("/enquiries/:id", deleteEnquiry);
adminRoutes.get("/users", listUsers);
adminRoutes.get("/users/:id", getUser);
adminRoutes.post("/users", createUser);
adminRoutes.patch("/users/:id", updateUser);
adminRoutes.get("/users/:id/creator/media", getCreatorMedia);
adminRoutes.patch("/users/:id/creator/media", updateCreatorMedia);
adminRoutes.post("/users/:id/creator/media/photos", uploadCreatorPhoto);
adminRoutes.post("/users/:id/creator/media/voice", uploadCreatorVoice);
adminRoutes.delete("/users/:id/creator/media/voice", removeCreatorVoice);
adminRoutes.get("/subscriptions", listAdminSubscriptions);
adminRoutes.post("/subscriptions", createSubscription);
adminRoutes.patch("/subscriptions/:id", updateSubscription);
adminRoutes.get("/plans", getActivePlan);
adminRoutes.post("/plans", publishPlan);
adminRoutes.use(operationErrors);
