import { Router } from "express";
import { operationErrors } from "../../shared/enquiry-support.js";
import { createSubscription, getActivePlan, listAdminSubscriptions, publishPlan, updateSubscription } from "../../shared/pricing-catalog.js";
import { getCreatorMedia, removeCreatorVoice, updateCreatorMedia, uploadCreatorPhoto, uploadCreatorVoice } from "../controllers/creator-media.controller.js";
import {
  createUser, deleteEnquiry, getEnquiry, getUser, listCreators, listEnquiries, listUsers, saveCreatorLogin, updateEnquiry, updateUser,
} from "../controllers/operations.controller.js";

export const adminRoutes = Router();
adminRoutes.use((_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
adminRoutes.get("/enquiries", listEnquiries);
adminRoutes.get("/enquiries/:id", getEnquiry);
adminRoutes.patch("/enquiries/:id", updateEnquiry);
adminRoutes.delete("/enquiries/:id", deleteEnquiry);
adminRoutes.get("/users", listUsers);
adminRoutes.get("/creators", listCreators);
adminRoutes.post("/creators", saveCreatorLogin);
adminRoutes.patch("/creators/:id", saveCreatorLogin);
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
