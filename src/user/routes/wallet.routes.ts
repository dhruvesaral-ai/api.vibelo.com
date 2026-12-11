import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { CoinPurchase } from "../../generated/prisma/client.js";
import { id, InputError, operationErrors, record } from "../../shared/enquiry-support.js";
import { prisma } from "../../shared/prisma.js";
import {
  razorpayRequest, razorpayCredentials, requireRazorpayCredentials, validCheckoutSignature,
} from "../../shared/razorpay.js";
import { requireSession } from "../require-session.js";

type Payment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  amount_refunded: number;
};

const orderPattern = /^order_[A-Za-z0-9]+$/;
const paymentPattern = /^pay_[A-Za-z0-9]+$/;
const openPurchaseFields = { id: true, bundleName: true, coinAmount: true, createdAt: true } as const;

async function creditCapturedPayment(purchase: CoinPurchase, payment: Payment) {
  if (!paymentPattern.test(payment.id) || payment.order_id !== purchase.razorpayOrderId ||
      payment.amount !== purchase.amountPaise || payment.currency !== purchase.currency) {
    throw new InputError("The payment does not match this order.", 400);
  }
  if (payment.status !== "captured" || payment.amount_refunded !== 0) return false;
  return prisma.$transaction(async transaction => {
    const credited = await transaction.coinPurchase.updateMany({
      where: { id: purchase.id, creditedAt: null },
      data: { creditedAt: new Date(), razorpayPaymentId: payment.id },
    });
    if (credited.count) {
      await transaction.user.update({
        where: { id: purchase.userId },
        data: { coinBalance: { increment: purchase.coinAmount } },
      });
      return true;
    }
    const existing = await transaction.coinPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
    if (existing.razorpayPaymentId !== payment.id) throw new InputError("This order already has a credited payment.", 409);
    return Boolean(existing.creditedAt);
  });
}

export const walletRoutes = Router();
walletRoutes.use(requireSession);

walletRoutes.get("/", async (_request, response) => {
  const userId: string = response.locals.userId;
  const credited = { userId, creditedAt: { not: null } };
  const [account, purchases, pending, chatDebits, chargedCalls] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { coinBalance: true } }),
    prisma.coinPurchase.findMany({
      where: credited, orderBy: { creditedAt: "desc" }, take: 100,
      select: { ...openPurchaseFields, amountPaise: true, creditedAt: true },
    }),
    prisma.coinPurchase.findMany({
      where: { userId, creditedAt: null }, orderBy: { createdAt: "desc" }, take: 10,
      select: openPurchaseFields,
    }),
    prisma.message.findMany({
      where: { senderId: userId, chargedCoins: { gt: 0 } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
      select: { id: true, chargedCoins: true, createdAt: true, hasPhoto: true },
    }),
    prisma.voiceCall.findMany({
      where: { callerId: userId, chargedMinutes: { gt: 0 }, connectedAt: { not: null } },
      orderBy: [{ connectedAt: "desc" }, { id: "desc" }], take: 100,
      select: { id: true, media: true, connectedAt: true, chargedMinutes: true, rateCoins: true },
    }),
  ]);
  const callDebits = chargedCalls.map(call => ({
    id: call.id, media: call.media, createdAt: call.connectedAt,
    chargedMinutes: call.chargedMinutes, rateCoins: call.rateCoins,
    chargedCoins: call.chargedMinutes * (call.rateCoins ?? 0),
  }));
  response.json({ balance: account.coinBalance, purchases, pending, chatDebits, callDebits, checkoutEnabled: Boolean(razorpayCredentials()) });
});

walletRoutes.post("/orders", async (request, response) => {
  const credentials = requireRazorpayCredentials();
  const subscriptionId = id(record(request.body).subscriptionId);
  const userId: string = response.locals.userId;
  const bundle = await prisma.subscription.findUnique({ where: { id: subscriptionId, isActive: true } });
  if (!bundle) throw new InputError("This coin bundle is unavailable.", 404);
  const purchaseId = randomUUID();
  const order = await razorpayRequest<{ id: string; amount: number; currency: string }>(credentials, "/orders", {
    amount: bundle.pricePaise, currency: "INR", receipt: purchaseId,
  });
  if (!orderPattern.test(order.id) || order.amount !== bundle.pricePaise || order.currency !== "INR") {
    throw new InputError("Could not create a valid checkout order.", 502);
  }
  await prisma.coinPurchase.create({
    data: {
      id: purchaseId, userId, subscriptionId, bundleName: bundle.name, coinAmount: bundle.coinAmount,
      amountPaise: order.amount, currency: order.currency, razorpayOrderId: order.id,
    },
    select: { id: true },
  });
  response.status(201).json({
    purchaseId, keyId: credentials.keyId, orderId: order.id, amountPaise: order.amount,
    currency: order.currency, coinAmount: bundle.coinAmount,
  });
});

walletRoutes.post("/orders/:id/verify", async (request, response) => {
  const credentials = requireRazorpayCredentials();
  const { paymentId, orderId, signature } = record(request.body);
  const purchase = await prisma.coinPurchase.findUniqueOrThrow({
    where: { id: id(request.params.id), userId: response.locals.userId },
  });
  if (typeof paymentId !== "string" || !paymentPattern.test(paymentId) ||
      orderId !== purchase.razorpayOrderId ||
      !validCheckoutSignature(purchase.razorpayOrderId, paymentId, signature, credentials.secret)) {
    throw new InputError("The checkout signature is invalid.");
  }
  const payment = await razorpayRequest<Payment>(credentials, `/payments/${paymentId}`);
  if (payment.id !== paymentId) throw new InputError("The payment does not match checkout.", 502);
  response.json({ credited: await creditCapturedPayment(purchase, payment) });
});

walletRoutes.post("/orders/:id/reconcile", async (request, response) => {
  const credentials = requireRazorpayCredentials();
  const purchase = await prisma.coinPurchase.findUniqueOrThrow({
    where: { id: id(request.params.id), userId: response.locals.userId },
  });
  if (purchase.creditedAt) {
    response.json({ credited: true });
    return;
  }
  const { items } = await razorpayRequest<{ items: Payment[] }>(credentials, `/orders/${purchase.razorpayOrderId}/payments`);
  const payment = items.find(item => item.status === "captured" && item.amount_refunded === 0);
  response.json({ credited: payment ? await creditCapturedPayment(purchase, payment) : false });
});

walletRoutes.use(operationErrors);
