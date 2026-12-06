import type { RequestHandler } from "express";
import agora from "agora-token";
import { config } from "../config.js";
import {
  changeVoiceCall,
  createVoiceCall,
  findVoiceCall,
  listIncomingVoiceCalls,
} from "../models/voice-call.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const agoraCredential = /^[0-9a-f]{32}$/i;
const tokenLifetimeSeconds = 120;

export const startVoiceCall: RequestHandler = async (request, response) => {
  const { appId, appCertificate } = config.agora;
  if (!appId || !appCertificate || !agoraCredential.test(appId) || !agoraCredential.test(appCertificate)) {
    response.status(503).json({ error: "Voice calls are unavailable." });
    return;
  }

  const callerId: string = response.locals.userId;
  const calleeId: unknown = request.body?.calleeId;
  if (typeof calleeId !== "string" || !uuid.test(calleeId) || calleeId.toLowerCase() === callerId) {
    response.status(400).json({ error: "Provide another user's ID as calleeId." });
    return;
  }

  const call = await createVoiceCall(callerId, calleeId);
  if (!call) {
    response.status(404).json({ error: "Active creator not found." });
    return;
  }
  response.status(201).json({ call });
};

export const getIncomingVoiceCalls: RequestHandler = async (_request, response) => {
  response.json({ calls: await listIncomingVoiceCalls(response.locals.userId) });
};

export const validateVoiceCallId: RequestHandler<{ id: string }> = (request, response, next) => {
  if (!uuid.test(request.params.id)) {
    response.status(400).json({ error: "Invalid call ID." });
    return;
  }
  next();
};

export const getVoiceCall: RequestHandler<{ id: string }> = async (request, response) => {
  const call = await findVoiceCall(request.params.id, response.locals.userId);
  if (!call) {
    response.status(404).json({ error: "Voice call not found." });
    return;
  }
  response.json({ call });
};

export function handleVoiceCallAction(action: "accept" | "decline" | "end"): RequestHandler<{ id: string }> {
  return async (request, response) => {
    const id = request.params.id;
    const userId: string = response.locals.userId;
    const [updated] = await changeVoiceCall(id, userId, action);
    if (updated) {
      response.json({ call: updated });
      return;
    }

    const call = await findVoiceCall(id, userId);
    if (!call) {
      response.status(404).json({ error: "Voice call not found." });
      return;
    }
    response.status(409).json({ error: "The call cannot perform this action.", call });
  };
}

export const issueVoiceCallToken: RequestHandler<{ id: string }> = async (request, response) => {
  const userId: string = response.locals.userId;
  const call = await findVoiceCall(request.params.id, userId);
  if (!call) {
    response.status(404).json({ error: "Voice call not found." });
    return;
  }

  const seconds = Math.min(tokenLifetimeSeconds, Math.floor((+call.expiresAt - Date.now()) / 1000));
  if (call.status !== "ACCEPTED" || seconds < 1) {
    response.status(409).json({ error: "The voice call is inactive." });
    return;
  }

  const { appId, appCertificate } = config.agora;
  if (!appId || !appCertificate || !agoraCredential.test(appId) || !agoraCredential.test(appCertificate)) {
    response.status(503).json({ error: "Voice calls are unavailable." });
    return;
  }

  const channel = `voice-${call.id}`;
  const uid = call.callerId === userId ? 1 : 2;
  const token = agora.RtcTokenBuilder.buildTokenWithUid(
    appId, appCertificate, channel, uid, agora.RtcRole.PUBLISHER, seconds, seconds,
  );
  if (!token) throw new Error("Agora token generation failed.");

  response.json({ appId, channel, uid, token, expiresInSeconds: seconds });
};
