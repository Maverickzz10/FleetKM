export const APP_TIMEZONE = 'Asia/Kolkata';

const kolkataDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const kolkataPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const kolkataShortDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
});

export function formatKolkataDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${kolkataDateTimeFormatter.format(date)} IST`;
}

export function getKolkataDateString(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid date provided to getKolkataDateString');
  }
  const parts = kolkataPartsFormatter.formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new Error('Unable to extract Asia/Kolkata date parts');
  }
  return `${year}-${month}-${day}`;
}

export function getTodayKolkataDateString(): string {
  return getKolkataDateString(new Date());
}

export function getKolkataMonthString(value: string | Date = new Date()): string {
  return getKolkataDateString(value).slice(0, 7);
}

export function addCalendarDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

export function getKolkataWeekRange(anchorDateStr: string): {
  startDate: string;
  endDate: string;
} {
  const [y, m, d] = anchorDateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  // ISO week: Monday = 0 .. Sunday = 6
  const dayOfWeek = (utc.getUTCDay() + 6) % 7;
  const startDate = addCalendarDays(anchorDateStr, -dayOfWeek);
  const endDate = addCalendarDays(startDate, 6);
  return { startDate, endDate };
}

export function getKolkataMonthRange(monthStr: string): {
  startDate: string;
  endDate: string;
} {
  const [y, m] = monthStr.split('-').map(Number);
  const lastDayUtc = new Date(Date.UTC(y, m, 0));
  return {
    startDate: `${monthStr}-01`,
    endDate: lastDayUtc.toISOString().slice(0, 10),
  };
}

export function formatKolkataCalendarDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  return kolkataShortDateFormatter.format(kolkataStartOfDayUtc(dateStr));
}

export function kolkataStartOfDayUtc(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000+05:30`);
}

export function kolkataEndOfDayUtc(dateStr: string): Date {
  return new Date(`${dateStr}T23:59:59.999+05:30`);
}
