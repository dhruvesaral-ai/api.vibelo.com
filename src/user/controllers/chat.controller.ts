import { imageFormat, InvalidImageError } from "../../shared/image-upload/index.js";
import { readMediaFile } from "./profile-avatar.controller.js";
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
  const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 100) : "";
  if (before !== undefined && (!validId(before) || !await findConversation(before, userId))) {
    response.status(400).json({ error: "Invalid conversation cursor." });
    return;
  }
  const { items, nextCursor } = page(await listConversations(userId, before, query));
  const conversations = items.map(({ firstUser, secondUser, messages, ...conversation }) => {
    const { creatorProfile, creatorEnquiry, ...peer } = firstUser.id === userId ? secondUser : firstUser;
    const isCreator = creatorProfile?.isActive === true;
    return {
      ...conversation,
      peer: {
        ...peer,
        isCreator,
        isOnline: isCreator ? creatorProfile.isOnline : null,
        isVerified: isCreator && creatorEnquiry?.status === "VERIFIED",
      },
      lastMessage: messages[0] ?? null,
    };
  });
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
  const access = await getChatAccess(userId, conversation.kind === "CREATOR" && conversation.secondUserId === userId);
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

export const getMessagePhoto: RequestHandler<{ id: string; messageId: string }> = async (request, response) => {
  const { id, messageId } = request.params;
  const photo = validId(messageId) && await prisma.messagePhoto.findUnique({
    where: { messageId, message: { conversationId: id, conversation: visibleTo(response.locals.userId) } },
  });
  if (!photo) {
    response.status(404).end();
    return;
  }
  response.set("Cache-Control", "private, no-store");
  response.set("X-Content-Type-Options", "nosniff");
  response.type(photo.mimeType).send(Buffer.from(photo.bytes));
};

type Photo = { bytes: Uint8Array<ArrayBuffer>; mimeType: string };

export function sendMessage(publishMessage: PublishMessage, isPhoto = false): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const { clientMessageId, text, priceCoins: quote } = isPhoto ? request.query : request.body ?? {};
    const priceCoins = isPhoto && typeof quote === "string" && /^\d+$/.test(quote) ? Number(quote) : quote;
    const body = isPhoto ? "Sent a photo" : typeof text === "string" ? text.trim() : "";
    if (!validId(clientMessageId) || !body || body.length > 4000 || body.includes("\u0000")) {
      response.status(400).json({ error: "Provide a clientMessageId and text of 1 to 4000 characters." });
      return;
    }

    if (typeof priceCoins !== "number" || !Number.isSafeInteger(priceCoins) || priceCoins < 0) {
      response.status(400).json({ error: "Provide the current coin price for this message." });
      return;
    }
    let photo: Photo | undefined;
    if (isPhoto) {
      if (!await findConversation(request.params.id, response.locals.userId)) {
        response.status(404).json({ error: "Conversation not found." });
        return;
      }
      try {
        const bytes = await readMediaFile(request);
        photo = { bytes: Uint8Array.from(bytes), mimeType: imageFormat(bytes).mimeType };
      } catch (error) {
        if (!(error instanceof InvalidImageError)) throw error;
        response.status(400).json({ error: error.message });
        return;
      }
    }
    const result = await saveMessage(request.params.id, response.locals.userId, clientMessageId, body, priceCoins, photo);
    if (result.error === "CONVERSATION_NOT_FOUND") {
      response.status(404).json({ error: "Conversation not found." });
      return;
    }
    if (result.error === "INSUFFICIENT_COINS" || result.error === "CHAT_PRICE_CHANGED" || result.error === "CHAT_PRICE_UNAVAILABLE") {
      const error = result.error === "INSUFFICIENT_COINS" ? "You need more coins to send this message."
        : result.error === "CHAT_PRICE_CHANGED" ? "The message price changed. Check the new price and try again."
        : "Chat pricing is currently unavailable.";
      response.status(result.error === "INSUFFICIENT_COINS" ? 402 : 409).json({ error, code: result.error });
      return;
    }
    if (result.message.text !== body || result.message.hasPhoto !== isPhoto) {
      response.status(409).json({ error: "This clientMessageId was already used for a different message." });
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
    const access = await getChatAccess(response.locals.userId, result.conversation.kind === "CREATOR" && result.conversation.secondUserId === response.locals.userId);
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

const person = {
  select: {
    id: true, displayName: true, avatarUrl: true,
    creatorProfile: { select: { isActive: true, isOnline: true } },
    creatorEnquiry: { select: { status: true } },
  },
} as const;
const conversationDetails = {
  firstUser: person,
  secondUser: person,
  messages: { orderBy: { sequence: "desc" }, take: 1 },
} satisfies Prisma.ConversationInclude;

function visibleTo(userId: string) {
  const customer = { NOT: { creatorProfile: { isActive: true } } };
  return { OR: [
    { kind: "DIRECT", firstUser: customer, secondUser: customer, OR: [{ firstUserId: userId }, { secondUserId: userId }] },
    { kind: "CREATOR", firstUser: customer, secondUser: { creatorProfile: { isActive: true } },
      OR: [{ firstUserId: userId }, { secondUserId: userId }] },
  ] } satisfies Prisma.ConversationWhereInput;
}

function listConversations(userId: string, before: string | undefined, query: string) {
  const name = { contains: query, mode: "insensitive" as const };
  return prisma.conversation.findMany({
    where: {
      ...visibleTo(userId),
      ...(query && { AND: [{ OR: [
        { firstUserId: userId, secondUser: { displayName: name } },
        { secondUserId: userId, firstUser: { displayName: name } },
        { messages: { some: { text: name } } },
      ] }] }),
    },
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
  if (await prisma.creatorProfile.findUnique({ where: { userId, isActive: true }, select: { userId: true } })) {
    const conversation = await prisma.conversation.findFirst({
      where: { ...visibleTo(userId), kind: "CREATOR", firstUserId: peerId, secondUserId: userId },
    });
    return conversation ? { conversation } as const : { error: "PEER_NOT_FOUND" } as const;
  }
  const peer = await prisma.user.findUnique({
    where: { id: peerId },
    select: { creatorProfile: { select: { isActive: true, mediaReady: true } }, onboardingCompletedAt: true },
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
    if (existingDirect && !peer.creatorProfile?.isActive) return { conversation: existingDirect } as const;
  }

  const kind: ConversationKind = requestedKind ?? (peer.creatorProfile?.isActive ? "CREATOR" : "DIRECT");
  if (kind === "DIRECT" && peer.creatorProfile?.isActive) {
    return { error: "CREATOR_CHAT_REQUIRED" } as const;
  }
  const [firstUserId, secondUserId] = kind === "DIRECT" ? [userId, peerId].sort() : [userId, peerId];
  const pair = { kind, firstUserId, secondUserId };
  const where = { kind_firstUserId_secondUserId: pair };
  const existing = await prisma.conversation.findUnique({ where });
  if (existing) return { conversation: existing } as const;

  if (kind === "CREATOR" && (!peer.creatorProfile?.isActive || !peer.creatorProfile.mediaReady || !peer.onboardingCompletedAt)) {
    return { error: "PEER_NOT_FOUND" } as const;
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

type ChatConversation = { id: string; kind: ConversationKind; firstUserId: string };

function chatPrices(database: Prisma.TransactionClient) {
  return database.plan.findFirst({
    where: { isActive: true },
    select: { chatCoinsPerMessage: true, photoCoinsPerPhoto: true },
  });
}

async function getChatAccess(userId: string, creatorReply: boolean) {
  const [prices, account] = await Promise.all([
    chatPrices(prisma),
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { coinBalance: true } }),
  ]);
  const priceCoins = creatorReply ? 0 : prices?.chatCoinsPerMessage ?? null;
  return {
    photoPriceCoins: creatorReply ? 0 : prices?.photoCoinsPerPhoto ?? null,
    canSend: priceCoins !== null && account.coinBalance >= priceCoins,
    priceCoins,
    balance: account.coinBalance,
  };
}

async function saveMessage(conversationId: string, senderId: string, clientMessageId: string, text: string, priceCoins: number, photo?: Photo) {
  const key = { conversationId, senderId, clientMessageId };
  const where = { conversationId_senderId_clientMessageId: key };

  try {
    return await prisma.$transaction(async transaction => {
      // Serialize sends in this conversation before checking the message ID and debiting the wallet.
      const [conversation] = await transaction.$queryRaw<(ChatConversation & { secondUserId: string })[]>`
        SELECT "id", "kind"::text AS "kind", "firstUserId", "secondUserId" FROM "Conversation"
        WHERE "id" = ${conversationId}::uuid
          AND (${senderId}::uuid IN ("firstUserId", "secondUserId"))
        FOR UPDATE
      `;
      if (!conversation) return { error: "CONVERSATION_NOT_FOUND" } as const;
      if (!await transaction.conversation.findUnique({
        where: { id: conversationId, ...visibleTo(senderId) }, select: { id: true },
      })) return { error: "CONVERSATION_NOT_FOUND" } as const;

      const existing = await transaction.message.findUnique({ where });
      if (existing) return { message: existing, created: false, conversation } as const;

      const creatorReply = conversation.kind === "CREATOR" && conversation.secondUserId === senderId;
      const prices = creatorReply ? null : await chatPrices(transaction);
      const currentPrice = creatorReply ? 0 : (photo ? prices?.photoCoinsPerPhoto : prices?.chatCoinsPerMessage) ?? null;
      if (currentPrice === null) return { error: "CHAT_PRICE_UNAVAILABLE" } as const;
      if (currentPrice !== priceCoins) return { error: "CHAT_PRICE_CHANGED" } as const;
      const debit = currentPrice === 0 ? { count: 1 } : await transaction.user.updateMany({
        where: { id: senderId, coinBalance: { gte: currentPrice } },
        data: { coinBalance: { decrement: currentPrice } },
      });
      if (!debit.count) return { error: "INSUFFICIENT_COINS" } as const;

      const { lastSequence } = await transaction.conversation.update({
        where: { id: conversationId },
        data: { lastSequence: { increment: 1 } },
        select: { lastSequence: true },
      });
      const message = await transaction.message.create({
        data: {
          ...key, text, chargedCoins: currentPrice, sequence: lastSequence,
          ...(photo && { hasPhoto: true, photo: { create: photo } }),
        },
      });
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
