import { FrameworkError } from "../errors/FrameworkError";
import { interpolate } from "../execution/ActionExecutor";
import { GherkinIntentParser } from "../parsing/GherkinIntentParser";
import { describeSource, Intent, intentContract, isIntent, ParsedStep, StepInput } from "../parsing/intents";
import { CompositeSubStep, LocatorTarget, ResolvedStep, SemanticActionMapping, WebsiteConfig, WebsiteMappings } from "../types";

const navigationActions: Partial<Record<Intent, string>> = {
  navigate: "NAVIGATE_TO_PAGE",
  go_back: "GO_BACK",
  verify_page: "VERIFY_PAGE",
  wait: "WAIT"
};

function inlineTargets(mapping: { target?: LocatorTarget; targets?: LocatorTarget[] }): LocatorTarget[] {
  return Array.isArray(mapping.targets) && mapping.targets.length ? mapping.targets : mapping.target ? [mapping.target] : [];
}

function indexTemplates(mapping: { target?: LocatorTarget; targets?: LocatorTarget[] }): string[] {
  return inlineTargets(mapping).flatMap((target) => typeof target?.index === "string" ? [target.index] : []);
}

function mappingTemplates(mapping: SemanticActionMapping | CompositeSubStep): (string | undefined)[] {
  switch (mapping?.type) {
    case "interaction": {
      const action = mapping.action;
      const value = action?.type === "press" || action?.type === "pressKey" ? action.key ?? action.value
        : action?.type === "fill" || action?.type === "select" ? action.value
        : undefined;
      return [mapping.element, value, ...indexTemplates(mapping)];
    }
    case "verification": {
      const assertion = mapping.assertion;
      const value = assertion?.type === "textEquals" || assertion?.type === "containsText" ||
        assertion?.type === "urlMatches" ? assertion.value : undefined;
      return [mapping.element, value, ...indexTemplates(mapping)];
    }
    case "navigation":
      if ("page" in mapping || "url" in mapping) return [mapping.page ?? mapping.url];
      return mapping.action?.type === "navigate" ? [mapping.action.page ?? mapping.action.url]
        : mapping.action?.type === "waitForURL" ? [mapping.action.url]
        : [];
    case "composite":
      return Array.isArray(mapping.steps) ? mapping.steps.flatMap(mappingTemplates) : [];
  }
  return [];
}

export function validateIntentMapping(action: string, mapping: SemanticActionMapping, website: string): {
  intent: Intent;
  bindings: Record<string, string>;
} {
  function fail(message: string): never {
    throw new FrameworkError("MAPPING_CONFIGURATION_ERROR", 'Mapping "' + action + '" in "' + website + '" ' + message, {
      action, website, intent: mapping?.intent
    });
  }

  if (typeof mapping?.intent !== "string" || !isIntent(mapping.intent)) fail("must declare a supported intent");
  const bindings = mapping.arguments;
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)) fail("must declare an arguments object");

  const expected = intentContract(mapping.intent).arguments;
  const templateParameters = new Set<string>();
  for (const template of mappingTemplates(mapping)) {
    if (template === undefined) continue;
    if (typeof template !== "string") fail("must use strings for argument templates");
    const placeholders = /\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;
    for (const [, parameter] of template.matchAll(placeholders)) templateParameters.add(parameter);
    if (template.replace(placeholders, "").includes("${")) fail("contains an invalid argument placeholder");
  }

  const usedArguments = new Set<string>();
  for (const [parameter, argument] of Object.entries(bindings)) {
    if (!templateParameters.has(parameter)) fail('declares unused parameter "' + parameter + '"');
    if (!expected.includes(argument)) fail('binds unknown intent argument "' + argument + '"');
    if (usedArguments.has(argument)) fail('binds intent argument "' + argument + '" more than once');
    usedArguments.add(argument);
    templateParameters.delete(parameter);
  }
  if (templateParameters.size) fail("is missing parameter bindings for " + [...templateParameters].join(", "));
  const missing = expected.filter((argument) => !usedArguments.has(argument));
  if (missing.length) fail("is missing intent argument bindings for " + missing.join(", "));
  return { intent: mapping.intent, bindings };
}

function checkPage(config: WebsiteConfig, page: string): void {
  if (!Object.hasOwn(config.pages, page) || !config.pages[page]) {
    throw new Error('Page "' + page + '" is not configured');
  }
}

function getElement(config: WebsiteConfig, key: string): LocatorTarget[] {
  const elements = config.elements;
  if (!elements || !Object.hasOwn(elements, key) || !elements[key].length) {
    throw new Error('Element "' + key + '" is not configured');
  }
  return elements[key];
}

function resolveReferences(
  mapping: SemanticActionMapping | CompositeSubStep,
  parameters: Record<string, string>,
  config: WebsiteConfig
): void {
  if (mapping?.type === "composite") {
    if (Array.isArray(mapping.steps)) {
      for (const step of mapping.steps) resolveReferences(step, parameters, config);
    }
  } else if (mapping?.type === "navigation") {
    const page = mapping.action?.type === "navigate" ? mapping.action.page : "page" in mapping ? mapping.page : undefined;
    if (page !== undefined) checkPage(config, interpolate(page, parameters));
  } else if (mapping?.element !== undefined) {
    mapping.targets = getElement(config, interpolate(mapping.element, parameters));
  } else if (mapping?.type === "interaction" || mapping?.type === "verification") {
    for (const target of inlineTargets(mapping)) {
      if (typeof target?.index !== "string") continue;
      const value = interpolate(target.index, parameters);
      const index = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(index) || index < 1) {
        throw new Error('Locator index must be a positive integer, got "' + value + '"');
      }
      target.index = index;
    }
  }
}

export class StepResolver {
  constructor(private readonly parser = new GherkinIntentParser()) {}

  public parse(step: StepInput): ParsedStep {
    return this.parser.parse(step);
  }

  public resolve(parsed: ParsedStep, config: WebsiteConfig, mappings: WebsiteMappings, siteKey: string): ResolvedStep {
    const { intent, source } = parsed;
    const candidates = Object.entries(mappings).filter(([, mapping]) => mapping?.intent === intent);
    const [action, mapping] = candidates[0] ?? [];
    const fallback = navigationActions[intent];
    const label = candidates.length ? candidates.map(([key]) => key).join(", ") : fallback;

    try {
      if (candidates.length > 1) throw new Error("More than one mapping declares this intent");
      if (mapping) {
        const { bindings } = validateIntentMapping(action, mapping, siteKey);
        const parameters = Object.fromEntries(
          Object.entries(bindings).map(([parameter, argument]) => {
            if (!Object.hasOwn(parsed.arguments, argument)) throw new Error('Missing argument "' + argument + '"');
            return [parameter, parsed.arguments[argument]];
          })
        );
        if (Object.hasOwn(parsed.arguments, "page")) checkPage(config, parsed.arguments.page);
        if (Object.hasOwn(parsed.arguments, "element")) getElement(config, parsed.arguments.element);
        const executable = structuredClone(mapping);
        resolveReferences(executable, parameters, config);
        return { action, parameters, parsed, mapping: executable };
      }
      if (!fallback) throw new Error("No mapping declares this intent");
      if (intent === "navigate" || intent === "verify_page") checkPage(config, parsed.arguments.page);
      // A mapping key can coincide with the built-in action name for a different intent.
      // The executor receives the resolved mapping explicitly for Gherkin steps.
      return { action: fallback, parameters: parsed.arguments, parsed };
    } catch (cause) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        describeSource(source) + " [" + intent + (label ? " → " + label : "") + '] for "' + siteKey + '": ' + (cause as Error).message,
        { action: label, website: siteKey, stepText: source.text, source, intent, cause }
      );
    }
  }
}
