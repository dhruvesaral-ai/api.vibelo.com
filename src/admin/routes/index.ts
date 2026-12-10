import { Router } from "express";
import { operationErrors } from "../../shared/enquiry-support.js";
import { createSubscription, getActivePlan, listAdminSubscriptions, publishPlan, updateSubscription } from "../../shared/pricing-catalog.js";
import {
  createUser, deleteEnquiry, getEnquiry, getUser, listEnquiries, listUsers, updateEnquiry, updateUser,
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
adminRoutes.get("/users/:id", getUser);
adminRoutes.post("/users", createUser);
adminRoutes.patch("/users/:id", updateUser);
adminRoutes.get("/subscriptions", listAdminSubscriptions);
adminRoutes.post("/subscriptions", createSubscription);
adminRoutes.patch("/subscriptions/:id", updateSubscription);
adminRoutes.get("/plans", getActivePlan);
adminRoutes.post("/plans", publishPlan);
adminRoutes.use(operationErrors);
