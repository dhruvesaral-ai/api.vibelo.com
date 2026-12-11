ALTER TABLE "VoiceCall"
  ADD COLUMN "rateCoins" INTEGER,
  ADD COLUMN "reservedCoins" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "chargedMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "connectedAt" TIMESTAMP(3),
  ADD COLUMN "paidThroughAt" TIMESTAMP(3),
  ADD COLUMN "billingDueAt" TIMESTAMP(3),
  ADD COLUMN "callerSeenAt" TIMESTAMP(3),
  ADD COLUMN "calleeSeenAt" TIMESTAMP(3),
  ADD COLUMN "endReason" TEXT;

CREATE INDEX "VoiceCall_billingDueAt_idx" ON "VoiceCall"("billingDueAt");

CREATE TABLE "CallMinuteCharge" (
  "callId" UUID NOT NULL REFERENCES "VoiceCall"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "minute" INTEGER NOT NULL,
  "coins" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("callId", "minute")
);
