import type { InputHTMLAttributes } from "react";

type Props = InputHTMLAttributes<HTMLInputElement> & {
  name: string;
  label: string;
  /** Shown under the field; in the error colour when `invalid`. */
  help?: string;
  invalid?: boolean;
};

/** A labelled text input, the same in every account form. */
export function TextField({ name, label, help, invalid = false, ...input }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={name}
        name={name}
        aria-invalid={invalid}
        aria-describedby={help ? `${name}-help` : undefined}
        className="rounded-md border border-line bg-transparent px-3 py-2 outline-none focus-visible:border-ink aria-invalid:border-down"
        {...input}
      />
      {help && (
        <p
          id={`${name}-help`}
          // Announced when the server refuses what was typed.
          role={invalid ? "alert" : undefined}
          className={`text-sm ${invalid ? "text-down" : "text-muted"}`}
        >
          {help}
        </p>
      )}
    </div>
  );
}
