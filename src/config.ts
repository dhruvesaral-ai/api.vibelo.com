import "dotenv/config";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

type FirebaseServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

function parseServiceAccountObject(parsed: Record<string, unknown>): FirebaseServiceAccount | undefined {
  const projectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
  const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
  const privateKey = typeof parsed.private_key === "string" ? parsed.private_key.replace(/\\n/g, "\n").trim() : "";
  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }
  return undefined;
}

function parseFirebaseCredentials(): FirebaseServiceAccount | undefined {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const account = parseServiceAccountObject(JSON.parse(rawJson) as Record<string, unknown>);
      if (account) return account;
    } catch {
      console.warn("Invalid FIREBASE_SERVICE_ACCOUNT_JSON; push notifications disabled.");
      return undefined;
    }
  }

  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  if (serviceAccountPath) {
    try {
      const content = readFileSync(resolve(process.cwd(), serviceAccountPath), "utf8");
      const account = parseServiceAccountObject(JSON.parse(content) as Record<string, unknown>);
      if (account) return account;
    } catch {
      console.warn("Could not read FIREBASE_SERVICE_ACCOUNT_PATH; push notifications disabled.");
      return undefined;
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }
  return undefined;
}

const isProduction = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? "3000");
const databaseUrl = isProduction
  ? firstNonEmpty(
      process.env.DATABASE_URL_POOLED,
      process.env.DATABASE_POSTGRES_URL,
      process.env.DATABASE_PRISMA_DATABASE_URL,
      process.env.DATABASE_URL,
    )
  : firstNonEmpty(
      process.env.DATABASE_LOCAL_URL,
      process.env.DATABASE_URL,
      process.env.DATABASE_URL_POOLED,
      process.env.DATABASE_POSTGRES_URL,
      process.env.DATABASE_PRISMA_DATABASE_URL,
    );

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

if (!databaseUrl) {
  throw new Error(
    isProduction
      ? "Set DATABASE_URL_POOLED, DATABASE_POSTGRES_URL, DATABASE_PRISMA_DATABASE_URL, or DATABASE_URL to your PostgreSQL connection string."
      : "Set DATABASE_LOCAL_URL or DATABASE_URL to your PostgreSQL connection string.",
  );
}

export const config = {
  isProduction,
  port,
  databaseUrl,
  google: {
    webClientId: process.env.GOOGLE_WEB_CLIENT_ID?.trim() || undefined,
    iosClientId: process.env.GOOGLE_IOS_CLIENT_ID?.trim() || undefined,
  },
  agora: {
    appId: process.env.AGORA_APP_ID?.trim() || undefined,
    appCertificate: process.env.AGORA_APP_CERTIFICATE?.trim() || undefined,
  },
  firebase: parseFirebaseCredentials(),
};
