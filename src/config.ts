import "dotenv/config";

const port = Number(process.env.PORT ?? "3000");
const databaseUrl = process.env.DATABASE_URL?.trim();

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

if (!databaseUrl) {
  throw new Error("Set DATABASE_URL to your PostgreSQL connection string.");
}

export const config = {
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
};
