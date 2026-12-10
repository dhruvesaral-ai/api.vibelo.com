CREATE TABLE "Subscription" (
    "id" UUID NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "coinAmount" INTEGER NOT NULL CHECK ("coinAmount" > 0),
    "pricePaise" INTEGER NOT NULL CHECK ("pricePaise" > 0),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Plan" (
    "id" UUID NOT NULL PRIMARY KEY,
    "voiceCoinsPerMinute" INTEGER NOT NULL CHECK ("voiceCoinsPerMinute" > 0),
    "videoCoinsPerMinute" INTEGER NOT NULL CHECK ("videoCoinsPerMinute" > 0),
    "chatCoinsPerMessage" INTEGER NOT NULL CHECK ("chatCoinsPerMessage" > 0),
    "photoCoinsPerPhoto" INTEGER NOT NULL CHECK ("photoCoinsPerPhoto" > 0),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "Plan_one_active" ON "Plan" ("isActive") WHERE "isActive";
