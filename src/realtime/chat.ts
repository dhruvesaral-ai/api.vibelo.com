import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import type { Message } from "../generated/prisma/client.js";
import { activeAccessSessionFilter, findAccessSession } from "../user/require-session.js";
import { prisma } from "../shared/prisma.js";

export type PublishMessage = (userIds: readonly string[], message: Message) => Promise<void>;

export type NotifyVoiceInvite = (calleeId: string) => Promise<void>;

export function attachChatSockets(server: HttpServer) {
  const io = new Server(server);
  io.use(async (socket, next) => {
    try {
      const session = await findAccessSession(socket.handshake.auth.token);
      if (!session?.accessTokenHash || !session.accessExpiresAt) {
        next(new Error("A valid access token is required."));
        return;
      }
      socket.data.room = `session:${session.accessTokenHash}`;
      socket.data.expiresAt = Math.min(+session.accessExpiresAt, +session.expiresAt);
      next();
    } catch {
      next(new Error("Chat is temporarily unavailable."));
    }
  });

  io.on("connection", socket => {
    void socket.join(socket.data.room);
    const remaining = Math.max(0, socket.data.expiresAt - Date.now());
    const timer = setTimeout(() => socket.disconnect(true), Math.min(remaining, 2_147_483_647));
    socket.once("disconnect", () => clearTimeout(timer));
  });

  async function sessionRooms(userIds: readonly string[]) {
    const sessions = await prisma.authSession.findMany({
      where: {
        ...activeAccessSessionFilter(),
        accessTokenHash: { not: null },
        userId: { in: [...userIds] },
      },
      select: { accessTokenHash: true },
    });
    return sessions.map(session => `session:${session.accessTokenHash}`);
  }

  const publishMessage: PublishMessage = async (userIds, message) => {
    const rooms = await sessionRooms(userIds);
    if (rooms.length) io.to(rooms).emit("chat:message", message);
  };

  const notifyVoiceInvite: NotifyVoiceInvite = async calleeId => {
    const rooms = await sessionRooms([calleeId]);
    if (rooms.length) io.to(rooms).emit("voice:invite");
  };

  return { io, publishMessage, notifyVoiceInvite };
}
