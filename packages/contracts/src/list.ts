export function validListText(text: string): boolean {
  const rows = text.split("\n");
  if (rows.length > 512) return false;
  return rows.every(row => row.length > 0 && row.trim().replace(/\s+/gu, " ") === row);
}
