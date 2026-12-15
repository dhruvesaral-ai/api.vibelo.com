import type { RequestHandler } from "express";
import { CreatorEnquiryStatus, Gender, OnboardingStep, Prisma, UserRole } from "../../generated/prisma/client.js";
import { prisma } from "../../shared/prisma.js";
import { adultBirthDate } from "../../shared/onboarding.js";
import { creatorPhone } from "../../shared/creator-phone.js";
import { choice, enquiryFields, id, InputError, record, string } from "../../shared/enquiry-support.js";

const pageSize = 30;
function page(after: unknown) {
  return { take: pageSize + 1, ...(after === undefined ? {} : { cursor: { id: id(after) }, skip: 1 }) };
}

function result<T extends { id: string }>(rows: T[]) {
  const items = rows.slice(0, pageSize);
  return { items, nextCursor: rows.length > pageSize ? items[pageSize - 1].id : null };
}

export const listEnquiries: RequestHandler = async (request, response) => {
  const status = request.query.status === undefined
    ? undefined
    : choice(request.query.status, Object.values(CreatorEnquiryStatus), "status");
  response.json(result(await prisma.creatorEnquiry.findMany({
    ...page(request.query.after), where: { status }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })));
};

export const getEnquiry: RequestHandler<{ id: string }> = async (request, response) => {
  const enquiry = await prisma.creatorEnquiry.findUniqueOrThrow({ where: { id: id(request.params.id) } });
  response.json({ enquiry });
};

export const updateEnquiry: RequestHandler<{ id: string }> = async (request, response) => {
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
};

export const deleteEnquiry: RequestHandler<{ id: string }> = async (request, response) => {
  await prisma.creatorEnquiry.delete({ where: { id: id(request.params.id) } });
  response.status(204).end();
};

const adminUserSelect = {
  id: true, role: true, displayName: true, dateOfBirth: true, gender: true, avatarUrl: true, vibe: true,
  city: true, shortBio: true, languages: true,
  onboardingCompletedAt: true, createdAt: true,
  creatorProfile: { select: { isActive: true, isOnline: true, loginPhone: true, mediaReady: true } },
  creatorEnquiry: { select: { id: true } },
  identities: { select: { provider: true } },
} satisfies Prisma.UserSelect;

export const listUsers: RequestHandler = async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 100) : "";
  const where: Prisma.UserWhereInput = query
    ? /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(query)
      ? { id: query }
      : { displayName: { contains: query, mode: "insensitive" } }
    : {};
  response.json(result(await prisma.user.findMany({
    ...page(request.query.after), where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: adminUserSelect,
  })));
};

export const getUser: RequestHandler<{ id: string }> = async (request, response) => {
  const { creatorProfile, ...user } = await prisma.user.findUniqueOrThrow({
    where: { id: id(request.params.id) },
    select: {
      ...adminUserSelect,
      creatorProfile: {
        select: {
          ...adminUserSelect.creatorProfile.select,
          upiId: true, bankAccountHolder: true, bankAccountNumber: true, bankIfsc: true, bankName: true,
        },
      },
    },
  });
  response.json({
    user: {
      ...user,
      creatorProfile: creatorProfile && {
        isActive: creatorProfile.isActive,
        isOnline: creatorProfile.isOnline,
        loginPhone: creatorProfile.loginPhone,
        mediaReady: creatorProfile.mediaReady,
        payoutFields: {
          upiId: Boolean(creatorProfile.upiId),
          bankAccountHolder: Boolean(creatorProfile.bankAccountHolder),
          bankAccountNumber: Boolean(creatorProfile.bankAccountNumber),
          bankIfsc: Boolean(creatorProfile.bankIfsc),
          bankName: Boolean(creatorProfile.bankName),
        },
      },
    },
  });
};

const onboardingProgress = {
  id: true, displayName: true, gender: true, dateOfBirth: true, languages: true, onboardingCompletedAt: true,
} satisfies Prisma.UserSelect;

function userFields(body: Record<string, unknown>, creating: boolean) {
  const data: Pick<Prisma.UserUncheckedCreateInput, "displayName" | "gender" | "dateOfBirth" | "vibe" | "avatarUrl" | "role" | "city" | "shortBio" | "languages"> = {};
  if (body.displayName !== undefined || creating) data.displayName = string(body.displayName, "a display name", 100);
  if (body.role !== undefined) data.role = choice(body.role, Object.values(UserRole), "user role");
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
  if (body.city !== undefined) data.city = body.city === null ? null : string(body.city, "a city", 120);
  if (body.shortBio !== undefined) data.shortBio = body.shortBio === null ? null : string(body.shortBio, "a short bio", 300);
  if (body.languages !== undefined) {
    if (!Array.isArray(body.languages) || body.languages.length > 12) {
      throw new InputError("Enter up to 12 languages.");
    }
    data.languages = [...new Set(body.languages.map(language => string(language, "a language", 40)))];
  }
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
    const loginPhone = body.creatorPhone === undefined ? undefined
      : body.creatorPhone === null ? null : creatorPhone(body.creatorPhone);
    if (body.creatorPhone != null && !loginPhone) throw new InputError("Enter a valid 10-digit Indian creator number.");
    if (body.creatorPhone !== undefined && creatorEnabled !== true) throw new InputError("Enable creator access to set a login number.");
    const isOnline = body.isOnline;
    if (isOnline !== undefined && typeof isOnline !== "boolean") {
      throw new InputError("Online status must be a boolean.");
    }
    if (isOnline !== undefined && typeof creatorEnabled !== "boolean") {
      throw new InputError("Provide creator access when updating online status.");
    }
    if (isOnline === true && creatorEnabled === false) {
      throw new InputError("Enable creator access before marking this profile online.");
    }
    const googleSubject = body.googleSubject === undefined ? undefined : string(body.googleSubject, "the Google subject", 255);
    if (googleSubject && !/^\d{1,255}$/.test(googleSubject)) throw new InputError("Enter the numeric Google subject ID.");
    if (enquiryId && creatorEnabled !== true) throw new InputError("Enable creator access to link an enquiry.");

    const user = await prisma.$transaction(async db => {
      const now = new Date();
      const account = userId
        ? await db.user.update({ where: { id: userId }, data: { ...data, updatedAt: now }, select: onboardingProgress })
        : await db.user.create({ data, select: onboardingProgress });

      if (!account.onboardingCompletedAt && account.displayName?.trim() && account.gender &&
          account.dateOfBirth && account.languages.some(language => language.trim())) {
        const birthDate = account.dateOfBirth.toISOString().slice(0, 10);
        if (birthDate >= "1900-01-01" && adultBirthDate(birthDate, now)) {
          await db.user.update({
            where: { id: account.id },
            data: { onboardingStep: OnboardingStep.Complete, onboardingCompletedAt: now },
            select: { id: true },
          });
        }
      }

      if (googleSubject) {
        const existing = await db.authIdentity.findFirst({ where: { userId: account.id, provider: "GOOGLE" } });
        if (existing && existing.providerSubject !== googleSubject) throw new InputError("This user already has a Google sign-in.", 409);
        if (!existing) await db.authIdentity.create({
          data: { userId: account.id, provider: "GOOGLE", providerSubject: googleSubject },
        });
      }
      if (creatorEnabled === true) {
        const before = await db.creatorProfile.findUnique({ where: { userId: account.id } });
        if (isOnline === true && !before?.mediaReady) {
          throw new InputError("Add at least two photos and a voice intro before going online.", 409);
        }
        if (loginPhone && await db.creatorProfile.findFirst({
          where: { loginPhone, userId: { not: account.id } }, select: { userId: true },
        })) throw new InputError("That phone number is already used by another creator.", 409);
        await db.creatorProfile.upsert({
          where: { userId: account.id },
          create: { userId: account.id, isActive: true, loginPhone, ...(isOnline === undefined ? {} : { isOnline }) },
          update: { isActive: true, loginPhone, ...(isOnline === undefined ? {} : { isOnline }) },
          select: { userId: true },
        });
        if (before?.loginPhone && loginPhone !== undefined && loginPhone !== before.loginPhone) {
          await db.authSession.updateMany({ where: { userId: account.id, revokedAt: null }, data: { revokedAt: now } });
        }
      } else if (creatorEnabled === false && !creating) {
        const disabled = await db.creatorProfile.updateMany({ where: { userId: account.id, isActive: true }, data: { isActive: false, isOnline: false } });
        if (disabled.count) {
          await db.authSession.updateMany({ where: { userId: account.id, revokedAt: null }, data: { revokedAt: now } });
        }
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

export const createUser = saveUser(true);
export const updateUser = saveUser(false);

const creatorListSelect = {
  id: true, displayName: true, onboardingCompletedAt: true,
  creatorProfile: { select: { loginPhone: true, isActive: true, isOnline: true } },
} satisfies Prisma.UserSelect;

export const listCreators: RequestHandler = async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim() : "";
  response.json(result(await prisma.user.findMany({
    ...page(request.query.after),
    where: {
      creatorProfile: { isNot: null },
      ...(query && { OR: [
        { displayName: { contains: query, mode: "insensitive" } },
        { creatorProfile: { loginPhone: { contains: query } } },
      ] }),
    },
    select: creatorListSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })));
};

export const saveCreatorLogin: RequestHandler = async (request, response) => {
  const body = record(request.body);
  const loginPhone = creatorPhone(body.phone);
  if (!loginPhone) throw new InputError("Enter a valid 10-digit Indian creator number.");
  const userId = request.params.id === undefined ? undefined : id(request.params.id);
  const enquiryId = body.enquiryId === undefined ? undefined : id(body.enquiryId);

  let user;
  try {
    user = await prisma.$transaction(async db => {
      let previousPhone: string | null | undefined;
      if (userId) {
        const user = await db.user.findUnique({
          where: { id: userId }, select: { role: true, creatorProfile: { select: { loginPhone: true } } },
        });
        if (user?.role !== "user" || (!user.creatorProfile && !enquiryId)) {
          throw new InputError("Creator account not found.", 404);
        }
        previousPhone = user.creatorProfile?.loginPhone;
      }
      const creatorId = userId ?? (await db.user.create({ data: {}, select: { id: true } })).id;
      await db.creatorProfile.upsert({
        where: { userId: creatorId },
        create: { userId: creatorId, loginPhone, isActive: true },
        update: { loginPhone },
      });
      if (userId && previousPhone !== loginPhone) {
        await db.authSession.updateMany({
          where: { userId, revokedAt: null }, data: { revokedAt: new Date() },
        });
      }
      if (enquiryId) {
        const linked = await db.creatorEnquiry.updateMany({
          where: { id: enquiryId, status: "VERIFIED", OR: [{ userId: null }, { userId: creatorId }] },
          data: { userId: creatorId },
        });
        if (!linked.count) throw new InputError("Choose an unlinked, verified enquiry.", 409);
      }
      return db.user.findUniqueOrThrow({ where: { id: creatorId }, select: creatorListSelect });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new InputError("That number is already assigned to a creator.", 409);
    }
    throw error;
  }
  response.status(userId ? 200 : 201).json({ user });
};
