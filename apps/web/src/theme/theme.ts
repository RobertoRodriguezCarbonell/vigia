/** `system` follows the device's light or dark setting. */
export const themes = ["system", "light", "dark"] as const;
export type Theme = (typeof themes)[number];
export const THEME_COOKIE = "vigia_theme";

export function isTheme(value: unknown): value is Theme {
  return themes.includes(value as Theme);
}

/** Decides which theme a visitor sees: their own choice, or else the system's. */
export function resolveTheme(chosen: string | null | undefined): Theme {
  return isTheme(chosen) ? chosen : "system";
}
