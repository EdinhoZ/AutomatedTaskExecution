export type StepRole = "Given" | "When" | "Then";

interface IntentContract {
  roles: readonly StepRole[];
  arguments: readonly string[];
  docString?: string;
}

export const INTENTS = {
  navigate: { roles: ["Given", "When"], arguments: ["page"] },
  open_product_page: { roles: ["Given", "When"], arguments: [] },
  go_back: { roles: ["Given", "When"], arguments: [] },
  verify_page: { roles: ["Then"], arguments: ["page"] },
  search: { roles: ["Given", "When", "Then"], arguments: ["query"], docString: "query" },
  verify_search_results: { roles: ["Then"], arguments: [] },
  verify_search_results_for: { roles: ["Then"], arguments: ["query"] },
  verify_no_results: { roles: ["Then"], arguments: [] },
  select_first_result: { roles: ["Given", "When"], arguments: [] },
  select_result: { roles: ["Given", "When"], arguments: ["index"] },
  click: { roles: ["Given", "When"], arguments: ["element"] },
  fill: { roles: ["Given", "When"], arguments: ["element", "value"], docString: "value" },
  press: { roles: ["Given", "When"], arguments: ["key", "element"] },
  verify_visible: { roles: ["Then"], arguments: ["element"] },
  add_to_cart: { roles: ["Given", "When"], arguments: [] },
  verify_cart: { roles: ["Then"], arguments: [] },
  set_quantity: { roles: ["Given", "When"], arguments: ["value"] },
  verify_cart_count: { roles: ["Then"], arguments: ["value"] },
  verify_cart_item: { roles: ["Then"], arguments: ["query"] },
  remove_from_cart: { roles: ["Given", "When"], arguments: [] },
  clear_cart: { roles: ["Given", "When"], arguments: [] },
  wait: { roles: ["Given", "When", "Then"], arguments: ["seconds"] },
  pause_video: { roles: ["Given", "When"], arguments: [] },
  resume_video: { roles: ["Given", "When"], arguments: [] }
} as const satisfies Record<string, IntentContract>;

export type Intent = keyof typeof INTENTS;

export function isIntent(value: string): value is Intent {
  return Object.hasOwn(INTENTS, value);
}

export function intentContract(intent: Intent): IntentContract {
  return INTENTS[intent];
}

export interface StepSource {
  filePath: string;
  line: number;
  keyword: string;
  text: string;
  exampleLine?: number;
}

export interface StepInput {
  id: string;
  language: string;
  role?: StepRole;
  source: StepSource;
  text: string;
  attachment?: { docString: string; mediaType?: string; line?: number } | { table: string[][] };
  dispatchId?: string;
}

export interface ParsedStep {
  intent: Intent;
  arguments: Record<string, string>;
  source: StepSource;
}

export function describeSource(source: StepSource): string {
  const example = source.exampleLine === undefined ? "" : ` [example row at line ${source.exampleLine}]`;
  return `${source.filePath}:${source.line} (${source.keyword} ${source.text})${example}`;
}
