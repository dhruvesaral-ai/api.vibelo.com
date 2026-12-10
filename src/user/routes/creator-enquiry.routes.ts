import { Router } from "express";
import { operationErrors } from "../../shared/enquiry-support.js";
import { submitCreatorEnquiry } from "../controllers/creator-enquiry.controller.js";

export const creatorEnquiryRoutes = Router();
creatorEnquiryRoutes.post("/", submitCreatorEnquiry);
creatorEnquiryRoutes.use(operationErrors);
