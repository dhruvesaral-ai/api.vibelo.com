CREATE TABLE "CoinPurchase" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "subscriptionId" UUID NOT NULL REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "bundleName" TEXT NOT NULL,
    "coinAmount" INTEGER NOT NULL CHECK ("coinAmount" > 0),
    "amountPaise" INTEGER NOT NULL CHECK ("amountPaise" > 0),
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "razorpayOrderId" TEXT NOT NULL,
    "razorpayPaymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creditedAt" TIMESTAMP(3),
    CONSTRAINT "CoinPurchase_payment_credit_pair" CHECK (
      ("razorpayPaymentId" IS NULL) = ("creditedAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "CoinPurchase_razorpayOrderId_key" ON "CoinPurchase"("razorpayOrderId");
CREATE UNIQUE INDEX "CoinPurchase_razorpayPaymentId_key" ON "CoinPurchase"("razorpayPaymentId");
CREATE INDEX "CoinPurchase_userId_creditedAt_idx" ON "CoinPurchase"("userId", "creditedAt");
