import { type Uptime, uptimePeriods } from "@vigia/engine";
import { getFormatter, getTranslations } from "next-intl/server";
import { roundDownAvailability } from "@/lib/figures";

/** A monitor's availability over each period, side by side. */
export async function AvailabilityFigures({ availability }: Pick<Uptime, "availability">) {
  const [t, format] = await Promise.all([getTranslations("Dashboard"), getFormatter()]);
  return (
    <dl aria-label={t("availability.label")} className="grid grid-cols-4 gap-4 text-sm">
      {uptimePeriods.map((period) => {
        const share = availability[period];
        return (
          <div key={period} className="flex flex-col gap-0.5">
            <dt className="text-muted">{t(`availability.${period}`)}</dt>
            <dd className="font-mono tabular-nums">
              {share === null ? (
                <>
                  <span aria-hidden className="text-muted">
                    —
                  </span>
                  <span className="sr-only">{t("availability.noData")}</span>
                </>
              ) : (
                format.number(roundDownAvailability(share), {
                  style: "percent",
                  maximumFractionDigits: 2,
                })
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
