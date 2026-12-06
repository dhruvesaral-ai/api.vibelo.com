BEGIN;

-- CreateEnum
CREATE TYPE "VoiceCallStatus" AS ENUM ('RINGING', 'ACCEPTED', 'DECLINED', 'ENDED');

-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN     "accessExpiresAt" TIMESTAMP(3),
ADD COLUMN     "accessTokenHash" TEXT;

-- CreateTable
CREATE TABLE "VoiceCall" (
    "id" UUID NOT NULL,
    "callerId" UUID NOT NULL,
    "calleeId" UUID NOT NULL,
    "status" "VoiceCallStatus" NOT NULL DEFAULT 'RINGING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "VoiceCall_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VoiceCall_distinct_participants_check" CHECK ("callerId" <> "calleeId")
);

-- CreateIndex
CREATE INDEX "VoiceCall_calleeId_status_expiresAt_idx" ON "VoiceCall"("calleeId", "status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_accessTokenHash_key" ON "AuthSession"("accessTokenHash");

-- AddForeignKey
ALTER TABLE "VoiceCall" ADD CONSTRAINT "VoiceCall_callerId_fkey" FOREIGN KEY ("callerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCall" ADD CONSTRAINT "VoiceCall_calleeId_fkey" FOREIGN KEY ("calleeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
