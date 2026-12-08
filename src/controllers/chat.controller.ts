import type { RequestHandler } from "express";
import {
  findConversation,
  findMessageCursor,
  getChatAccess,
  listConversations,
  listMessages,
  openConversation,
  saveMessage,
} from "../models/chat.js";
import { prisma } from "../models/prisma.js";
import type { PublishMessage } from "../realtime/chat.js";
import { sendPushToUser } from "../services/push.js";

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
  const access = await getChatAccess(conversation, userId);
  response.json({
    conversation,
    ...access,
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
      void notifyChatRecipient(result.participantIds, response.locals.userId, result.conversation, result.message).catch(error => {
        console.error("Chat push failed", error instanceof Error ? error.name : "");
      });
    }
    const access = await getChatAccess(result.conversation, response.locals.userId);
    response.status(result.created ? 201 : 200).json({ message: result.message, access });
  };
}

async function notifyChatRecipient(
  participantIds: readonly string[],
  senderId: string,
  conversation: { id: string; kind: string; secondUserId: string },
  message: { id: string; text: string },
) {
  const recipientId = participantIds.find(id => id !== senderId);
  if (!recipientId) return;

  const sender = await prisma.user.findUnique({
    where: { id: senderId },
    select: { displayName: true },
  });
  const peerName = sender?.displayName ?? "Vibelo user";
  const isCreatorThread = conversation.kind === "CREATOR";

  await sendPushToUser(recipientId, {
    title: peerName,
    body: message.text.length > 180 ? `${message.text.slice(0, 177)}...` : message.text,
    channelId: "messages",
    collapseKey: `chat:${conversation.id}`,
    data: {
      type: "chat_message",
      chatId: conversation.id,
      peerId: senderId,
      peerName,
      creatorId: isCreatorThread ? conversation.secondUserId : "",
      peerIsCreator: isCreatorThread && senderId === conversation.secondUserId ? "true" : "false",
      messageId: message.id,
    },
  });
}
