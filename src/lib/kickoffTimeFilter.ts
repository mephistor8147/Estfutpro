const TIME_HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const BRT_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export interface KickoffTimeWindow {
  startTime?: string;
  endTime?: string;
}

export function isValidTimeHHMM(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed === '' || TIME_HHMM_RE.test(trimmed);
}

export function sanitizeTimeHHMM(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return TIME_HHMM_RE.test(trimmed) ? trimmed : '';
}

export function parseTimeHHMMToMinutes(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!TIME_HHMM_RE.test(trimmed)) return null;
  const [hStr, mStr] = trimmed.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export function getBrtMinutesOfDay(timestampMs: number): number {
  const parts = BRT_TIME_FORMATTER.formatToParts(new Date(timestampMs));
  const hourPart = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minutePart = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const safeHour = hourPart === 24 ? 0 : hourPart;
  return safeHour * 60 + minutePart;
}

export function hasActiveKickoffTimeWindow(
  window?: KickoffTimeWindow | null
): boolean {
  if (!window) return false;
  return (
    parseTimeHHMMToMinutes(window.startTime) !== null ||
    parseTimeHHMMToMinutes(window.endTime) !== null
  );
}

export function isTimestampWithinTimeWindow(
  timestampMs: number,
  window?: KickoffTimeWindow | null
): boolean {
  if (!window) return true;
  const startMins = parseTimeHHMMToMinutes(window.startTime);
  const endMins = parseTimeHHMMToMinutes(window.endTime);
  if (startMins === null && endMins === null) return true;

  const mins = getBrtMinutesOfDay(timestampMs);
  if (startMins !== null && endMins === null) {
    return mins >= startMins;
  }
  if (startMins === null && endMins !== null) {
    return mins <= endMins;
  }
  // Both defined: support overnight ranges like 22:00 -> 02:00
  if (startMins! <= endMins!) {
    return mins >= startMins! && mins <= endMins!;
  }
  return mins >= startMins! || mins <= endMins!;
}

export function formatKickoffWindowLabel(
  startTime?: string | null,
  endTime?: string | null
): string {
  const start = sanitizeTimeHHMM(startTime);
  const end = sanitizeTimeHHMM(endTime);
  if (start && end) return `${start} às ${end}`;
  if (start) return `a partir de ${start}`;
  if (end) return `até ${end}`;
  return '';
}
