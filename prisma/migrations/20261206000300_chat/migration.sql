BEGIN;

-- CreateEnum
CREATE TYPE "ConversationKind" AS ENUM ('DIRECT', 'CREATOR');

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "kind" "ConversationKind" NOT NULL,
    "firstUserId" UUID NOT NULL,
    "secondUserId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "clientMessageId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "text" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatPass" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "paymentReference" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatPass_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Conversation_firstUserId_updatedAt_idx" ON "Conversation"("firstUserId", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_secondUserId_updatedAt_idx" ON "Conversation"("secondUserId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_kind_firstUserId_secondUserId_key" ON "Conversation"("kind", "firstUserId", "secondUserId");

-- CreateIndex
CREATE INDEX "Message_senderId_idx" ON "Message"("senderId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_senderId_clientMessageId_key" ON "Message"("conversationId", "senderId", "clientMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_sequence_key" ON "Message"("conversationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ChatPass_paymentReference_key" ON "ChatPass"("paymentReference");

-- CreateIndex
CREATE INDEX "ChatPass_conversationId_expiresAt_idx" ON "ChatPass"("conversationId", "expiresAt");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_firstUserId_fkey" FOREIGN KEY ("firstUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_secondUserId_fkey" FOREIGN KEY ("secondUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPass" ADD CONSTRAINT "ChatPass_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_participants_check"
    CHECK ("firstUserId" <> "secondUserId" AND ("kind" <> 'DIRECT' OR "firstUserId" < "secondUserId"));

ALTER TABLE "ChatPass" ADD CONSTRAINT "ChatPass_duration_check"
    CHECK ("expiresAt" = "startsAt" + INTERVAL '1 hour');

COMMIT;
