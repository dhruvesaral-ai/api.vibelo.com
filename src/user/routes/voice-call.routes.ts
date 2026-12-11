import { Router, type ErrorRequestHandler } from "express";
import {
  getCallHistory,
  getIncomingVoiceCalls,
  getVoiceCall,
  handleVoiceCallAction,
  issueVoiceCallToken,
  reportCallPresence,
  startVoiceCall,
  validateVoiceCallId,
} from "../controllers/voice-call.controller.js";
import { requireSession } from "../require-session.js";

import type { NotifyVoiceInvite } from "../../realtime/chat.js";

export function createVoiceCallRoutes(notifyVoiceInvite: NotifyVoiceInvite) {
  const router = Router();

  router.use(requireSession);
  router.post("/", startVoiceCall(notifyVoiceInvite));
  router.post("/video", startVoiceCall(notifyVoiceInvite, "VIDEO"));
  router.get("/incoming", getIncomingVoiceCalls);
  router.get("/history", getCallHistory);
  router.get("/:id", validateVoiceCallId, getVoiceCall);
  router.post("/:id/accept", validateVoiceCallId, handleVoiceCallAction("accept"));
  router.post("/:id/decline", validateVoiceCallId, handleVoiceCallAction("decline"));
  router.post("/:id/end", validateVoiceCallId, handleVoiceCallAction("end"));
  router.post("/:id/token", validateVoiceCallId, issueVoiceCallToken);
  router.post("/:id/presence", validateVoiceCallId, reportCallPresence);

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error("Voice call request failed", error instanceof Error ? error.name : "");
    response.status(503).json({ error: "Calling is temporarily unavailable." });
  };
  router.use(handleError);
  return router;
}
