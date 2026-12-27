"use client";

import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { useInBrowser } from "@/components/local-time";
import { axisFor, runsOf } from "@/lib/chart";

export type ChartPoint = {
  /** ISO 8601: when the stretch starts. */
  from: string;
  checks: number;
  failures: number;
  avgMs: number | null;
};

type Props = {
  points: ChartPoint[];
  range: "24h" | "30d";
  /** Drawn as a reference line when it falls within what the chart shows. */
  slowThresholdMs: number | null;
};

// The drawing's own units; the SVG scales to the width it is given.
const WIDTH = 640;
const HEIGHT = 220;
const PLOT = { left: 48, right: 12, top: 12, bottom: 28 };
const PLOT_WIDTH = WIDTH - PLOT.left - PLOT.right;
const PLOT_HEIGHT = HEIGHT - PLOT.top - PLOT.bottom;
const BASELINE = PLOT.top + PLOT_HEIGHT;
const QUARTER_MS = 15 * 60 * 1000;

/** A monitor's average response time over a period, as a line that breaks where there is no data. */
export function ResponseTimeChart({ points, range, slowThresholdMs }: Props) {
  const t = useTranslations("MonitorDetail.chart");
  const locale = useLocale();
  const inBrowser = useInBrowser();
  const [hovered, setHovered] = useState<number | null>(null);

  const values = points.map((point) => point.avgMs);
  const largest = Math.max(0, ...values.map((value) => value ?? 0));
  // A threshold far above every answer would flatten the line to show it.
  const threshold =
    slowThresholdMs !== null && slowThresholdMs <= largest * 3 ? slowThresholdMs : null;
  const axis = axisFor(Math.max(largest, threshold ?? 0));

  const x = (index: number) => PLOT.left + ((index + 0.5) * PLOT_WIDTH) / points.length;
  const y = (ms: number) => BASELINE - (ms / axis.max) * PLOT_HEIGHT;

  // Days are UTC days, so they are named in UTC. Times of day are the visitor's
  // own once the page runs in the browser, and UTC until then.
  const timeZone = range === "30d" || !inBrowser ? "UTC" : undefined;
  const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone });
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone });
  const tickLabel = (point: ChartPoint) =>
    (range === "24h" ? clock : day).format(new Date(point.from));
  const stretchLabel = (point: ChartPoint) => {
    const from = new Date(point.from);
    if (range === "30d") return day.format(from);
    const until = new Date(from.getTime() + QUARTER_MS);
    return `${day.format(from)}, ${clock.format(from)}–${clock.format(until)}`;
  };

  const last = points.length - 1;
  const tickEvery = range === "24h" ? 24 : 7;
  const tickIndexes = points.map((_, index) => index).filter((index) => index % tickEvery === 0);

  const hoverAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const inDrawing = ((event.clientX - box.left) / box.width) * WIDTH;
    const index = Math.floor(((inDrawing - PLOT.left) / PLOT_WIDTH) * points.length);
    setHovered(Math.min(last, Math.max(0, index)));
  };
  const step = (event: KeyboardEvent<SVGSVGElement>) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    setHovered((current) => Math.min(last, Math.max(0, (current ?? last + 1) + move)));
  };

  const hoveredPoint = hovered === null ? undefined : points[hovered];
  const hasFailures = points.some((point) => point.failures > 0);
  const hasAnswers = values.some((value) => value !== null);

  return (
    <figure className="flex flex-col gap-3">
      <div className="relative">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label={t("title")}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys walk the chart point by point, as the pointer does.
          tabIndex={0}
          className="block w-full touch-none rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ink"
          onPointerMove={hoverAt}
          onPointerDown={hoverAt}
          onPointerLeave={() => setHovered(null)}
          onKeyDown={step}
          onBlur={() => setHovered(null)}
        >
          {axis.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={PLOT.left}
                x2={WIDTH - PLOT.right}
                y1={y(tick)}
                y2={y(tick)}
                className="stroke-line"
                strokeWidth={1}
              />
              <text
                x={PLOT.left - 8}
                y={y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted font-mono text-[11px]"
              >
                {tick}
              </text>
            </g>
          ))}
          {tickIndexes.map((index) => (
            <text
              key={index}
              x={x(index)}
              y={HEIGHT - 8}
              textAnchor={index === 0 ? "start" : "middle"}
              className="fill-muted font-mono text-[11px]"
            >
              {tickLabel(points[index] as ChartPoint)}
            </text>
          ))}

          {threshold !== null && (
            <g>
              <line
                x1={PLOT.left}
                x2={WIDTH - PLOT.right}
                y1={y(threshold)}
                y2={y(threshold)}
                className="stroke-muted"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
              <text
                x={WIDTH - PLOT.right}
                // Under the line when there is no room above it.
                y={y(threshold) < PLOT.top + 16 ? y(threshold) + 14 : y(threshold) - 6}
                textAnchor="end"
                className="fill-muted text-[11px]"
              >
                {t("slowFrom", { ms: threshold })}
              </text>
            </g>
          )}

          {hovered !== null && (
            <line
              x1={x(hovered)}
              x2={x(hovered)}
              y1={PLOT.top}
              y2={BASELINE}
              className="stroke-muted"
              strokeWidth={1}
            />
          )}

          {runsOf(values).map((run) =>
            run.length === 1 ? (
              // A lone answer between gaps has nothing to be joined to.
              <circle
                key={run[0]}
                cx={x(run[0] as number)}
                cy={y(values[run[0] as number] as number)}
                r={2.5}
                className="fill-ink"
              />
            ) : (
              <polyline
                key={run[0]}
                points={run.map((index) => `${x(index)},${y(values[index] as number)}`).join(" ")}
                fill="none"
                className="stroke-ink"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ),
          )}

          {points.map(
            (point, index) =>
              point.failures > 0 && (
                <rect
                  key={point.from}
                  x={x(index) - 1.5}
                  y={BASELINE - 7}
                  width={3}
                  height={7}
                  rx={1}
                  className="fill-down"
                />
              ),
          )}

          {hovered !== null && hoveredPoint && hoveredPoint.avgMs !== null && (
            <circle
              cx={x(hovered)}
              cy={y(hoveredPoint.avgMs)}
              r={4}
              className="fill-ink stroke-paper"
              strokeWidth={2}
            />
          )}
        </svg>

        {!hasAnswers && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">
            {t("empty")}
          </p>
        )}

        {hovered !== null && hoveredPoint && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 flex flex-col gap-0.5 rounded-md border border-line bg-paper px-3 py-2 text-sm whitespace-nowrap shadow-sm"
            style={
              x(hovered) > WIDTH / 2
                ? { right: `${100 - (x(hovered) / WIDTH) * 100 + 2}%` }
                : { left: `${(x(hovered) / WIDTH) * 100 + 2}%` }
            }
          >
            <span className="text-muted">{stretchLabel(hoveredPoint)}</span>
            <span className="font-medium">
              {hoveredPoint.avgMs === null ? t("noData") : t("ms", { ms: hoveredPoint.avgMs })}
            </span>
            {hoveredPoint.checks > 0 && (
              <span className="text-muted">
                {[
                  t("checks", { count: hoveredPoint.checks }),
                  hoveredPoint.failures > 0 && t("failed", { count: hoveredPoint.failures }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
        )}
      </div>

      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
        <span>{t(`help.${range}`)}</span>
        {hasFailures && (
          <span className="flex items-center gap-2">
            <span aria-hidden className="h-2 w-1 rounded-sm bg-down" />
            {t("failedKey")}
          </span>
        )}
      </figcaption>

      {/* The same figures as a table, for anyone who does not see the drawing. */}
      <table className="sr-only">
        <caption>{t("tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("columns.when")}</th>
            <th scope="col">{t("columns.average")}</th>
            <th scope="col">{t("columns.checks")}</th>
            <th scope="col">{t("columns.failed")}</th>
          </tr>
        </thead>
        <tbody>
          {points
            .filter((point) => point.checks > 0)
            .map((point) => (
              <tr key={point.from}>
                <th scope="row">{stretchLabel(point)}</th>
                <td>{point.avgMs === null ? t("noData") : t("ms", { ms: point.avgMs })}</td>
                <td>{point.checks}</td>
                <td>{point.failures}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </figure>
  );
}
