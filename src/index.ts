import express from "express";
import { createServer } from "node:http";
import { config } from "./config.js";
import { getHealth, getReadiness } from "./controllers/health.controller.js";
import { apiGroups, chatSocketExample } from "./docs/api.js";
import { prisma } from "./models/prisma.js";
import { attachChatSockets } from "./realtime/chat.js";
import { createChatRoutes } from "./routes/chat.routes.js";
import { accountRoutes } from "./routes/account.routes.js";
import { adminRoutes, creatorEnquiryRoutes } from "./routes/admin.routes.js";
import { pricingRoutes } from "./routes/pricing.routes.js";
import { voiceCallRoutes } from "./routes/voice-call.routes.js";

const app = express();
const server = createServer(app);
const { io, publishMessage } = attachChatSockets(server);

app.disable("x-powered-by");
app.use(express.json());
app.get("/", (_request, response) => response.json({ service: "Vibelo API", docs: "/docs" }));
app.get("/docs", (_request, response) => response.json({ apiGroups, chatSocketExample }));
app.get("/health", getHealth);
app.get("/ready", getReadiness);
app.use(pricingRoutes);
app.use("/api/voice-calls", voiceCallRoutes);
app.use("/api/chats", createChatRoutes(publishMessage));
app.use(["/api/admin", "/api/creator-enquiries"], (request, response, next) => {
  const origin = request.get("origin");
  response.vary("Origin");
  if (origin && origin === process.env.WEB_APP_ORIGIN?.trim()) {
    response.set("Access-Control-Allow-Origin", origin);
    response.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    response.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (request.method === "OPTIONS") {
      response.status(204).end();
      return;
    }
  }
  next();
});
app.use("/api/creator-enquiries", creatorEnquiryRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", accountRoutes);

server.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
});

function shutdown(): void {
  void io.close(async (error) => {
    try {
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
