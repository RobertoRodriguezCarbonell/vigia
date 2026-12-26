export type LoginFormState = {
  /** Kept so a refused form does not have to be typed again. Never the password. */
  email: string;
  problem: null | "wrongCredentials" | "tooManyAttempts" | "notAvailable";
};
