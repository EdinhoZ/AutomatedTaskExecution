import type { Intent, StepSource } from "../parsing/intents";

export type ErrorCategory =
  | "STEP_MAPPING_ERROR"
  | "MAPPING_CONFIGURATION_ERROR"
  | "LOCATION_FAILURE"
  | "ACTION_FAILURE"
  | "ASSERTION_FAILURE"
  | "PATH_FAILURE";

export interface ErrorDetails {
  action?: string;
  stepText?: string;
  source?: StepSource;
  intent?: Intent;
  reason?: "unsupported" | "malformed" | "ambiguous";
  website?: string;
  locatorAttempts?: Array<{
    strategy: string;
    description: string;
    outcome: string;
  }>;
  cause?: unknown;
}

/**
 * Structured framework error carrying a classification category and diagnostic metadata.
 */
export class FrameworkError extends Error {
  public readonly category: ErrorCategory;
  public readonly details: ErrorDetails;

  constructor(
    category: ErrorCategory,
    message: string,
    details: ErrorDetails = {}
  ) {
    super(message);
    this.name = "FrameworkError";
    this.category = category;
    this.details = details;
    Object.setPrototypeOf(this, FrameworkError.prototype);
  }
}
