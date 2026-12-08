import { cert, getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { config } from "../config.js";
import { prisma } from "../models/prisma.js";

const STALE_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

let cachedApp: App | null | undefined;

function getFirebaseApp(): App | null {
  if (cachedApp !== undefined) return cachedApp;
  if (!config.firebase) {
    cachedApp = null;
    return null;
  }
  cachedApp = getApps().length
    ? getApp()
    : initializeApp({
        credential: cert({
          projectId: config.firebase.projectId,
          clientEmail: config.firebase.clientEmail,
          privateKey: config.firebase.privateKey,
        }),
      });
  return cachedApp;
}

export type PushPayload = {
  title: string;
  body: string;
  data: Record<string, string>;
  channelId?: string;
  collapseKey?: string;
};

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  const app = getFirebaseApp();
  if (!app) return;

  const devices = await prisma.pushToken.findMany({
    where: { userId },
    select: { id: true, token: true },
  });
  if (!devices.length) return;

  const channelId = payload.channelId ?? "messages";
  const result = await getMessaging(app).sendEachForMulticast({
    tokens: devices.map(device => device.token),
    notification: {
      title: payload.title,
      body: payload.body,
    },
    data: payload.data,
    android: {
      priority: "high",
      collapseKey: payload.collapseKey,
      notification: {
        channelId,
        tag: payload.collapseKey,
      },
    },
    apns: {
      headers: payload.collapseKey ? { "apns-collapse-id": payload.collapseKey } : undefined,
      payload: {
        aps: {
          sound: "default",
          threadId: payload.collapseKey,
        },
      },
    },
  });

  const staleIds: string[] = [];
  result.responses.forEach((entry, index) => {
    const code = entry.error?.code;
    if (!entry.success && code && STALE_TOKEN_CODES.has(code)) {
      staleIds.push(devices[index].id);
    }
  });

  if (staleIds.length) {
    await prisma.pushToken.deleteMany({ where: { id: { in: staleIds } } });
  }
}
