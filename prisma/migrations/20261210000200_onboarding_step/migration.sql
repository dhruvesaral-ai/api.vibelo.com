CREATE TYPE "OnboardingStep" AS ENUM ('Location', 'Gender', 'DateOfBirth', 'Name', 'ProfilePicture', 'Languages', 'Complete');

ALTER TABLE "User" ADD COLUMN "onboardingStep" "OnboardingStep" NOT NULL DEFAULT 'Location';
