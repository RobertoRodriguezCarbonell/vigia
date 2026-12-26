import type { AccountField } from "@vigia/auth";

export type SetupFormState = {
  /** Kept so a refused form does not have to be typed again. Never the code or the password. */
  email: string;
  invalid: AccountField[];
  problem: null | "wrongCode" | "tooManyAttempts" | "notSaved";
};
