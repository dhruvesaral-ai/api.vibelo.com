import { prisma } from "./prisma.js";

const ringingMs = 60_000;
const maxCallMs = 60 * 60_000;

export function createVoiceCall(callerId: string, calleeId: string) {
  return prisma.$transaction(async transaction => {
    const creator = await transaction.creatorProfile.findUnique({
      where: { userId: calleeId, isActive: true },
      select: { userId: true },
    });
    if (!creator) return null;

    return transaction.voiceCall.create({
      data: { callerId, calleeId, expiresAt: new Date(Date.now() + ringingMs) },
    });
  });
}

export function listIncomingVoiceCalls(calleeId: string) {
  return prisma.voiceCall.findMany({
    where: { calleeId, status: "RINGING", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { caller: { select: { displayName: true, avatarUrl: true } } },
  });
}

export function findVoiceCall(id: string, userId: string) {
  return prisma.voiceCall.findUnique({
    where: { id, OR: [{ callerId: userId }, { calleeId: userId }] },
  });
}

export function changeVoiceCall(id: string, userId: string, action: "accept" | "decline" | "end") {
  const now = new Date();

  switch (action) {
    case "accept":
      return prisma.voiceCall.updateManyAndReturn({
        where: { id, calleeId: userId, status: "RINGING", expiresAt: { gt: now } },
        data: { status: "ACCEPTED", acceptedAt: now, expiresAt: new Date(+now + maxCallMs) },
      });
    case "decline":
      return prisma.voiceCall.updateManyAndReturn({
        where: { id, calleeId: userId, status: "RINGING", expiresAt: { gt: now } },
        data: { status: "DECLINED", endedAt: now },
      });
    case "end":
      return prisma.voiceCall.updateManyAndReturn({
        where: {
          id,
          expiresAt: { gt: now },
          OR: [
            { callerId: userId, status: { in: ["RINGING", "ACCEPTED"] } },
            { calleeId: userId, status: "ACCEPTED" },
          ],
        },
        data: { status: "ENDED", endedAt: now },
      });
  }
}
