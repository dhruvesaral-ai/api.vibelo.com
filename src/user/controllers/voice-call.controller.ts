import { prisma } from "../../shared/prisma.js";
import type { RequestHandler } from "express";
import agora from "agora-token";
import type { NotifyVoiceInvite } from "../../realtime/chat.js";
import { config } from "../../config.js";
import { sendPushToUser } from "../../shared/push.js";
import type { CallMedia, Prisma, VoiceCall } from "../../generated/prisma/client.js";
import { callAccessUntil, createPrepaidCall, updateCallBilling } from "../../shared/call-billing.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const agoraCredential = /^[0-9a-f]{32}$/i;
const tokenLifetimeSeconds = 120;

function callView(call: VoiceCall) {
  const { callerSeenAt, calleeSeenAt, billingDueAt, reservedCoins, ...view } = call;
  return { ...view, authorizedUntil: callAccessUntil(call), serverTime: new Date() };
}

export const startVoiceCall = (notifyVoiceInvite: NotifyVoiceInvite, media: CallMedia = "VOICE"): RequestHandler => async (request, response) => {
  const { appId, appCertificate } = config.agora;
  if (!appId || !appCertificate || !agoraCredential.test(appId) || !agoraCredential.test(appCertificate)) {
    response.status(503).json({ error: "Calling is unavailable." });
    return;
  }

  const callerId: string = response.locals.userId;
  const calleeId: unknown = request.body?.calleeId;
  if (typeof calleeId !== "string" || !uuid.test(calleeId) || calleeId.toLowerCase() === callerId) {
    response.status(400).json({ error: "Provide another user's ID as calleeId." });
    return;
  }

  const result = await createPrepaidCall(callerId, calleeId, media);
  if (!result.call) {
    const errors = {
      creator_unavailable: [404, "Active creator not found."],
      creator_cannot_call: [403, "Creators can answer customer calls but cannot start calls."],
      rate_unavailable: [409, "Call rates are unavailable."],
      insufficient_balance: [402, "You need enough coins for the first minute."],
    } as const;
    const [status, error] = errors[result.error];
    response.status(status).json({ error, code: result.error });
    return;
  }
  const { call } = result;
  void notifyVoiceInvite(call.calleeId).catch(error => {
    console.error("Voice invite delivery failed", error instanceof Error ? error.name : "");
  });
  void sendPushToUser(call.calleeId, {
    title: media === "VIDEO" ? "Incoming video call" : "Incoming voice call",
    body: "Tap to open Vibelo and answer.",
    data: { type: media === "VIDEO" ? "video_invite" : "voice_invite", callId: call.id },
    channelId: "incoming_voice_calls",
    androidDefaultSound: true,
    expiresAt: call.expiresAt,
  }).catch(error => {
    console.error("Voice invite push failed", error instanceof Error ? error.name : "");
  });
  response.status(201).json({ call: callView(call) });
};

export const getIncomingVoiceCalls: RequestHandler = async (_request, response) => {
  response.json({
    calls: (await listIncomingVoiceCalls(response.locals.userId, _request.query.includeVideo === "true"))
      .map(({ caller, ...call }) => ({ ...callView(call), caller })),
  });
};

const historyPeerSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  creatorProfile: { select: { isActive: true, isOnline: true } },
  creatorEnquiry: { select: { status: true } },
} satisfies Prisma.UserSelect;

export const getCallHistory: RequestHandler = async (request, response) => {
  const userId: string = response.locals.userId;
  const cursor = request.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !uuid.test(cursor))) {
    response.status(400).json({ error: "Invalid history cursor." });
    return;
  }
  const where: Prisma.VoiceCallWhereInput = {
    AND: [
      { OR: [{ callerId: userId }, { calleeId: userId }] },
      { OR: [{ status: { in: ["ENDED", "DECLINED"] } }, { expiresAt: { lte: new Date() } }] },
    ],
  };
  if (await prisma.creatorProfile.findUnique({
    where: { userId, isActive: true }, select: { userId: true },
  })) {
    where.calleeId = userId;
    where.caller = { NOT: { creatorProfile: { isActive: true } } };
  }
  if (cursor && !await prisma.voiceCall.findFirst({ where: { ...where, id: cursor }, select: { id: true } })) {
    response.status(400).json({ error: "Invalid history cursor." });
    return;
  }
  const pageSize = 100;
  const records = await prisma.voiceCall.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    select: {
      id: true, media: true, status: true, createdAt: true, acceptedAt: true, endedAt: true,
      connectedAt: true, endReason: true, rateCoins: true, chargedMinutes: true,
      caller: { select: historyPeerSelect },
      callee: { select: historyPeerSelect },
    },
  });
  const calls = records.slice(0, pageSize).map(({ caller, callee, ...call }) => {
    const outgoing = caller.id === userId;
    const peer = outgoing ? callee : caller;
    const connectedAt = call.rateCoins === null ? call.acceptedAt : call.connectedAt;
    const status = connectedAt ? "Completed"
      : call.status === "DECLINED" ? "Declined"
      : call.status === "ENDED" && call.endReason !== "UNANSWERED" ? "Cancelled" : "Missed";
    return {
      id: call.id,
      media: call.media,
      direction: outgoing ? "outgoing" : "incoming",
      status,
      createdAt: call.createdAt,
      durationSeconds: connectedAt && call.endedAt
        ? Math.max(0, Math.floor((+call.endedAt - +connectedAt) / 1000))
        : null,
      coinsSpent: outgoing && call.rateCoins !== null ? call.chargedMinutes * call.rateCoins : null,
      peer: {
        id: peer.id,
        displayName: peer.displayName,
        avatarUrl: peer.avatarUrl,
        isCreator: peer.creatorProfile?.isActive === true,
        isOnline: peer.creatorProfile?.isActive === true && peer.creatorProfile.isOnline,
        isVerified: peer.creatorEnquiry?.status === "VERIFIED",
      },
    };
  });
  response.json({ calls, nextCursor: records.length > pageSize ? calls[pageSize - 1].id : null });
};

export const validateVoiceCallId: RequestHandler<{ id: string }> = (request, response, next) => {
  if (!uuid.test(request.params.id)) {
    response.status(400).json({ error: "Invalid call ID." });
    return;
  }
  next();
};

export const getVoiceCall: RequestHandler<{ id: string }> = async (request, response) => {
  const result = await updateCallBilling(request.params.id, { type: "read" }, response.locals.userId);
  if (!result) {
    response.status(404).json({ error: "Voice call not found." });
    return;
  }
  response.json({ call: callView(result.call) });
};

export const reportCallPresence: RequestHandler<{ id: string }> = async (request, response) => {
  const connected = request.body?.connected;
  if (typeof connected !== "boolean") {
    response.status(400).json({ error: "Specify whether the other participant is connected." });
    return;
  }
  const result = await updateCallBilling(request.params.id, {
    type: "presence", userId: response.locals.userId, connected,
  });
  if (!result) {
    response.status(404).json({ error: "Call not found." });
    return;
  }
  response.json({ call: callView(result.call) });
};

export function handleVoiceCallAction(action: "accept" | "decline" | "end"): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const id = request.params.id;
    const userId: string = response.locals.userId;
    const result = await updateCallBilling(id, { type: action, userId });
    if (!result) {
      response.status(404).json({ error: "Voice call not found." });
      return;
    }
    const call = callView(result.call);
    if (result.applied || (action === "end" && call.status === "ENDED")) {
      response.json({ call });
      return;
    }
    response.status(409).json({ error: "The call cannot perform this action.", call });
  };
}

export const issueVoiceCallToken: RequestHandler<{ id: string }> = async (request, response) => {
  const userId: string = response.locals.userId;
  const result = await updateCallBilling(request.params.id, { type: "read" }, userId);
  if (!result) {
    response.status(404).json({ error: "Voice call not found." });
    return;
  }

  const { call } = result;
  const authorizedUntil = callAccessUntil(call);
  const seconds = Math.min(tokenLifetimeSeconds, Math.floor(+authorizedUntil / 1000) - Math.floor(Date.now() / 1000));
  if (call.status !== "ACCEPTED" || seconds < 1) {
    response.status(409).json({ error: "The call is inactive." });
    return;
  }

  const { appId, appCertificate } = config.agora;
  if (!appId || !appCertificate || !agoraCredential.test(appId) || !agoraCredential.test(appCertificate)) {
    response.status(503).json({ error: "Calling is unavailable." });
    return;
  }

  const channel = `${call.media === "VIDEO" ? "video" : "voice"}-${call.id}`;
  const uid = call.callerId === userId ? 1 : 2;
  const token = agora.RtcTokenBuilder.buildTokenWithUid(
    appId, appCertificate, channel, uid, agora.RtcRole.PUBLISHER, seconds, seconds,
  );
  if (!token) throw new Error("Agora token generation failed.");

  response.json({ appId, channel, uid, token, expiresInSeconds: seconds, authorizedUntil });
};

function listIncomingVoiceCalls(calleeId: string, includeVideo: boolean) {
  return prisma.voiceCall.findMany({
    where: {
      calleeId,
      media: includeVideo ? undefined : "VOICE",
      caller: { NOT: { creatorProfile: { isActive: true } } },
      status: "RINGING",
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { caller: { select: { displayName: true, avatarUrl: true } } },
  });
}
