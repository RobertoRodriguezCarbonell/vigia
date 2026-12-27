/** The page a visitor asked for, counted from 1. Anything that is not a page number is the first one. */
export function pageNumber(text: string | undefined): number {
  if (!text || !/^[1-9]\d{0,5}$/.test(text)) return 1;
  return Number(text);
}
