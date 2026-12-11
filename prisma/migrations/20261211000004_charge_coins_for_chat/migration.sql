ALTER TABLE "User" ADD COLUMN "coinBalance" INTEGER NOT NULL DEFAULT 0
  CHECK ("coinBalance" >= 0);

ALTER TABLE "Message" ADD COLUMN "chargedCoins" INTEGER NOT NULL DEFAULT 0
  CHECK ("chargedCoins" >= 0);
