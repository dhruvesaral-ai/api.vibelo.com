import express from "express";
import { createServer } from "node:http";
import { config } from "./config.js";
import { getHealth, getReadiness } from "./shared/health.controller.js";
import { apiGroups, chatSocketExample } from "./docs/api.js";
import { prisma } from "./shared/prisma.js";
import { attachChatSockets } from "./realtime/chat.js";
import { mountApiRoutes } from "./routes/index.js";
import { startCallBillingWorker } from "./shared/call-billing.js";

const app = express();
const server = createServer(app);
const { io, publishMessage, notifyVoiceInvite } = attachChatSockets(server);

app.disable("x-powered-by");
app.get("/", (_request, response) => response.json({ service: "Vibelo API", docs: "/docs" }));
app.get("/docs", (_request, response) => response.json({ apiGroups, chatSocketExample }));
app.get("/health", getHealth);
app.get("/ready", getReadiness);
mountApiRoutes(app, publishMessage, notifyVoiceInvite);
const stopCallBilling = startCallBillingWorker();

server.listen({ port: config.port, host: process.env.HOST?.trim() || undefined }, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});

function shutdown(): void {
  void io.close(async (error) => {
    try {
      await stopCallBilling();
      await prisma.$disconnect();
      if (error) throw error;
    } catch (shutdownError) {
      console.error("Shutdown failed", shutdownError);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
