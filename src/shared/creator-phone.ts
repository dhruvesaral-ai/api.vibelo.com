export function creatorPhone(value: unknown) {
  if (typeof value !== "string" || !/^(?:\+91)?[6-9]\d{9}$/.test(value.trim())) return null;
  return "+91" + value.trim().slice(-10);
}
