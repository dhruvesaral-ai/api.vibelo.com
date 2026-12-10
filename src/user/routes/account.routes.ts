import { Router, type ErrorRequestHandler } from "express";
import { getGoogleConfig, getMe, listPeople, logout, refreshSession, signInWithGoogle, updateCreator, updateMe } from "../controllers/account.controller.js";
import { registerPushToken, unregisterPushToken } from "../controllers/notification.controller.js";
import { requireSession } from "../require-session.js";
import { listDiscoveryCreators } from "../controllers/discovery.controller.js";
import { getCreatorMedia, removeCreatorVoice, updateCreatorMedia, uploadCreatorPhoto, uploadCreatorVoice } from "../controllers/creator-media.controller.js";
import { operationErrors } from "../../shared/enquiry-support.js";

import { uploadProfileAvatar } from "../controllers/profile-avatar.controller.js";
export const accountRoutes = Router();
accountRoutes.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
accountRoutes.get("/auth/config", getGoogleConfig);
accountRoutes.post("/auth/google", signInWithGoogle);
accountRoutes.post("/auth/refresh", refreshSession);
accountRoutes.post("/auth/logout", logout);
accountRoutes.get("/me", requireSession, getMe);
accountRoutes.patch("/me", requireSession, updateMe);
accountRoutes.post("/me/avatar", requireSession, uploadProfileAvatar);
accountRoutes.put("/me/creator", requireSession, updateCreator);
accountRoutes.get("/me/creator/media", requireSession, getCreatorMedia, operationErrors);
accountRoutes.put("/me/creator/media", requireSession, updateCreatorMedia, operationErrors);
accountRoutes.post("/me/creator/media/photos", requireSession, uploadCreatorPhoto, operationErrors);
accountRoutes.post("/me/creator/media/voice", requireSession, uploadCreatorVoice, operationErrors);
accountRoutes.delete("/me/creator/media/voice", requireSession, removeCreatorVoice, operationErrors);
accountRoutes.put("/me/push-tokens", requireSession, registerPushToken);
accountRoutes.delete("/me/push-tokens", requireSession, unregisterPushToken);
accountRoutes.get("/people", requireSession, listPeople);
accountRoutes.get("/discovery/creators", requireSession, listDiscoveryCreators);

const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
  console.error("Account request failed", error instanceof Error ? error.name : "");
  response.status(503).json({ error: "Accounts are temporarily unavailable." });
};
accountRoutes.use(handleError);
