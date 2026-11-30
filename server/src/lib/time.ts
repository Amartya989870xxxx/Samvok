export const nowIso = (): string => new Date().toISOString();

/** Start of "today" in the shop's time zone, as a UTC ISO string comparable with stored timestamps. */
export function startOfTodayIso(utcOffsetMinutes: number, now = new Date()): string {
  const local = new Date(now.getTime() + utcOffsetMinutes * 60_000);
  const midnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(midnightLocal - utcOffsetMinutes * 60_000).toISOString();
}
