ALTER TABLE "CreatorProfile"
  ADD COLUMN "photoUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "voiceSampleUrl" TEXT,
  ADD CONSTRAINT "CreatorProfile_photo_limit" CHECK (cardinality("photoUrls") <= 5);
