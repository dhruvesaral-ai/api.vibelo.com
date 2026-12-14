import type { RequestHandler } from "express";
import { prisma } from "../../shared/prisma.js";
import { CreatorEnquiryStatus, Prisma } from "../../generated/prisma/client.js";
import { id, operationErrors } from "../../shared/enquiry-support.js";

function ageInYears(birthDate: Date | null, today: Date) {
  if (!birthDate) return null;
  const birthdayPassed =
    today.getUTCMonth() > birthDate.getUTCMonth() ||
    (today.getUTCMonth() === birthDate.getUTCMonth() && today.getUTCDate() >= birthDate.getUTCDate());
  return today.getUTCFullYear() - birthDate.getUTCFullYear() - (birthdayPassed ? 0 : 1);
}

export const listDiscoveryCreators: RequestHandler = async (request, response) => {
  if (await prisma.creatorProfile.findUnique({
    where: { userId: response.locals.userId, isActive: true }, select: { userId: true },
  })) return void response.status(403).json({ error: "Creator accounts cannot browse creators." });
  const requested = request.query.creatorId;
  let requestedId: string | undefined;
  if (requested !== undefined) {
    try {
      requestedId = id(requested);
    } catch (error) {
      operationErrors(error, request, response, () => {});
      return;
    }
  }
  const query = {
    where: {
      isActive: true,
      mediaReady: true,
      user: { id: { not: response.locals.userId, equals: requestedId }, onboardingCompletedAt: { not: null } },
    },
    select: {
      createdAt: true,
      isOnline: true,
      user: {
        select: {
          id: true, displayName: true, dateOfBirth: true, avatarUrl: true,
          shortBio: true, languages: true, vibe: true,
          creatorEnquiry: { select: { status: true } },
        },
      },
    },
    orderBy: [{ isOnline: "desc" }, { createdAt: "desc" }, { userId: "desc" }],
    take: 100,
  } satisfies Prisma.CreatorProfileFindManyArgs;
  const profiles = await prisma.creatorProfile.findMany({
    ...query, select: { ...query.select, photoUrls: true, voiceSampleUrl: true },
  }).catch(async error => {
    // Keep the directory available while the media migration is being rolled out.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2022") throw error;
    const existing = await prisma.creatorProfile.findMany(query);
    return existing.map(profile => ({ ...profile, photoUrls: [] as string[], voiceSampleUrl: null }));
  });
  const today = new Date();

  response.json({
    creators: profiles.map(({ user: { dateOfBirth, creatorEnquiry, ...user }, createdAt, ...profile }) => ({
      ...user,
      ...profile,
      isVerified: creatorEnquiry?.status === CreatorEnquiryStatus.VERIFIED,
      age: ageInYears(dateOfBirth, today),
      creatorSince: createdAt,
    })),
  });
};
