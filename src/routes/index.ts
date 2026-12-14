import { json, type Express } from "express";
import { adminRoutes } from "../admin/routes/index.js";
import { accountRoutes } from "../user/routes/account.routes.js";
import { createChatRoutes } from "../user/routes/chat.routes.js";
import { creatorEnquiryRoutes } from "../user/routes/creator-enquiry.routes.js";
import { createVoiceCallRoutes } from "../user/routes/voice-call.routes.js";
import { pricingRoutes } from "../user/routes/pricing.routes.js";
import { walletRoutes } from "../user/routes/wallet.routes.js";

export function mountApiRoutes(app: Express, publishMessage: Parameters<typeof createChatRoutes>[0], notifyVoiceInvite: Parameters<typeof createVoiceCallRoutes>[0]): void {
  app.all("/api/creator-enquiries", (request, response, next) => {
    if (request.method === "POST" || request.method === "OPTIONS") {
      response.set("Access-Control-Allow-Origin", "*");
    }
    if (request.method === "OPTIONS") {
      response.set("Access-Control-Allow-Methods", "POST");
      response.set("Access-Control-Allow-Headers", "Content-Type");
      response.status(204).end();
      return;
    }
    next();
  });
  app.use("/api/admin", (request, response, next) => {
    response.set("Access-Control-Allow-Origin", "*");
    if (request.method === "OPTIONS") {
      response.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE");
      response.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      response.status(204).end();
      return;
    }
    next();
  });
  app.use(json());
  app.get("/api/auth/config", (_request, response, next) => {
    response.set("Access-Control-Allow-Origin", "*");
    next();
  });
  app.use(pricingRoutes);
  app.use("/api/wallet", walletRoutes);
  app.use("/api/voice-calls", createVoiceCallRoutes(notifyVoiceInvite));
  app.use("/api/chats", createChatRoutes(publishMessage));
  app.use("/api/creator-enquiries", creatorEnquiryRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api", accountRoutes);
}
