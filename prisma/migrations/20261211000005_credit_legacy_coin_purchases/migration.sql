-- Purchases credited by the previous checkout never incremented User.coinBalance.
UPDATE "User" AS account
SET "coinBalance" = account."coinBalance" + purchases.total
FROM (
  SELECT "userId", SUM("coinAmount") AS total
  FROM "CoinPurchase"
  WHERE "creditedAt" IS NOT NULL
  GROUP BY "userId"
) AS purchases
WHERE account.id = purchases."userId";
