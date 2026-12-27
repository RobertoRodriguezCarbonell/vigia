export type MonitorOption = { id: string; name: string };

/** One tick box per monitor, submitted as `monitorIds`. Also used the other way round, for the channels of a monitor. */
export function MonitorCheckboxes(props: {
  monitors: MonitorOption[];
  checked: string[];
  legend: string;
  /** Shown instead of the boxes when there are no monitors. */
  empty: string;
  /** The name the ticked ids are submitted under. */
  name?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">{props.legend}</legend>
      {props.monitors.length === 0 ? (
        <p className="mt-1.5 text-sm text-muted">{props.empty}</p>
      ) : (
        <div className="mt-1.5 flex flex-col divide-y divide-line rounded-md border border-line">
          {props.monitors.map((monitor) => (
            <label key={monitor.id} className="flex cursor-pointer items-center gap-3 px-4 py-3">
              <input
                type="checkbox"
                name={props.name ?? "monitorIds"}
                value={monitor.id}
                defaultChecked={props.checked.includes(monitor.id)}
                className="size-4 accent-ink"
              />
              <span className="truncate">{monitor.name}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
