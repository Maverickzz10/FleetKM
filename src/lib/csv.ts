const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const LEADING_WHITESPACE_FORMULA_REGEX = /^[\s\u00A0]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CSV/DDE injection) before RFC 4180 quoting.
 * Any value starting with =, +, -, @, tab, or CR (even after whitespace) is prefixed with '.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value);
  // Normalize embedded newlines inside cells to spaces/linefeeds safely
  if (FORMULA_PREFIX_REGEX.test(text) || LEADING_WHITESPACE_FORMULA_REGEX.test(text)) {
    text = `'${text}`;
  }

  const needsQuoting =
    text.includes('"') ||
    text.includes(',') ||
    text.includes('\n') ||
    text.includes('\r') ||
    text.startsWith("'");

  if (needsQuoting) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function sanitizeCsvFilename(filename: string): string {
  const cleaned = filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return cleaned.endsWith('.csv') ? cleaned : `${cleaned}.csv`;
}
