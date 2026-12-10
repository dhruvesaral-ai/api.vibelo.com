import type { RequestHandler } from "express";
import { prisma } from "../../shared/prisma.js";

function ageInYears(birthDate: Date | null, today: Date) {
  if (!birthDate) return null;
  const birthdayPassed =
    today.getUTCMonth() > birthDate.getUTCMonth() ||
    (today.getUTCMonth() === birthDate.getUTCMonth() && today.getUTCDate() >= birthDate.getUTCDate());
  return today.getUTCFullYear() - birthDate.getUTCFullYear() - (birthdayPassed ? 0 : 1);
}

export const listDiscoveryCreators: RequestHandler = async (_request, response) => {
  const profiles = await prisma.creatorProfile.findMany({
    where: {
      isActive: true,
      user: { id: { not: response.locals.userId }, onboardingCompletedAt: { not: null } },
    },
    select: {
      createdAt: true,
      user: {
        select: {
          id: true, displayName: true, dateOfBirth: true, avatarUrl: true,
          shortBio: true, languages: true, vibe: true,
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { userId: "desc" }],
    take: 100,
  });
  const today = new Date();

  response.json({
    creators: profiles.map(({ user: { dateOfBirth, ...user }, createdAt }) => ({
      ...user,
      age: ageInYears(dateOfBirth, today),
      creatorSince: createdAt,
    })),
  });
};
