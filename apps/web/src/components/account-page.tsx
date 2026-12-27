import type { ReactNode } from "react";
import { SiteHeader } from "./site-header";

/** The frame shared by the screens that come before signing in. */
export function AccountPage(props: {
  title: string;
  intro: string;
  /** A line above the title, such as which step of the setup this is. */
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          {props.eyebrow && <p className="text-sm text-muted">{props.eyebrow}</p>}
          <h1 className="text-3xl font-semibold tracking-tight">{props.title}</h1>
          <p className="text-muted">{props.intro}</p>
        </div>
        {props.children}
      </main>
    </div>
  );
}

/** Explains what the person running the installation has to fix before anyone can go on. */
export function SetupProblem(props: { title: string; help: string }) {
  return (
    <div role="alert" className="flex flex-col gap-1 rounded-md border border-line px-4 py-3">
      <span className="flex items-center gap-2 font-medium">
        <span aria-hidden className="size-2 rounded-full bg-down" />
        {props.title}
      </span>
      <span className="text-sm text-muted">{props.help}</span>
    </div>
  );
}
