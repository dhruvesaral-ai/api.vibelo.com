import "dotenv/config";
import { defineConfig } from "prisma/config";

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

const isProduction = process.env.NODE_ENV === "production";
const databaseUrl = isProduction
  ? firstNonEmpty(
      process.env.DATABASE_POSTGRES_URL,
      process.env.DATABASE_PRISMA_DATABASE_URL,
      process.env.DATABASE_URL,
      process.env.DATABASE_URL_POOLED,
    )
  : firstNonEmpty(
      process.env.DATABASE_LOCAL_URL,
      process.env.DATABASE_URL,
      process.env.DATABASE_POSTGRES_URL,
      process.env.DATABASE_PRISMA_DATABASE_URL,
      process.env.DATABASE_URL_POOLED,
    );

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: databaseUrl },
});
