"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { isTheme, THEME_COOKIE } from "./theme";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

/** Remembers the theme a visitor picked, or forgets it when they go back to the system's. */
export async function chooseTheme(formData: FormData): Promise<void> {
  const theme = formData.get("theme");
  if (!isTheme(theme)) return;

  const cookieStore = await cookies();
  if (theme === "system") {
    cookieStore.delete(THEME_COOKIE);
  } else {
    cookieStore.set(THEME_COOKIE, theme, {
      maxAge: ONE_YEAR_IN_SECONDS,
      sameSite: "lax",
      path: "/",
    });
  }
  revalidatePath("/", "layout");
}
