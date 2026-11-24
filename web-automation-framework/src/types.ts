import type { Intent, ParsedStep, StepSource } from "./parsing/intents";

export type LocatorStrategy =
  | "role"
  | "text"
  | "testId"
  | "placeholder"
  | "label"
  | "css"
  | "xpath";

export interface LocatorScope {
  strategy: LocatorStrategy;
  value?: string;
  role?: string;
  name?: string;
  exact?: boolean;
  frame?: string;
}

export interface LocatorTarget {
  strategy: LocatorStrategy;
  value?: string;
  role?: string;
  name?: string;
  exact?: boolean;
  child?: string;
  scope?: LocatorScope;
  /** Allow matching multiple elements and selecting the first (e.g., search result lists). */
  first?: boolean;
  /** One-based match position, or an argument placeholder in an inline mapping target. */
  index?: number | string;
}

export type InteractionActionType =
  | "click"
  | "fill"
  | "press"
  | "pressKey"
  | "select"
  | "check"
  | "uncheck"
  | "hover";

export interface ActionDefinition {
  type: InteractionActionType;
  value?: string;
  key?: string;
}

export type AssertionType =
  | "visible"
  | "hidden"
  | "enabled"
  | "textEquals"
  | "containsText"
  | "urlMatches";

export interface AssertionDefinition {
  type: AssertionType;
  value?: string;
  timeoutMs?: number;
}

export interface InteractionMapping {
  type: "interaction";
  element?: string;
  description?: string;
  target?: LocatorTarget;
  targets?: LocatorTarget[];
  action: ActionDefinition;
}

export interface VerificationMapping {
  type: "verification";
  element?: string;
  description?: string;
  target?: LocatorTarget;
  targets?: LocatorTarget[];
  assertion: AssertionDefinition;
}

export interface NavigationMapping {
  type: "navigation";
  description?: string;
  action: {
    type: "navigate" | "goBack" | "waitForURL";
    page?: string;
    url?: string;
  };
}

export interface CompositeSubStep {
  type: "interaction" | "verification" | "navigation";
  element?: string;
  optional?: boolean;
  target?: LocatorTarget;
  targets?: LocatorTarget[];
  action?: ActionDefinition;
  assertion?: AssertionDefinition;
  page?: string;
  url?: string;
}

export interface CompositeMapping {
  type: "composite";
  description?: string;
  steps: CompositeSubStep[];
}

export type SemanticActionMapping = (
  | InteractionMapping
  | VerificationMapping
  | NavigationMapping
  | CompositeMapping
) & {
  intent?: Intent;
  arguments?: Record<string, string>;
};

export type WebsiteMappings = Record<string, SemanticActionMapping>;

export interface ConsentConfig {
  detectText?: string;
  rejectButton?: string;
  rejectSelector?: string;
  preferencesSelector?: string;
  timeoutMs?: number;
  waitAfterDismissMs?: number;
}

export interface WebsiteConfig {
  name: string;
  baseUrl: string;
  headless?: boolean;
  pages: Record<string, string>;
  elements?: Record<string, LocatorTarget[]>;
  timeouts?: {
    action?: number;
    navigation?: number;
    assertion?: number;
  };
  consent?: ConsentConfig;
}

export interface ResolvedStep {
  action: string;
  parameters: Record<string, string>;
  parsed: ParsedStep;
  mapping?: SemanticActionMapping;
}

export interface LocatorAttemptRecord {
  strategy: string;
  description: string;
  outcome: "matched" | "not_found" | "ambiguous" | "error";
  matchCount?: number;
  error?: string;
}

export interface StepExecutionRecord {
  stepText: string;
  semanticAction: string;
  parameters: Record<string, string>;
  intent?: Intent;
  parsedArguments?: Record<string, string>;
  source?: StepSource;
  website: string;
  status: "PASS" | "FAIL" | "SKIP";
  locatorAttempts: LocatorAttemptRecord[];
  successfulLocator?: string;
  actionsExecuted: number;
  durationMs: number;
  controlWaitMs?: number;
  errorType?: string;
  errorMessage?: string;
  screenshotPath?: string;
}
