BEGIN;

-- CreateEnum
CREATE TYPE "PricingProduct" AS ENUM ('CHAT', 'VOICE', 'VIDEO', 'PHOTO_PACK');

-- CreateTable
CREATE TABLE "PricingOffer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "product" "PricingProduct" NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "amountPaise" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "creatorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricingOffer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PricingOffer_amount_check" CHECK ("amountPaise" >= 0),
    CONSTRAINT "PricingOffer_product_quantity_check" CHECK (
        ("product" = 'PHOTO_PACK' AND "creatorId" IS NULL AND "quantity" > 0)
        OR ("product" <> 'PHOTO_PACK' AND "quantity" = 1)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "PricingOffer_creatorId_product_quantity_key" ON "PricingOffer"("creatorId", "product", "quantity");

CREATE UNIQUE INDEX "PricingOffer_platform_product_quantity_key"
    ON "PricingOffer"("product", "quantity") WHERE "creatorId" IS NULL;

-- AddForeignKey
ALTER TABLE "PricingOffer" ADD CONSTRAINT "PricingOffer_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "CreatorProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve the existing creator rates before removing the old column.
INSERT INTO "PricingOffer" ("product", "amountPaise", "creatorId", "updatedAt")
SELECT 'CHAT', "hourlyChatRatePaise", "userId", CURRENT_TIMESTAMP
FROM "CreatorProfile"
WHERE "hourlyChatRatePaise" IS NOT NULL;

ALTER TABLE "CreatorProfile" DROP COLUMN "hourlyChatRatePaise";

-- Starter prices from the mobile catalog.
INSERT INTO "PricingOffer" ("product", "quantity", "amountPaise", "updatedAt") VALUES
    ('CHAT', 1, 4900, CURRENT_TIMESTAMP),
    ('VOICE', 1, 600, CURRENT_TIMESTAMP),
    ('VIDEO', 1, 1200, CURRENT_TIMESTAMP),
    ('PHOTO_PACK', 3, 2900, CURRENT_TIMESTAMP),
    ('PHOTO_PACK', 6, 4900, CURRENT_TIMESTAMP),
    ('PHOTO_PACK', 9, 6900, CURRENT_TIMESTAMP);

COMMIT;
