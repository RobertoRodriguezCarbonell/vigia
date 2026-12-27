import {
  MAX_CERT_EXPIRY_DAYS,
  MAX_GRACE_SECONDS,
  MAX_INTERVAL_SECONDS,
  MAX_RETRIES,
  MAX_SLOW_THRESHOLD_MS,
  MAX_TIMEOUT_SECONDS,
  MIN_INTERVAL_SECONDS,
  MIN_SLOW_THRESHOLD_MS,
  MIN_TIMEOUT_SECONDS,
} from "@vigia/engine";

/** What the monitor form tells the user about each field. Read on the server: the engine does not go to the browser. */
export const monitorLimits = {
  minIntervalSeconds: MIN_INTERVAL_SECONDS,
  maxIntervalSeconds: MAX_INTERVAL_SECONDS,
  minTimeoutSeconds: MIN_TIMEOUT_SECONDS,
  maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
  maxRetries: MAX_RETRIES,
  minSlowThresholdMs: MIN_SLOW_THRESHOLD_MS,
  maxSlowThresholdMs: MAX_SLOW_THRESHOLD_MS,
  maxCertExpiryDays: MAX_CERT_EXPIRY_DAYS,
  maxGraceSeconds: MAX_GRACE_SECONDS,
};
