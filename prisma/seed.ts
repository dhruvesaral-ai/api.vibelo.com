import { Gender, PricingProduct } from "../src/generated/prisma/client.js";
import { prisma } from "../src/models/prisma.js";
import { testAccounts } from "../src/models/test-accounts.js";

type SeedCreator = {
  id: string;
  displayName: string;
  dateOfBirth: string;
  avatarUrl: string;
  vibe: string;
  upiId: string;
  ratesPaise: Record<Exclude<PricingProduct, "PHOTO_PACK">, number>;
};

const ONBOARDED_AT = new Date("2026-12-01T10:00:00.000Z");

const CREATORS: SeedCreator[] = [
  {
    id: testAccounts.a,
    displayName: "Ananya Sharma",
    dateOfBirth: "1999-04-14",
    avatarUrl: "https://randomuser.me/api/portraits/women/44.jpg",
    vibe: "Chai, indie playlists & late-night talks",
    upiId: "ananya.sharma@okaxis",
    ratesPaise: { CHAT: 500, VOICE: 700, VIDEO: 1400 },
  },
  {
    id: testAccounts.b,
    displayName: "Kavya Nair",
    dateOfBirth: "2001-08-22",
    avatarUrl: "https://randomuser.me/api/portraits/women/65.jpg",
    vibe: "Monsoon drives, filter coffee & books",
    upiId: "kavya.nair@okicici",
    ratesPaise: { CHAT: 500, VOICE: 800, VIDEO: 1500 },
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    displayName: "Meera Iyer",
    dateOfBirth: "1998-11-05",
    avatarUrl: "https://randomuser.me/api/portraits/women/68.jpg",
    vibe: "Classical fusion, studio art & film",
    upiId: "meera.iyer@okhdfcbank",
    ratesPaise: { CHAT: 500, VOICE: 900, VIDEO: 1600 },
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    displayName: "Riya Kapoor",
    dateOfBirth: "2000-02-19",
    avatarUrl: "https://randomuser.me/api/portraits/women/75.jpg",
    vibe: "Bollywood trivia, travel & midnight snacks",
    upiId: "riya.kapoor@oksbi",
    ratesPaise: { CHAT: 500, VOICE: 1000, VIDEO: 1800 },
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    displayName: "Tara Malhotra",
    dateOfBirth: "1997-07-30",
    avatarUrl: "https://randomuser.me/api/portraits/women/79.jpg",
    vibe: "Podcasts, rooftop sunsets & deep chats",
    upiId: "tara.malhotra@ybl",
    ratesPaise: { CHAT: 500, VOICE: 1200, VIDEO: 2000 },
  },
];

async function main(): Promise<void> {
  for (const creator of CREATORS) {
    const dob = new Date(`${creator.dateOfBirth}T00:00:00.000Z`);
    await prisma.user.upsert({
      where: { id: creator.id },
      create: {
        id: creator.id,
        displayName: creator.displayName,
        dateOfBirth: dob,
        gender: Gender.WOMAN,
        avatarUrl: creator.avatarUrl,
        vibe: creator.vibe,
        onboardingCompletedAt: ONBOARDED_AT,
      },
      update: {
        displayName: creator.displayName,
        dateOfBirth: dob,
        gender: Gender.WOMAN,
        avatarUrl: creator.avatarUrl,
        vibe: creator.vibe,
        onboardingCompletedAt: ONBOARDED_AT,
      },
    });

    await prisma.creatorProfile.upsert({
      where: { userId: creator.id },
      create: {
        userId: creator.id,
        isActive: true,
        upiId: creator.upiId,
      },
      update: {
        isActive: true,
        upiId: creator.upiId,
      },
    });

    for (const product of [PricingProduct.CHAT, PricingProduct.VOICE, PricingProduct.VIDEO] as const) {
      const quantity = product === PricingProduct.CHAT ? 10 : 1;
      await prisma.pricingOffer.deleteMany({
        where: { creatorId: creator.id, product, quantity: { not: quantity } },
      });
      await prisma.pricingOffer.upsert({
        where: {
          creatorId_product_quantity: {
            creatorId: creator.id,
            product,
            quantity,
          },
        },
        create: {
          creatorId: creator.id,
          product,
          quantity,
          amountPaise: creator.ratesPaise[product],
          isActive: true,
        },
        update: {
          amountPaise: creator.ratesPaise[product],
          isActive: true,
        },
      });
    }
  }

  console.log(`Seeded ${CREATORS.length} creator accounts.`);
}

main()
  .catch((error) => {
    console.error("Failed to seed creator accounts", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
