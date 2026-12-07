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

export async function getChatAccess(conversation: ChatConversation, senderId: string) {
  const { access } = await loadChatAccess(conversation, senderId, prisma);
  return access;
}

export async function saveMessage(conversationId: string, senderId: string, clientMessageId: string, text: string) {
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
