import { Prisma, type ConversationKind } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

const person = { select: { id: true, displayName: true, avatarUrl: true } } as const;
const conversationDetails = {
  firstUser: person,
  secondUser: person,
  messages: { orderBy: { sequence: "desc" }, take: 1 },
} satisfies Prisma.ConversationInclude;

function visibleTo(userId: string) {
  return { OR: [{ firstUserId: userId }, { secondUserId: userId }] };
}

export function listConversations(userId: string, before?: string) {
  return prisma.conversation.findMany({
    where: visibleTo(userId),
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    cursor: before ? { id: before } : undefined,
    skip: before ? 1 : undefined,
    include: conversationDetails,
    take: 51,
  });
}

export function findConversation(id: string, userId: string) {
  return prisma.conversation.findUnique({ where: { id, ...visibleTo(userId) } });
}

export async function openConversation(userId: string, peerId: string, kind: ConversationKind) {
  const [firstUserId, secondUserId] = kind === "DIRECT" ? [userId, peerId].sort() : [userId, peerId];
  const pair = { kind, firstUserId, secondUserId };
  const where = { kind_firstUserId_secondUserId: pair };
  const existing = await prisma.conversation.findUnique({ where });
  if (existing) return { conversation: existing } as const;

  const peer = await prisma.user.findUnique({
    where: { id: peerId },
    select: { creatorProfile: { select: { isActive: true } } },
  });
  if (!peer || (kind === "CREATOR" && !peer.creatorProfile?.isActive)) {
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

export function findMessageCursor(conversationId: string, id: string) {
  return prisma.message.findUnique({ where: { id, conversationId }, select: { id: true } });
}

export function listMessages(conversationId: string, before?: string, after?: string) {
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

export function getActiveChatPass(conversationId: string, now = new Date(), database: Prisma.TransactionClient = prisma) {
  return database.chatPass.findFirst({
    where: { conversationId, startsAt: { lte: now }, expiresAt: { gt: now } },
    orderBy: { expiresAt: "desc" },
    select: { expiresAt: true },
  });
}

const freeMessageLimit = 2;

export async function getChatAccess(conversationId: string, senderId: string, database: Prisma.TransactionClient = prisma) {
  const sent = await database.message.count({ where: { conversationId, senderId }, take: freeMessageLimit });
  const freeMessagesRemaining = freeMessageLimit - sent;
  const pass = await getActiveChatPass(conversationId, new Date(), database);
  return {
    canSend: freeMessagesRemaining > 0 || Boolean(pass),
    freeMessagesRemaining,
    passExpiresAt: pass?.expiresAt ?? null,
  };
}

export async function saveMessage(conversationId: string, senderId: string, clientMessageId: string, text: string) {
  const key = { conversationId, senderId, clientMessageId };
  const where = { conversationId_senderId_clientMessageId: key };

  try {
    return await prisma.$transaction(async transaction => {
      // Serialize sends in this conversation before checking the free allowance.
      const [conversation] = await transaction.$queryRaw<{ firstUserId: string; secondUserId: string }[]>`
        SELECT "firstUserId", "secondUserId" FROM "Conversation"
        WHERE "id" = ${conversationId}::uuid
          AND (${senderId}::uuid IN ("firstUserId", "secondUserId"))
        FOR UPDATE
      `;
      if (!conversation) return { error: "CONVERSATION_NOT_FOUND" } as const;

      const existing = await transaction.message.findUnique({ where });
      if (existing) return { message: existing, created: false } as const;

      const access = await getChatAccess(conversationId, senderId, transaction);
      if (!access.canSend) {
        return { error: "CHAT_PASS_REQUIRED" } as const;
      }

      const { lastSequence } = await transaction.conversation.update({
        where: { id: conversationId },
        data: { lastSequence: { increment: 1 } },
        select: { lastSequence: true },
      });
      const message = await transaction.message.create({ data: { ...key, text, sequence: lastSequence } });
      return {
        message,
        created: true,
        participantIds: [conversation.firstUserId, conversation.secondUserId],
      } as const;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.message.findUnique({ where });
      if (existing) return { message: existing, created: false } as const;
    }
    throw error;
  }
}
