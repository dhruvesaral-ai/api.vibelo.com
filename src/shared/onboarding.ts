export function adultBirthDate(value: string, now = new Date()): boolean {
  const year = now.getUTCFullYear() - 18;
  const monthDay = now.toISOString().slice(5, 10);
  return value <= `${year}-${monthDay}`;
}
