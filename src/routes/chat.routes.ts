import { Router, type ErrorRequestHandler } from "express";
import {
  createConversation,
  getConversation,
  getConversations,
  getMessages,
  sendMessage,
  validateConversationId,
} from "../controllers/chat.controller.js";
import { requireSession } from "../middleware/require-session.js";
import type { PublishMessage } from "../realtime/chat.js";

export function createChatRoutes(publishMessage: PublishMessage) {
  const router = Router();

  router.use(requireSession);
  router.get("/", getConversations);
  router.post("/", createConversation);
  router.get("/:id", validateConversationId, getConversation);
  router.get("/:id/messages", validateConversationId, getMessages);
  router.post("/:id/messages", validateConversationId, sendMessage(publishMessage));

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error("Chat request failed", error instanceof Error ? error.name : "");
    response.status(503).json({ error: "Chat is temporarily unavailable." });
  };
  router.use(handleError);

  return router;
}
