import type { ErrorRequestHandler } from "express";
import { CreatorEnquirySlot, CreatorEnquiryStatus, Gender, Prisma } from "../generated/prisma/client.js";

export class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value)) throw new InputError("Provide a JSON object.");
  return value as Record<string, unknown>;
}

export function string(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new InputError(`Provide ${label} (up to ${max} characters).`);
  }
  return value.trim();
}

export function choice<T extends string>(value: unknown, values: T[], label: string): T {
  const match = values.find(option => option === value);
  if (!match) throw new InputError(`Select a valid ${label}.`);
  return match;
}

export function id(value: unknown): string {
  if (typeof value !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) {
    throw new InputError("Provide a valid ID.");
  }
  return value;
}

export function enquiryFields(body: Record<string, unknown>, required: boolean) {
  const data: Partial<Pick<Prisma.CreatorEnquiryUncheckedCreateInput, "name" | "phone" | "gender">> & { languages?: string[]; slots?: CreatorEnquirySlot[]; status?: CreatorEnquiryStatus; notes?: string | null } = {};
  if (required || body.name !== undefined) data.name = string(body.name, "a name", 100);
  if (required || body.phone !== undefined) {
    const phone = string(body.phone, "a phone number", 32).replace(/[\s()-]/g, "");
    if (!/^\+?[0-9]{8,15}$/.test(phone)) throw new InputError("Enter a phone number with 8 to 15 digits.");
    data.phone = phone.length === 10 && !phone.startsWith("+") ? `+91${phone}` : phone;
  }
  if (required || body.gender !== undefined) data.gender = choice(body.gender, Object.values(Gender), "gender");
  if (required || body.languages !== undefined) {
    if (!Array.isArray(body.languages) || body.languages.length < 1 || body.languages.length > 10) {
      throw new InputError("Enter between one and ten languages.");
    }
    data.languages = [...new Set(body.languages.map(value => string(value, "a language", 40)))];
  }
  if (required || body.slots !== undefined) {
    if (!Array.isArray(body.slots) || body.slots.length < 1 || body.slots.length > 4) {
      throw new InputError("Select at least one availability slot.");
    }
    data.slots = [...new Set(body.slots.map(value => choice(value, Object.values(CreatorEnquirySlot), "availability slot")))];
  }
  return data;
}

export const operationErrors: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof InputError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    response.status(404).json({ error: "Record not found." });
    return;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    response.status(409).json({ error: "That Google sign-in or enquiry is already linked to an account." });
    return;
  }
  console.error("Vibelo operations request failed", error instanceof Error ? error.name : "");
  response.status(503).json({ error: "The service is temporarily unavailable." });
};
