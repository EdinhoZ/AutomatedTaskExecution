import { FrameworkError } from "../errors/FrameworkError";
import { expandRepeatBlock, repeatBlockPattern } from "../parsing/RepeatBlock";
import { ExtractedFeature, ExtractedScenario } from "../parsing/StepExtractor";
import { describeSource, ParsedStep, StepInput } from "../parsing/intents";
import { StepResolver, validateIntentMapping } from "../resolver/StepResolver";
import { CompositeSubStep, LocatorTarget, ResolvedStep, SemanticActionMapping, WebsiteConfig, WebsiteMappings } from "../types";

const locatorStrategies = new Set(["role", "text", "testId", "placeholder", "label", "css", "xpath"]);
const interactions = new Set(["click", "fill", "press", "pressKey", "select", "check", "uncheck", "hover"]);
const assertions = new Set(["visible", "hidden", "enabled", "textEquals", "containsText", "urlMatches"]);

export type PreparedStep =
  | { input: StepInput; resolved: ResolvedStep }
  | { input: StepInput; parsed?: ParsedStep; error: FrameworkError };

export interface ValidationReport {
  valid: boolean;
  errors: string[];
  requiredActions: string[];
  mappedActions: string[];
  coveragePercentage: number;
  steps: PreparedStep[];
}

function fail(siteKey: string, message: string, action?: string): never {
  const subject = action ? 'Mapping "' + action + '" in website "' + siteKey + '"' : 'Website "' + siteKey + '"';
  throw new FrameworkError("MAPPING_CONFIGURATION_ERROR", subject + " " + message, { website: siteKey, action });
}

export class MappingValidator {
  public validateConfig(config: WebsiteConfig, siteKey: string): void {
    if (typeof config.name !== "string" || !config.name.trim()) fail(siteKey, 'must define "name"');
    if (typeof config.baseUrl !== "string" || !config.baseUrl.trim()) fail(siteKey, 'must define "baseUrl"');
    if (!config.pages || typeof config.pages !== "object" || Array.isArray(config.pages) ||
      Object.values(config.pages).some((page) => typeof page !== "string" || !page.trim())) {
      fail(siteKey, 'must define "pages" as a mapping of page keys to URLs');
    }

    if (config.elements === undefined) return;
    if (!config.elements || typeof config.elements !== "object" || Array.isArray(config.elements)) {
      fail(siteKey, 'must define "elements" as a mapping of keys to locator lists');
    }
    for (const [key, targets] of Object.entries(config.elements)) {
      this.validateTargets("elements." + key, undefined, targets, siteKey);
    }
  }

  public validateMappings(mappings: WebsiteMappings, siteKey: string): void {
    const actionsByIntent = new Map<string, string>();
    for (const [action, mapping] of Object.entries(mappings)) {
      this.validateMapping(action, mapping, siteKey);
      const { intent } = validateIntentMapping(action, mapping, siteKey);
      const prior = actionsByIntent.get(intent);
      if (prior !== undefined) fail(siteKey, 'also declares intent "' + intent + '" declared by "' + prior + '"', action);
      actionsByIntent.set(intent, action);
    }
  }

  private validateMapping(action: string, mapping: SemanticActionMapping | CompositeSubStep, siteKey: string, compositeStep = false): void {
    if (!mapping || typeof mapping !== "object") fail(siteKey, "must be an object", action);

    switch (mapping.type) {
      case "interaction":
        if (!mapping.action || !interactions.has(mapping.action.type)) {
          fail(siteKey, 'has unsupported interaction "' + mapping.action?.type + '"', action);
        }
        this.validateMappingTargets(action, mapping, siteKey, mapping.action.type !== "pressKey");
        break;
      case "verification":
        if (!mapping.assertion || !assertions.has(mapping.assertion.type)) {
          fail(siteKey, 'has unsupported assertion "' + mapping.assertion?.type + '"', action);
        }
        this.validateMappingTargets(action, mapping, siteKey, mapping.assertion.type !== "urlMatches");
        break;
      case "navigation":
        if (compositeStep) {
          const { page, url } = mapping as CompositeSubStep;
          this.validateNavigationDestination(action, page, url, siteKey);
        } else {
          if (!mapping.action || !["navigate", "goBack", "waitForURL"].includes(mapping.action.type)) {
            fail(siteKey, 'has unsupported navigation "' + mapping.action?.type + '"', action);
          }
          if (mapping.action.type === "navigate") {
            this.validateNavigationDestination(action, mapping.action.page, mapping.action.url, siteKey);
          }
          if (mapping.action.type === "waitForURL" && (typeof mapping.action.url !== "string" || !mapping.action.url.trim())) {
            fail(siteKey, "requires a URL pattern for waitForURL", action);
          }
        }
        break;
      case "composite":
        if (compositeStep || !Array.isArray(mapping.steps) || !mapping.steps.length) {
          fail(siteKey, "must define at least one non-composite sub-step", action);
        }
        mapping.steps.forEach((step, index) => this.validateMapping(action + ".steps[" + index + "]", step, siteKey, true));
        break;
      default:
        fail(siteKey, 'has unknown mapping type "' + (mapping as { type?: string }).type + '"', action);
    }
  }

  private validateNavigationDestination(action: string, page: unknown, url: unknown, siteKey: string): void {
    const destination = page ?? url;
    if ((page !== undefined && url !== undefined) || typeof destination !== "string" || !destination.trim()) {
      fail(siteKey, "must provide exactly one page or URL", action);
    }
  }

  private validateMappingTargets(
    action: string,
    mapping: { element?: string; target?: LocatorTarget; targets?: LocatorTarget[] },
    siteKey: string,
    needsTarget: boolean
  ): void {
    if (mapping.element !== undefined) {
      if (!needsTarget || typeof mapping.element !== "string" || !mapping.element.trim() || mapping.target || mapping.targets) {
        fail(siteKey, "must use element as its only locator source", action);
      }
    } else if (needsTarget) {
      this.validateTargets(action, mapping.target, mapping.targets, siteKey, true);
    }
  }

  private validateTargets(action: string, target: LocatorTarget | undefined, targets: LocatorTarget[] | undefined, siteKey: string, allowIndexTemplate = false): void {
    if (targets !== undefined && !Array.isArray(targets)) fail(siteKey, "must define a locator list", action);
    const list = targets?.length ? targets : target ? [target] : [];
    if (!list.length) fail(siteKey, "must provide at least one locator", action);
    for (const item of list) {
      if (!item) fail(siteKey, "contains an empty locator", action);
      if (item.index !== undefined) {
        const numeric = typeof item.index === "number" && Number.isSafeInteger(item.index) && item.index > 0;
        const template = allowIndexTemplate && typeof item.index === "string" && /^\$\{[a-zA-Z_][a-zA-Z0-9_]*\}$/.test(item.index);
        if (item.first || (!numeric && !template)) fail(siteKey, "requires a positive locator index or parameter template without first", action);
      }
      for (const locator of item.scope ? [item, item.scope] : [item]) {
        if (!locatorStrategies.has(locator.strategy)) fail(siteKey, 'has unsupported locator strategy "' + locator.strategy + '"', action);
        const key = locator.strategy === "role" ? "role" : "value";
        if (typeof locator[key] !== "string" || !locator[key]) fail(siteKey, 'has a locator missing "' + key + '"', action);
      }
    }
  }

  public prepareScenario(
    scenario: ExtractedScenario,
    resolver: StepResolver,
    config: WebsiteConfig,
    mappings: WebsiteMappings,
    siteKey: string
  ): PreparedStep[] {
    const prepare = (input: StepInput): PreparedStep => {
      let parsed: ParsedStep | undefined;
      let action: string | undefined;
      try {
        parsed = resolver.parse(input);
        const resolved = resolver.resolve(parsed, config, mappings, siteKey);
        action = resolved.action;
        if (resolved.mapping) this.validateMapping(action, mappings[action], siteKey);
        return { input, resolved };
      } catch (cause) {
        if (cause instanceof FrameworkError && cause.details.source) return { input, parsed, error: cause };
        const message = cause instanceof Error ? cause.message : String(cause);
        const label = parsed ? " [" + parsed.intent + (action ? " → " + action : "") + "]" : "";
        const error = new FrameworkError("MAPPING_CONFIGURATION_ERROR", describeSource(input.source) + label + ": " + message,
          { source: input.source, stepText: input.source.text, intent: parsed?.intent, action, website: siteKey, cause });
        return { input, parsed, error };
      }
    };
    return scenario.steps.flatMap((input): PreparedStep[] => {
      if (!repeatBlockPattern.test(input.text)) return [prepare(input)];
      try {
        return expandRepeatBlock(input).map(prepare);
      } catch (error) {
        if (!(error instanceof FrameworkError)) throw error;
        return [{ input, error }];
      }
    });
  }

  public validateFeatureCoverage(
    features: ExtractedFeature[],
    resolver: StepResolver,
    config: WebsiteConfig,
    mappings: WebsiteMappings,
    siteKey: string
  ): ValidationReport {
    const requiredActions = new Set<string>();
    const mappedActions = new Set<string>();
    const errors: string[] = [];
    let steps: PreparedStep[] = [];
    try {
      this.validateConfig(config, siteKey);
      steps = features.flatMap((feature) => feature.scenarios.flatMap((scenario) =>
        this.prepareScenario(scenario, resolver, config, mappings, siteKey)));
      if (steps.every((step) => "resolved" in step)) this.validateMappings(mappings, siteKey);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }

    for (const step of steps) {
      if ("resolved" in step) {
        requiredActions.add(step.resolved.action);
        mappedActions.add(step.resolved.action);
      } else {
        requiredActions.add(step.error.details.action ?? step.error.details.intent ?? "<unparsed>");
        errors.push(step.error.message);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      requiredActions: [...requiredActions],
      mappedActions: [...mappedActions],
      coveragePercentage: requiredActions.size ? Math.round(100 * mappedActions.size / requiredActions.size) : 100,
      steps
    };
  }
}
