import { Router } from "express";
import { operationErrors } from "../../shared/enquiry-support.js";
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
adminRoutes.use(operationErrors);
