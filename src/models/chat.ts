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

export async function openConversation(userId: string, peerId: string, requestedKind?: ConversationKind) {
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

export async function getChatPassSummary(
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

export async function saveMessage(conversationId: string, senderId: string, clientMessageId: string, text: string) {
  const key = { conversationId, senderId, clientMessageId };
  const where = { conversationId_senderId_clientMessageId: key };

  try {
    return await prisma.$transaction(async transaction => {
      const conversation = await transaction.conversation.findUnique({
        where: { id: conversationId, ...visibleTo(senderId) },
      });
      if (!conversation) return { error: "CONVERSATION_NOT_FOUND" } as const;

      const existing = await transaction.message.findUnique({ where });
      if (existing) return { message: existing, created: false } as const;

      const now = new Date();
      if (conversation.kind === "CREATOR") {
        const summary = await getChatPassSummary(conversationId, now, transaction);
        const isBuyer = senderId === conversation.firstUserId;
        if (isBuyer) {
          const activePass = summary.passes.find(pass => pass.messagesUsed < pass.messageLimit);
          if (!activePass) return { error: "CHAT_PASS_REQUIRED" } as const;
          const updated = await transaction.chatPass.updateMany({
            where: { id: activePass.id, messagesUsed: { lt: activePass.messageLimit } },
            data: { messagesUsed: { increment: 1 } },
          });
          if (!updated.count) return { error: "CHAT_PASS_REQUIRED" } as const;
        } else if (!summary.hasAnyPass) {
          return { error: "CHAT_PASS_REQUIRED" } as const;
        }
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
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.message.findUnique({ where });
      if (existing) return { message: existing, created: false } as const;
    }
    throw error;
  }
}
