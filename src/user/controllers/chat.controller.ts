import { Prisma, type ConversationKind } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";
import type { RequestHandler } from "express";
import type { PublishMessage } from "../../realtime/chat.js";
import { sendPushToUser } from "../../shared/push.js";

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

const person = { select: { id: true, displayName: true, avatarUrl: true } } as const;
const conversationDetails = {
  firstUser: person,
  secondUser: person,
  messages: { orderBy: { sequence: "desc" }, take: 1 },
} satisfies Prisma.ConversationInclude;

function visibleTo(userId: string) {
  return { OR: [{ firstUserId: userId }, { secondUserId: userId }] };
}

function listConversations(userId: string, before?: string) {
  return prisma.conversation.findMany({
    where: visibleTo(userId),
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    cursor: before ? { id: before } : undefined,
    skip: before ? 1 : undefined,
    include: conversationDetails,
    take: 51,
  });
}

function findConversation(id: string, userId: string) {
  return prisma.conversation.findUnique({ where: { id, ...visibleTo(userId) } });
}

async function openConversation(userId: string, peerId: string, requestedKind?: ConversationKind) {
  const peer = await prisma.user.findUnique({
    where: { id: peerId },
    select: { creatorProfile: { select: { isActive: true } } },
  });
  if (!peer) return { error: "PEER_NOT_FOUND" } as const;

  if (!requestedKind) {
    const directPair = { kind: "DIRECT" as const, ...(() => {
      const [firstUserId, secondUserId] = [userId, peerId].sort();
      return { firstUserId, secondUserId };
    })() };
    const existingDirect = await prisma.conversation.findUnique({
      where: { kind_firstUserId_secondUserId: directPair },
    });
    if (existingDirect) return { conversation: existingDirect } as const;
  }

  const kind: ConversationKind = requestedKind ?? (peer.creatorProfile?.isActive ? "CREATOR" : "DIRECT");
  const [firstUserId, secondUserId] = kind === "DIRECT" ? [userId, peerId].sort() : [userId, peerId];
  const pair = { kind, firstUserId, secondUserId };
  const where = { kind_firstUserId_secondUserId: pair };
  const existing = await prisma.conversation.findUnique({ where });
  if (existing) return { conversation: existing } as const;

  if (kind === "CREATOR" && !peer.creatorProfile?.isActive) {
    return { error: "PEER_NOT_FOUND" } as const;
  }
  if (kind === "DIRECT" && peer.creatorProfile?.isActive) {
    return { error: "CREATOR_CHAT_REQUIRED" } as const;
  }

  try {
    const conversation = await prisma.conversation.upsert({ where, create: pair, update: {} });
    return { conversation } as const;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const conversation = await prisma.conversation.findUnique({ where });
      if (conversation) return { conversation } as const;
    }
    throw error;
  }
}

function findMessageCursor(conversationId: string, id: string) {
  return prisma.message.findUnique({ where: { id, conversationId }, select: { id: true } });
}

function listMessages(conversationId: string, before?: string, after?: string) {
  const order = after ? "asc" : "desc";
  const cursor = before ?? after;
  return prisma.message.findMany({
    where: { conversationId },
    orderBy: { sequence: order },
    take: 51,
    cursor: cursor ? { id: cursor } : undefined,
    skip: cursor ? 1 : undefined,
  });
}

async function getChatPassSummary(
  conversationId: string,
  now = new Date(),
  database: Prisma.TransactionClient = prisma,
) {
  const passes = await database.chatPass.findMany({
    where: {
      conversationId,
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, messageLimit: true, messagesUsed: true, expiresAt: true },
  });
  let messageLimit = 0;
  let remainingMessages = 0;
  for (const pass of passes) {
    messageLimit += pass.messageLimit;
    remainingMessages += Math.max(0, pass.messageLimit - pass.messagesUsed);
  }
  const latestExpiry = passes.reduce<Date | null>(
    (latest, pass) => (pass.expiresAt && (!latest || pass.expiresAt > latest) ? pass.expiresAt : latest),
    null,
  );
  return {
    passes,
    hasAnyPass: passes.length > 0,
    messageLimit,
    remainingMessages,
    expiresAt: latestExpiry,
  };
}

const freeMessageLimit = 2;

type ChatConversation = { id: string; kind: ConversationKind; firstUserId: string };

async function loadChatAccess(conversation: ChatConversation, senderId: string, database: Prisma.TransactionClient) {
  const sent = await database.message.count({ where: { conversationId: conversation.id, senderId }, take: freeMessageLimit });
  const freeMessagesRemaining = freeMessageLimit - sent;
  const summary = await getChatPassSummary(conversation.id, new Date(), database);
  // A creator replying in their own thread does not use the buyer's quota.
  const usesPackMessages = conversation.kind === "DIRECT" || senderId === conversation.firstUserId;
  const nextPass = summary.passes.find(pass => pass.messagesUsed < pass.messageLimit);
  return {
    access: {
      canSend: freeMessagesRemaining > 0 || (usesPackMessages ? Boolean(nextPass) : summary.hasAnyPass),
      freeMessagesRemaining,
      remainingMessages: summary.remainingMessages,
      messageLimit: summary.messageLimit,
      passExpiresAt: summary.expiresAt,
    },
    passToDebit: freeMessagesRemaining === 0 && usesPackMessages ? nextPass : undefined,
  };
}

async function getChatAccess(conversation: ChatConversation, senderId: string) {
  const { access } = await loadChatAccess(conversation, senderId, prisma);
  return access;
}

async function saveMessage(conversationId: string, senderId: string, clientMessageId: string, text: string) {
  const key = { conversationId, senderId, clientMessageId };
  const where = { conversationId_senderId_clientMessageId: key };

  try {
    return await prisma.$transaction(async transaction => {
      // Serialize sends in this conversation before checking the free allowance.
      const [conversation] = await transaction.$queryRaw<(ChatConversation & { secondUserId: string })[]>`
        SELECT "id", "kind"::text AS "kind", "firstUserId", "secondUserId" FROM "Conversation"
        WHERE "id" = ${conversationId}::uuid
          AND (${senderId}::uuid IN ("firstUserId", "secondUserId"))
        FOR UPDATE
      `;
      if (!conversation) return { error: "CONVERSATION_NOT_FOUND" } as const;

      const existing = await transaction.message.findUnique({ where });
      if (existing) return { message: existing, created: false, conversation } as const;

      const { access, passToDebit } = await loadChatAccess(conversation, senderId, transaction);
      if (!access.canSend) {
        return { error: "CHAT_PASS_REQUIRED" } as const;
      }
      if (passToDebit) {
        const updated = await transaction.chatPass.updateMany({
          where: { id: passToDebit.id, messagesUsed: { lt: passToDebit.messageLimit } },
          data: { messagesUsed: { increment: 1 } },
        });
        if (!updated.count) return { error: "CHAT_PASS_REQUIRED" } as const;
      }

      const { lastSequence } = await transaction.conversation.update({
        where: { id: conversationId },
        data: { lastSequence: { increment: 1 } },
        select: { lastSequence: true },
      });
      const message = await transaction.message.create({ data: { ...key, text, sequence: lastSequence } });
      return {
        message,
        conversation,
        created: true,
        participantIds: [conversation.firstUserId, conversation.secondUserId],
      } as const;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.message.findUnique({ where });
      if (existing) {
        const conversation = await findConversation(conversationId, senderId);
        if (conversation) return { message: existing, created: false, conversation } as const;
      }
    }
    throw error;
  }
}
