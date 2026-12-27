"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, useTransition } from "react";
import { removeLogo, uploadLogo } from "./actions";
import type { LogoFormState } from "./form-data";

type Props = {
  /** Changes whenever the logo does, or null when there is none. */
  logoVersion: string | null;
  // Passed in: importing the engine here would pull the database driver into the browser.
  maxLogoBytes: number;
};

const untouched: LogoFormState = { outcome: "untouched" };

/** The logo of the status page: the one there is, and a way to change it or take it away. */
export function LogoForm({ logoVersion, maxLogoBytes }: Props) {
  const t = useTranslations("StatusPageSettings.logo");
  const [uploaded, uploadAction, uploading] = useActionState(uploadLogo, untouched);
  const [removed, setRemoved] = useState<LogoFormState>(untouched);
  const [removing, startRemoving] = useTransition();
  // Refused here, before it is sent: the server would turn away the whole request, not just the file.
  const [tooLarge, setTooLarge] = useState(false);
  // Whichever of the two was done last is the one to report.
  const [last, setLast] = useState<"upload" | "remove">("upload");
  const maxKilobytes = Math.floor(maxLogoBytes / 1024);
  const outcome = tooLarge ? "tooLarge" : (last === "upload" ? uploaded : removed).outcome;
  const failed = ["tooLarge", "notAnImage", "missing", "notSaved"].includes(outcome);

  const remove = () => {
    setLast("remove");
    setTooLarge(false);
    startRemoving(async () => setRemoved(await removeLogo()));
  };

  return (
    <div className="flex flex-col gap-6">
      {logoVersion ? (
        <div className="flex items-center gap-4">
          {/* biome-ignore lint/performance/noImgElement: it comes from the database, at whatever size it was uploaded. */}
          <img
            src={`/status/logo?v=${logoVersion}`}
            alt={t("current")}
            className="h-12 w-auto max-w-40 rounded-md border border-line object-contain p-1"
          />
          <button
            type="button"
            onClick={remove}
            disabled={removing || uploading}
            className="rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60"
          >
            {removing ? t("removing") : t("remove")}
          </button>
        </div>
      ) : (
        <p className="text-sm text-muted">{t("none")}</p>
      )}

      <form
        action={uploadAction}
        onSubmit={() => setLast("upload")}
        className="flex flex-col gap-6"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="logo" className="text-sm font-medium">
            {t("choose")}
          </label>
          <input
            id="logo"
            name="logo"
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            aria-describedby="logo-help"
            onChange={(event) => {
              setLast("upload");
              setTooLarge((event.target.files?.[0]?.size ?? 0) > maxLogoBytes);
            }}
            className="text-sm file:mr-4 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-line file:bg-transparent file:px-3 file:py-1.5 file:font-medium file:text-ink"
          />
          <p id="logo-help" className="text-sm text-muted">
            {t("help", { maxKilobytes })}
          </p>
        </div>

        <div className="flex items-center gap-4">
          <button
            type="submit"
            disabled={uploading || removing || tooLarge}
            className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
          >
            {uploading ? t("uploading") : t("upload")}
          </button>
          {/* Always present so screen readers announce the change. */}
          <p aria-live="polite" className={`text-sm ${failed ? "text-down" : "text-up"}`}>
            {!uploading && !removing && outcome !== "untouched" && t(outcome, { maxKilobytes })}
          </p>
        </div>
      </form>
    </div>
  );
}
