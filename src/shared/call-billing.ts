import type { CallMedia, Prisma, VoiceCall } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

const minuteMs = 60_000;
const setupMs = 35_000;
const maxCallMs = 60 * minuteMs;
const reserveAheadMs = 12_000;
const presenceMs = 10_000;

type CallEvent =
  | { type: "read" }
  | { type: "accept" | "decline" | "end"; userId: string }
  | { type: "presence"; userId: string; connected: boolean };

export function callAccessUntil(call: VoiceCall): Date {
  if (!call.paidThroughAt) return call.expiresAt;
  const authorizedUntil = +call.paidThroughAt + (call.reservedCoins ? minuteMs : 0);
  return new Date(Math.min(authorizedUntil, +call.expiresAt));
}

async function reserve(tx: Prisma.TransactionClient, callerId: string, coins: number) {
  const result = await tx.user.updateMany({
    where: { id: callerId, coinBalance: { gte: coins } },
    data: { coinBalance: { decrement: coins } },
  });
  return result.count === 1;
}

export function createPrepaidCall(callerId: string, calleeId: string, media: CallMedia) {
  return prisma.$transaction(async tx => {
    if (await tx.creatorProfile.findUnique({
      where: { userId: callerId, isActive: true }, select: { userId: true },
    })) return { error: "creator_cannot_call" } as const;
    const creator = await tx.creatorProfile.findUnique({
      where: { userId: calleeId, isActive: true, mediaReady: true, isOnline: true,
        user: { onboardingCompletedAt: { not: null } } },
      select: { userId: true },
    });
    if (!creator) return { error: "creator_unavailable" } as const;
    const plan = await tx.plan.findFirst({ where: { isActive: true } });
    const rate = media === "VIDEO" ? plan?.videoCoinsPerMinute : plan?.voiceCoinsPerMinute;
    if (!rate || rate < 1) return { error: "rate_unavailable" } as const;
    if (!await reserve(tx, callerId, rate)) return { error: "insufficient_balance" } as const;
    const expiresAt = new Date(Date.now() + minuteMs);
    const call = await tx.voiceCall.create({
      data: { callerId, calleeId, media, expiresAt, rateCoins: rate, reservedCoins: rate, billingDueAt: expiresAt },
    });
    return { call };
  });
}

async function finish(
  tx: Prisma.TransactionClient, call: VoiceCall, at: Date, reason: string,
  status: "ENDED" | "DECLINED" = "ENDED",
) {
  if (call.reservedCoins) {
    await tx.user.update({
      where: { id: call.callerId },
      data: { coinBalance: { increment: call.reservedCoins } },
    });
  }
  return tx.voiceCall.update({
    where: { id: call.id },
    data: { status, endedAt: at, endReason: reason, reservedCoins: 0, billingDueAt: null },
  });
}

async function capture(tx: Prisma.TransactionClient, call: VoiceCall, startsAt: Date) {
  const minute = call.chargedMinutes + 1;
  const paidThroughAt = new Date(+startsAt + minuteMs);
  await tx.callMinuteCharge.create({
    data: { callId: call.id, minute, coins: call.reservedCoins, createdAt: startsAt },
  });
  return tx.voiceCall.update({
    where: { id: call.id },
    data: {
      chargedMinutes: minute,
      reservedCoins: 0,
      paidThroughAt,
      billingDueAt: paidThroughAt,
      ...(!call.connectedAt ? {
        connectedAt: startsAt,
        expiresAt: new Date(+startsAt + maxCallMs),
      } : {}),
    },
  });
}

function peersPresent(call: VoiceCall, now: Date) {
  return [call.callerSeenAt, call.calleeSeenAt].every(
    seen => seen !== null && +now - +seen < presenceMs,
  );
}

export function updateCallBilling(id: string, event: CallEvent, participantId?: string) {
  return prisma.$transaction(async tx => {
    // Serialize the endpoint, cleanup worker, and both clients against one call.
    const actor = "userId" in event ? event.userId : participantId;
    const participant = actor ?? null;
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "VoiceCall" WHERE "id" = ${id}::uuid
        AND (${participant}::uuid IS NULL OR "callerId" = ${participant}::uuid OR "calleeId" = ${participant}::uuid)
      FOR UPDATE
    `;
    if (!locked) return null;
    let call = await tx.voiceCall.findUniqueOrThrow({ where: { id } });
    const now = new Date();
    let applied = false;

    if (call.status === "RINGING" || call.status === "ACCEPTED") {
      if (call.paidThroughAt && +now >= +call.paidThroughAt && call.reservedCoins) {
        call = await capture(tx, call, call.paidThroughAt);
      }
      const deadline = call.paidThroughAt ?? call.expiresAt;
      if (+now >= +deadline) {
        const reason = call.status === "RINGING" ? "UNANSWERED"
          : !call.paidThroughAt ? (call.rateCoins ? "NO_CONNECTION" : "TIME_LIMIT")
          : +deadline >= +call.expiresAt ? "TIME_LIMIT"
          : peersPresent(call, now) ? "INSUFFICIENT_BALANCE" : "CONNECTION_LOST";
        call = await finish(tx, call, deadline, reason);
      }
    }

    if (event.type === "accept" && call.status === "RINGING" && event.userId === call.calleeId) {
      const expiresAt = new Date(+now + (call.rateCoins ? setupMs : maxCallMs));
      call = await tx.voiceCall.update({
        where: { id },
        data: {
          status: "ACCEPTED", acceptedAt: now, expiresAt,
          billingDueAt: call.rateCoins ? expiresAt : null,
        },
      });
      applied = true;
    } else if (event.type === "decline" && call.status === "RINGING" && event.userId === call.calleeId) {
      call = await finish(tx, call, now, "DECLINED", "DECLINED");
      applied = true;
    } else if (event.type === "end" && (
      call.status === "ACCEPTED" || (call.status === "RINGING" && event.userId === call.callerId)
    )) {
      call = await finish(tx, call, now, "HANGUP");
      applied = true;
    } else if (event.type === "presence" && call.status === "ACCEPTED" && call.rateCoins) {
      const seenAt = event.connected ? now : null;
      call = await tx.voiceCall.update({
        where: { id },
        data: event.userId === call.callerId ? { callerSeenAt: seenAt } : { calleeSeenAt: seenAt },
      });
      if (!call.connectedAt && peersPresent(call, now)) {
        call = await capture(tx, call, now);
      }
      const paidThroughAt = call.paidThroughAt;
      const rate = call.rateCoins;
      if (rate && paidThroughAt && !call.reservedCoins && +paidThroughAt < +call.expiresAt &&
          +paidThroughAt - +now <= reserveAheadMs && peersPresent(call, now) &&
          await reserve(tx, call.callerId, rate)) {
        call = await tx.voiceCall.update({ where: { id }, data: { reservedCoins: rate } });
      }
    }
    return { call, applied };
  });
}

export function startCallBillingWorker() {
  let pending: Promise<void> | undefined;
  const interval = setInterval(() => {
    if (pending) return;
    pending = (async () => {
      const due = await prisma.voiceCall.findMany({
        where: { billingDueAt: { lte: new Date() } },
        orderBy: { billingDueAt: "asc" },
        select: { id: true },
        take: 100,
      });
      for (const { id } of due) {
        await updateCallBilling(id, { type: "read" }).catch(error => {
          console.error("Call billing update failed", error instanceof Error ? error.name : "");
        });
      }
    })().catch(error => {
      console.error("Call billing sweep failed", error instanceof Error ? error.name : "");
    }).finally(() => { pending = undefined; });
  }, 1000);
  interval.unref();
  return async () => {
    clearInterval(interval);
    await pending;
  };
}
