CREATE TYPE "CreatorEnquirySlot" AS ENUM ('MIDNIGHT_TO_6_AM', 'SIX_AM_TO_NOON', 'NOON_TO_6_PM', 'SIX_PM_TO_MIDNIGHT');
CREATE TYPE "CreatorEnquiryStatus" AS ENUM ('NEW', 'VERIFIED', 'REJECTED');

CREATE TABLE "CreatorEnquiry" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "gender" "Gender" NOT NULL,
    "languages" TEXT[],
    "slots" "CreatorEnquirySlot"[],
    "status" "CreatorEnquiryStatus" NOT NULL DEFAULT 'NEW',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" UUID,
    CONSTRAINT "CreatorEnquiry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CreatorEnquiry_userId_key" ON "CreatorEnquiry"("userId");
CREATE INDEX "CreatorEnquiry_status_createdAt_idx" ON "CreatorEnquiry"("status", "createdAt");
ALTER TABLE "CreatorEnquiry" ADD CONSTRAINT "CreatorEnquiry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
