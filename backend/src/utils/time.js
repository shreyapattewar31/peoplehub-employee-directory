export function toUtcIso(value) {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  const text = String(value).trim();
  const hasTimeZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const date = new Date(hasTimeZone ? text : `${text.replace(' ', 'T')}Z`);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function workedSecondsBetween(start, end) {
  const startTime = new Date(toUtcIso(start)).getTime();
  const endTime = new Date(toUtcIso(end)).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    return 0;
  }
  return Math.max(0, Math.floor((endTime - startTime) / 1000));
}
