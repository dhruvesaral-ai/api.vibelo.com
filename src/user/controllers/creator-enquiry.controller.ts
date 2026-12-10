import type { RequestHandler } from "express";
import { prisma } from "../../shared/prisma.js";
import { enquiryFields, record } from "../../shared/enquiry-support.js";

export const submitCreatorEnquiry: RequestHandler = async (request, response) => {
  const fields = enquiryFields(record(request.body), true);
  const enquiry = await prisma.creatorEnquiry.create({
    data: {
      name: fields.name!, phone: fields.phone!, gender: fields.gender!,
      languages: fields.languages!, slots: fields.slots!,
    },
    select: { id: true },
  });
  response.status(201).json({ id: enquiry.id });
};
