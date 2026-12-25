import Link from "next/link";
import { LanguageSwitcher } from "./language-switcher";

export function SiteHeader() {
  return (
    <header className="flex items-center justify-between">
      <Link href="/" className="font-mono text-sm tracking-widest uppercase">
        Vigía
      </Link>
      <LanguageSwitcher />
    </header>
  );
}
