/** The retention form as submitted: what was typed, and the number it stands for (NaN when none). */
export function readRetentionForm(formData: FormData): { typed: string; retentionDays: number } {
  const value = formData.get("retentionDays");
  const typed = typeof value === "string" ? value : "";
  return { typed, retentionDays: typed.trim() === "" ? Number.NaN : Number(typed) };
}
