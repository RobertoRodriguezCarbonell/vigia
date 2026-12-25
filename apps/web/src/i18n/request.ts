import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { readDefaultLocale } from "@/lib/settings";
import { isLocale, LOCALE_COOKIE, resolveLocale } from "./locale";

export default getRequestConfig(async () => {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  const chosen = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = resolveLocale({
    chosen,
    // A visitor who already chose does not need the database asked.
    instanceDefault: isLocale(chosen) ? null : await readDefaultLocale(),
    acceptLanguage: headerList.get("accept-language"),
  });

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
