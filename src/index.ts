import express from "express";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { getHealth, getReadiness } from "./controllers/health.controller.js";
import { apiGroups, chatSocketExample } from "./docs/api.js";
import { prisma } from "./models/prisma.js";
import { attachChatSockets } from "./realtime/chat.js";
import { createChatRoutes } from "./routes/chat.routes.js";
import { accountRoutes } from "./routes/account.routes.js";
import { pricingRoutes } from "./routes/pricing.routes.js";
import { voiceCallRoutes } from "./routes/voice-call.routes.js";

const app = express();
const server = createServer(app);
const { io, publishMessage } = attachChatSockets(server);

app.disable("x-powered-by");
app.set("view engine", "ejs");
app.set("views", fileURLToPath(new URL("../src/views/", import.meta.url)));
app.use("/assets", express.static(fileURLToPath(new URL("../src/public/", import.meta.url))));
app.use(express.json());
app.get("/", (_request, response) => response.render("home"));
app.get("/docs", (_request, response) => response.render("docs", { apiGroups, chatSocketExample }));
app.get("/health", getHealth);
app.get("/ready", getReadiness);
app.use(pricingRoutes);
app.use("/api/voice-calls", voiceCallRoutes);
app.use("/api/chats", createChatRoutes(publishMessage));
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
