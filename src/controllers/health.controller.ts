import type { Request, Response } from "express";
import { prisma } from "../models/prisma.js";

export function getHealth(_request: Request, response: Response): void {
  response.json({ status: "ok" });
}

export async function getReadiness(_request: Request, response: Response): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.json({ status: "ready" });
  } catch {
    response.status(503).json({ status: "unavailable" });
  }
}
