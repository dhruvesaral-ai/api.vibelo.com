import { createHmac, timingSafeEqual } from "node:crypto";
import { InputError } from "./enquiry-support.js";

export function razorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  return keyId && /^(rzp_test_|rzp_live_).+/.test(keyId) && secret ? { keyId, secret } : null;
}

type Credentials = NonNullable<ReturnType<typeof razorpayCredentials>>;

export function requireRazorpayCredentials(): Credentials {
  const credentials = razorpayCredentials();
  if (!credentials) throw new InputError("Checkout is unavailable.", 503);
  return credentials;
}

export async function razorpayRequest<T>(credentials: Credentials, path: string, body?: object) {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${credentials.keyId}:${credentials.secret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    console.error("Razorpay request failed", response.status);
    throw new InputError("Could not reach checkout. Try again shortly.", 502);
  }
  return await response.json() as T;
}

export function validCheckoutSignature(orderId: string, paymentId: string, signature: unknown, secret: string) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
