ALTER TABLE "CreatorProfile" ADD COLUMN "loginPhone" TEXT, ADD COLUMN "mediaReady" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "CreatorProfile_loginPhone_key" ON "CreatorProfile"("loginPhone");

CREATE FUNCTION update_creator_media_readiness() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."mediaReady" := cardinality(NEW."photoUrls") >= 2 AND COALESCE(NEW."voiceSampleUrl" <> '', false);
  IF NOT NEW."mediaReady" OR NOT NEW."isActive" THEN
    NEW."isOnline" := false;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER creator_media_readiness BEFORE INSERT OR UPDATE ON "CreatorProfile"
FOR EACH ROW EXECUTE FUNCTION update_creator_media_readiness();
UPDATE "CreatorProfile" SET "mediaReady" = false;

CREATE TABLE "CreatorOtp" (
  "phone" TEXT NOT NULL PRIMARY KEY,
  "creatorUserId" UUID NOT NULL,
  "challengeId" UUID NOT NULL UNIQUE,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "sendCount" INTEGER NOT NULL DEFAULT 1,
  "windowStart" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "verifiedAt" TIMESTAMP(3),
  "delivered" BOOLEAN NOT NULL DEFAULT false
);
