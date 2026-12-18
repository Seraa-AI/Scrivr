/**
 * The UTC moment the given calendar parts name, as an ISO timestamp, or
 * `null` when they name none: `Date` would roll a 30 February or a month 13
 * over into a real date the file never stated. `offsetMinutes` is the
 * stated zone's offset east of UTC.
 */
export function utcInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes = 0,
): string | null {
  const local = new Date(0);
  local.setUTCFullYear(year, month - 1, day);
  local.setUTCHours(hour, minute, second);
  const real =
    local.getUTCFullYear() === year &&
    local.getUTCMonth() === month - 1 &&
    local.getUTCDate() === day &&
    local.getUTCHours() === hour &&
    local.getUTCMinutes() === minute &&
    local.getUTCSeconds() === second;
  return real ? new Date(local.getTime() - offsetMinutes * 60_000).toISOString() : null;
}
