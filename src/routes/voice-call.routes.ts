import { Router, type ErrorRequestHandler } from "express";
import {
  getIncomingVoiceCalls,
  getVoiceCall,
  handleVoiceCallAction,
  issueVoiceCallToken,
  startVoiceCall,
  validateVoiceCallId,
} from "../controllers/voice-call.controller.js";
import { requireSession } from "../middleware/require-session.js";

export const voiceCallRoutes = Router();

voiceCallRoutes.use(requireSession);
voiceCallRoutes.post("/", startVoiceCall);
voiceCallRoutes.get("/incoming", getIncomingVoiceCalls);
voiceCallRoutes.get("/:id", validateVoiceCallId, getVoiceCall);
voiceCallRoutes.post("/:id/accept", validateVoiceCallId, handleVoiceCallAction("accept"));
voiceCallRoutes.post("/:id/decline", validateVoiceCallId, handleVoiceCallAction("decline"));
voiceCallRoutes.post("/:id/end", validateVoiceCallId, handleVoiceCallAction("end"));
voiceCallRoutes.post("/:id/token", validateVoiceCallId, issueVoiceCallToken);

const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
  console.error("Voice call request failed", error instanceof Error ? error.name : "");
  response.status(503).json({ error: "Voice calls are temporarily unavailable." });
};

voiceCallRoutes.use(handleError);
