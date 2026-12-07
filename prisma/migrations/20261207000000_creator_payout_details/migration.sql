-- AlterTable
ALTER TABLE "CreatorProfile" DROP COLUMN "tagline",
ADD COLUMN "bankAccountHolder" TEXT,
ADD COLUMN "bankAccountNumber" TEXT,
ADD COLUMN "bankIfsc" TEXT,
ADD COLUMN "bankName" TEXT,
ADD COLUMN "upiId" TEXT;
