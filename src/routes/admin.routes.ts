import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import { CreatorEnquirySlot, CreatorEnquiryStatus, Gender, Prisma } from "../generated/prisma/client.js";
import { prisma } from "../models/prisma.js";

export const adminRoutes = Router();
export const creatorEnquiryRoutes = Router();

class InputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value)) throw new InputError("Provide a JSON object.");
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new InputError(`Provide ${label} (up to ${max} characters).`);
  }
  return value.trim();
}

function choice<T extends string>(value: unknown, values: T[], label: string): T {
  const match = values.find(option => option === value);
  if (!match) throw new InputError(`Select a valid ${label}.`);
  return match;
}

function id(value: unknown): string {
  if (typeof value !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) {
    throw new InputError("Provide a valid ID.");
  }
  return value;
}

function enquiryFields(body: Record<string, unknown>, required: boolean) {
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

creatorEnquiryRoutes.post("/", async (request, response) => {
  const fields = enquiryFields(record(request.body), true);
  const enquiry = await prisma.creatorEnquiry.create({
    data: {
      name: fields.name!, phone: fields.phone!, gender: fields.gender!,
      languages: fields.languages!, slots: fields.slots!,
    },
    select: { id: true },
  });
  response.status(201).json({ id: enquiry.id });
});

const digest = (value: string) => createHash("sha256").update(value).digest();
const adminSecret = process.env.ADMIN_ACCESS_TOKEN?.trim();
const requireAdmin: RequestHandler = (request, response, next) => {
  response.set("Cache-Control", "no-store");
  if (!adminSecret || adminSecret.length < 32) {
    response.status(503).json({ error: "Admin access is not configured." });
    return;
  }
  const token = /^Bearer (\S+)$/i.exec(request.get("authorization") ?? "")?.[1];
  if (!token || !timingSafeEqual(digest(token), digest(adminSecret))) {
    response.status(401).json({ error: "Enter a valid admin access token." });
    return;
  }
  next();
};
adminRoutes.use(requireAdmin);
adminRoutes.get("/session", (_request, response) => { response.json({ authenticated: true }); });

const pageSize = 30;
function page(after: unknown) {
  return { take: pageSize + 1, ...(after === undefined ? {} : { cursor: { id: id(after) }, skip: 1 }) };
}

function result<T extends { id: string }>(rows: T[]) {
  const items = rows.slice(0, pageSize);
  return { items, nextCursor: rows.length > pageSize ? items[pageSize - 1].id : null };
}

adminRoutes.get("/enquiries", async (request, response) => {
  const status = request.query.status === undefined
    ? undefined
    : choice(request.query.status, Object.values(CreatorEnquiryStatus), "status");
  response.json(result(await prisma.creatorEnquiry.findMany({
    ...page(request.query.after), where: { status }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })));
});

adminRoutes.get("/enquiries/:id", async (request, response) => {
  const enquiry = await prisma.creatorEnquiry.findUniqueOrThrow({ where: { id: id(request.params.id) } });
  response.json({ enquiry });
});

adminRoutes.patch("/enquiries/:id", async (request, response) => {
  const body = record(request.body);
  const data = enquiryFields(body, false);
  if (body.status !== undefined) data.status = choice(body.status, Object.values(CreatorEnquiryStatus), "status");
  if (body.notes !== undefined) data.notes = body.notes === null ? null : string(body.notes, "review notes", 2000);
  const enquiryId = id(request.params.id);
  const enquiry = await prisma.$transaction(async db => {
    const where = {
      id: enquiryId,
      ...(data.status && data.status !== "VERIFIED" ? { userId: null } : {}),
    };
    const updated = await db.creatorEnquiry.updateMany({ where, data });
    if (!updated.count) {
      await db.creatorEnquiry.findUniqueOrThrow({ where: { id: enquiryId } });
      throw new InputError("A linked enquiry must stay verified.", 409);
    }
    return db.creatorEnquiry.findUniqueOrThrow({ where: { id: enquiryId } });
  });
  response.json({ enquiry });
});

adminRoutes.delete("/enquiries/:id", async (request, response) => {
  await prisma.creatorEnquiry.delete({ where: { id: id(request.params.id) } });
  response.status(204).end();
});

const adminUserSelect = {
  id: true, displayName: true, dateOfBirth: true, gender: true, avatarUrl: true, vibe: true,
  onboardingCompletedAt: true, createdAt: true,
  creatorProfile: { select: { isActive: true } },
  creatorEnquiry: { select: { id: true } },
  identities: { select: { provider: true } },
} satisfies Prisma.UserSelect;

adminRoutes.get("/users", async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 100) : "";
  const where: Prisma.UserWhereInput = query
    ? /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(query)
      ? { id: query }
      : { displayName: { contains: query, mode: "insensitive" } }
    : {};
  response.json(result(await prisma.user.findMany({
    ...page(request.query.after), where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: adminUserSelect,
  })));
});

adminRoutes.get("/users/:id", async (request, response) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: id(request.params.id) }, select: adminUserSelect });
  response.json({ user });
});

function userFields(body: Record<string, unknown>, creating: boolean) {
  const data: Pick<Prisma.UserUncheckedCreateInput, "displayName" | "gender" | "dateOfBirth" | "vibe" | "avatarUrl"> = {};
  if (body.displayName !== undefined || creating) data.displayName = string(body.displayName, "a display name", 100);
  if (body.gender !== undefined) data.gender = body.gender === null ? null : choice(body.gender, Object.values(Gender), "gender");
  if (body.dateOfBirth !== undefined) {
    if (body.dateOfBirth === null) data.dateOfBirth = null;
    else {
      const value = body.dateOfBirth;
      const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : new Date(NaN);
      if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value || date > new Date()) {
        throw new InputError("Enter a valid date of birth.");
      }
      data.dateOfBirth = date;
    }
  }
  if (body.vibe !== undefined) data.vibe = body.vibe === null ? null : string(body.vibe, "a vibe", 100);
  if (body.avatarUrl !== undefined) {
    const avatarUrl = body.avatarUrl === null ? null : string(body.avatarUrl, "an avatar URL", 2048);
    if (avatarUrl && URL.parse(avatarUrl)?.protocol !== "https:") throw new InputError("Enter an HTTPS avatar URL.");
    data.avatarUrl = avatarUrl;
  }
  if (body.creatorEnabled !== undefined && typeof body.creatorEnabled !== "boolean") {
    throw new InputError("Creator enabled must be a boolean.");
  }
  return data;
}

function saveUser(creating: boolean): RequestHandler {
  return async (request, response) => {
    const body = record(request.body);
    const data = userFields(body, creating);
    const enquiryId = body.enquiryId === undefined ? undefined : id(body.enquiryId);
    const userId = creating ? undefined : id(request.params.id);
    const creatorEnabled = body.creatorEnabled;
    const googleSubject = body.googleSubject === undefined ? undefined : string(body.googleSubject, "the Google subject", 255);
    if (googleSubject && !/^\d{1,255}$/.test(googleSubject)) throw new InputError("Enter the numeric Google subject ID.");
    if (enquiryId && creatorEnabled !== true) throw new InputError("Enable creator access to link an enquiry.");

    const user = await prisma.$transaction(async db => {
      const account = userId
        ? await db.user.update({ where: { id: userId }, data: { ...data, updatedAt: new Date() }, select: { id: true } })
        : await db.user.create({ data: {
            displayName: data.displayName, gender: data.gender, dateOfBirth: data.dateOfBirth,
            avatarUrl: data.avatarUrl, vibe: data.vibe,
          }, select: { id: true } });

      if (googleSubject) {
        const existing = await db.authIdentity.findFirst({ where: { userId: account.id, provider: "GOOGLE" } });
        if (existing && existing.providerSubject !== googleSubject) throw new InputError("This user already has a Google sign-in.", 409);
        if (!existing) await db.authIdentity.create({
          data: { userId: account.id, provider: "GOOGLE", providerSubject: googleSubject },
        });
      }
      if (creatorEnabled === true) {
        await db.creatorProfile.upsert({
          where: { userId: account.id },
          create: { userId: account.id, isActive: true },
          update: { isActive: true },
        });
      } else if (creatorEnabled === false && !creating) {
        await db.creatorProfile.updateMany({ where: { userId: account.id }, data: { isActive: false } });
      }
      if (enquiryId) {
        const linked = await db.creatorEnquiry.updateMany({
          where: { id: enquiryId, status: "VERIFIED", OR: [{ userId: null }, { userId: account.id }] },
          data: { userId: account.id },
        });
        if (!linked.count) throw new InputError("Choose a verified enquiry that has not been linked to another user.", 409);
      }
      return db.user.findUniqueOrThrow({ where: { id: account.id }, select: adminUserSelect });
    });
    response.status(creating ? 201 : 200).json({ user });
  };
}

adminRoutes.post("/users", saveUser(true));
adminRoutes.patch("/users/:id", saveUser(false));

const errors: ErrorRequestHandler = (error, _request, response, _next) => {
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
adminRoutes.use(errors);
creatorEnquiryRoutes.use(errors);
