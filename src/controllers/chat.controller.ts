import type { RequestHandler } from "express";
import {
  findConversation,
  findMessageCursor,
  getChatPassSummary,
  listConversations,
  listMessages,
  openConversation,
  saveMessage,
} from "../models/chat.js";
import type { PublishMessage } from "../realtime/chat.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const pageSize = 50;

function page<T extends { id: string }>(rows: T[]) {
  const items = rows.slice(0, pageSize);
  return { items, nextCursor: rows.length > pageSize ? items.at(-1)?.id : null };
}

export const getConversations: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  const before = request.query.before;
  if (before !== undefined && (!validId(before) || !await findConversation(before, userId))) {
    response.status(400).json({ error: "Invalid conversation cursor." });
    return;
  }
  const { items, nextCursor } = page(await listConversations(userId, before));
  const conversations = items.map(({ firstUser, secondUser, messages, ...conversation }) => ({
    ...conversation,
    peer: firstUser.id === userId ? secondUser : firstUser,
    lastMessage: messages[0] ?? null,
  }));
  response.json({ conversations, nextCursor });
};

export const createConversation: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  const { peerId, kind } = request.body ?? {};
  if (!validId(peerId) || peerId.toLowerCase() === userId ||
      (kind !== undefined && kind !== "DIRECT" && kind !== "CREATOR")) {
    response.status(400).json({ error: "Provide another user's peerId and optional kind DIRECT or CREATOR." });
    return;
  }

  const result = await openConversation(userId, peerId.toLowerCase(), kind);
  if (result.error === "PEER_NOT_FOUND") {
    response.status(404).json({ error: "Chat recipient not found." });
    return;
  }
  if (result.error === "CREATOR_CHAT_REQUIRED") {
    response.status(409).json({ error: "Open a creator chat for this recipient.", code: result.error });
    return;
  }
  response.json({ conversation: result.conversation });
};

export const validateConversationId: RequestHandler<{ id: string }> = (request, response, next) => {
  if (!validId(request.params.id)) {
    response.status(400).json({ error: "Invalid conversation ID." });
    return;
  }
  next();
};

export const getConversation: RequestHandler<{ id: string }> = async (request, response) => {
  const userId: string = response.locals.userId;
  const conversation = await findConversation(request.params.id, userId);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  if (conversation.kind !== "CREATOR") {
    response.json({
      conversation,
      canSend: true,
      remainingMessages: null,
      messageLimit: null,
      passExpiresAt: null,
    });
    return;
  }

  const summary = await getChatPassSummary(conversation.id);
  const isBuyer = userId === conversation.firstUserId;
  response.json({
    conversation,
    canSend: isBuyer ? summary.remainingMessages > 0 : summary.hasAnyPass,
    remainingMessages: summary.remainingMessages,
    messageLimit: summary.messageLimit,
    passExpiresAt: summary.expiresAt,
  });
};

export const getMessages: RequestHandler<{ id: string }> = async (request, response) => {
  const conversation = await findConversation(request.params.id, response.locals.userId);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  const { before, after } = request.query;
  if ((before !== undefined && !validId(before)) || (after !== undefined && !validId(after)) ||
      (before !== undefined && after !== undefined)) {
    response.status(400).json({ error: "Provide at most one valid message cursor." });
    return;
  }
  const cursor = before ?? after;
  if (cursor && !await findMessageCursor(conversation.id, cursor)) {
    response.status(400).json({ error: "Invalid message cursor." });
    return;
  }
  const { items, nextCursor } = page(await listMessages(conversation.id, before, after));
  response.json({ messages: items, nextCursor });
};

export function sendMessage(publishMessage: PublishMessage): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const { clientMessageId, text } = request.body ?? {};
    const body = typeof text === "string" ? text.trim() : "";
    if (!validId(clientMessageId) || !body || body.length > 4000 || body.includes("\u0000")) {
      response.status(400).json({ error: "Provide a clientMessageId and text of 1 to 4000 characters." });
      return;
    }

    const result = await saveMessage(request.params.id, response.locals.userId, clientMessageId, body);
    if (result.error === "CONVERSATION_NOT_FOUND") {
      response.status(404).json({ error: "Conversation not found." });
      return;
    }
    if (result.error === "CHAT_PASS_REQUIRED") {
      response.status(402).json({ error: "An active chat pass is required.", code: result.error });
      return;
    }
    if (result.message.text !== body) {
      response.status(409).json({ error: "This clientMessageId was already used for different text." });
      return;
    }
    if (result.created) {
      void publishMessage(result.participantIds, result.message).catch(error => {
        console.error("Chat delivery failed", error instanceof Error ? error.name : "");
      });
    }
    response.status(result.created ? 201 : 200).json({ message: result.message });
  };
}
