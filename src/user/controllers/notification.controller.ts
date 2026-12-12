import type { RequestHandler } from "express";
import { PushPlatform } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";

function parseToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || /\s/.test(trimmed)) return null;
  return trimmed;
}

export const registerPushToken: RequestHandler = async (request, response) => {
  const token = parseToken(request.body?.token);
  const platform = request.body?.platform;
  if (!token || (platform !== PushPlatform.ANDROID && platform !== PushPlatform.IOS)) {
    response.status(400).json({ error: "Provide a valid push token and platform (ANDROID or IOS)." });
    return;
  }

  const userId: string = response.locals.userId;
  await prisma.pushToken.upsert({
    where: { token },
    create: { userId, token, platform },
    update: { userId, platform },
  });
  response.status(204).end();
};

export const unregisterPushToken: RequestHandler = async (request, response) => {
  const token = parseToken(request.body?.token);
  if (!token) {
    response.status(400).json({ error: "Provide a valid push token." });
    return;
  }

  const userId: string = response.locals.userId;
  await prisma.pushToken.deleteMany({
    where: { token, userId },
  });
  response.status(204).end();
};

function receivedMessages(userId: string) {
  return {
    senderId: { not: userId },
    conversation: { OR: [{ firstUserId: userId }, { secondUserId: userId }] },
  };
}

export const listNotifications: RequestHandler = async (_request, response) => {
  const userId: string = response.locals.userId;
  const take = 100;
  const peer = { select: { id: true, displayName: true, avatarUrl: true } };
  const [messages, calls] = await Promise.all([
    prisma.message.findMany({
      where: receivedMessages(userId), take, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { sender: peer, conversation: { select: { kind: true, secondUserId: true } } },
    }),
    prisma.voiceCall.findMany({
      where: { calleeId: userId, status: "RINGING", expiresAt: { lte: new Date() } },
      take, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { caller: peer },
    }),
  ]);
  const notifications = [
    ...messages.map(m => ({
      id: m.id, kind: "new_message", title: m.sender.displayName || "Vibelo user",
      description: m.hasPhoto ? "Sent you a photo" : m.text, createdAt: m.createdAt,
      avatarUri: m.sender.avatarUrl ?? undefined, unread: !m.notificationReadAt,
      target: { route: "ChatThread", params: { chatId: m.conversationId, peerId: m.senderId,
        peerName: m.sender.displayName || "Vibelo user", peerAvatarUri: m.sender.avatarUrl ?? undefined,
        creatorId: m.conversation.kind === "CREATOR" ? m.conversation.secondUserId : undefined,
        peerIsCreator: m.conversation.kind === "CREATOR" && m.conversation.secondUserId === m.senderId } },
    })),
    ...calls.map(c => ({
      id: c.id, kind: "missed_voice", title: c.caller.displayName || "Vibelo user",
      description: "Missed voice call", createdAt: c.createdAt, unread: !c.notificationReadAt,
      avatarUri: c.caller.avatarUrl ?? undefined, iconName: "phone-missed",
      target: { route: "ChatThread", params: { peerId: c.callerId, peerName: c.caller.displayName || "Vibelo user" } },
    })),
  ].sort((a, b) => +b.createdAt - +a.createdAt || b.id.localeCompare(a.id)).slice(0, take);
  response.json({ notifications });
};

export const markNotificationsRead: RequestHandler = async (request, response) => {
  const ids: unknown = request.body?.ids;
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every(id =>
    typeof id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
    response.status(400).json({ error: "Invalid notification IDs." });
    return;
  }
  const userId: string = response.locals.userId;
  const data = { notificationReadAt: new Date() };
  await prisma.$transaction([
    prisma.message.updateMany({ where: { ...receivedMessages(userId), id: { in: ids }, notificationReadAt: null }, data }),
    prisma.voiceCall.updateMany({ where: { calleeId: userId, id: { in: ids }, notificationReadAt: null }, data }),
  ]);
  response.status(204).end();
};
