/**
 * FRM18: tidy what people type, on blur. Phones become (555) 010-0100 for US numbers (anything
 * else is left alone), emails lose stray spaces and capitals, and names in all lower or all upper
 * case get capitals ("sam rivera" → "Sam Rivera"). Mixed-case names are left as typed (McAllister).
 */
export function formatPhone(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const digits = t.replace(/\D/g, "");
  const us = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (us.length === 10 && !t.startsWith("+") ) return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
  if (us.length === 10 && t.startsWith("+1")) return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
  return t.replace(/\s+/g, " ");
}

export function tidyEmail(raw: string): string {
  return raw.replace(/\s+/g, "").toLowerCase();
}

export function tidyName(raw: string): string {
  const t = raw.trim().replace(/\s+/g, " ");
  if (!t) return "";
  const lettersOnly = t.replace(/[^\p{L}]/gu, "");
  if (lettersOnly !== lettersOnly.toLowerCase() && lettersOnly !== lettersOnly.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}
