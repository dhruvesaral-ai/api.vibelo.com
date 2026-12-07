BEGIN;

-- Allow quantity > 0 for CHAT packs (e.g. 10 messages) as well as PHOTO_PACK.
ALTER TABLE "PricingOffer" DROP CONSTRAINT "PricingOffer_product_quantity_check";
ALTER TABLE "PricingOffer" ADD CONSTRAINT "PricingOffer_product_quantity_check" CHECK (
    ("product" = 'PHOTO_PACK' AND "creatorId" IS NULL AND "quantity" > 0)
    OR ("product" = 'CHAT' AND "quantity" > 0)
    OR ("product" IN ('VOICE', 'VIDEO') AND "quantity" = 1)
);

-- Set CHAT default & creator offers to 10 messages for ₹5 (500 paise).
UPDATE "PricingOffer"
SET "quantity" = 10, "amountPaise" = 500, "updatedAt" = CURRENT_TIMESTAMP
WHERE "product" = 'CHAT';

-- Switch ChatPass from 1-hour duration to user-side message quota (10 messages per conversation).
ALTER TABLE "ChatPass" DROP CONSTRAINT "ChatPass_duration_check";
ALTER TABLE "ChatPass"
    ALTER COLUMN "startsAt" SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN "expiresAt" DROP NOT NULL,
    ADD COLUMN "messageLimit" INTEGER NOT NULL DEFAULT 10,
    ADD COLUMN "messagesUsed" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "ChatPass" ADD CONSTRAINT "ChatPass_quota_check" CHECK (
    "messageLimit" > 0 AND "messagesUsed" >= 0 AND "messagesUsed" <= "messageLimit"
);

COMMIT;
