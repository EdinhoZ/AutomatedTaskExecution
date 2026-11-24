import { expect } from "@playwright/test";
import { Page } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import { LocatorResolver } from "../mapping/LocatorResolver";
import { ExecutionMonitor } from "../reporting/ExecutionMonitor";
import {
  CompositeSubStep,
  LocatorAttemptRecord,
  LocatorTarget,
  ResolvedStep,
  SemanticActionMapping,
  WebsiteConfig,
  WebsiteMappings
} from "../types";
import { ActionExecutor, interpolate } from "./ActionExecutor";
import { AssertionExecutor } from "./AssertionExecutor";
import { ConsentHandler } from "./ConsentHandler";
import { ExecutionController } from "./ExecutionController";

export interface TaskExecutorDependencies {
  page: Page;
  config: WebsiteConfig;
  mappings: WebsiteMappings;
  monitor?: ExecutionMonitor;
  controller?: ExecutionController;
}

/**
 * Orchestrates semantic action execution by combining website configuration,
 * DOM mappings, locator resolution, action/assertion execution, and monitoring.
 * Contains zero website-specific conditionals.
 */
export class TaskExecutor {
  private readonly page: Page;
  private readonly config: WebsiteConfig;
  private readonly mappings: WebsiteMappings;
  private readonly resolver: LocatorResolver;
  private readonly actionExecutor: ActionExecutor;
  private readonly assertionExecutor: AssertionExecutor;
  private readonly consentHandler: ConsentHandler;
  private readonly monitor?: ExecutionMonitor;
  private navigationActions = 0;
  private readonly controller?: ExecutionController;

  constructor(deps: TaskExecutorDependencies) {
    this.page = deps.page;
    this.config = deps.config;
    this.mappings = deps.mappings;
    this.monitor = deps.monitor;
    this.controller = deps.controller;

    this.resolver = new LocatorResolver(this.page);
    this.actionExecutor = new ActionExecutor(
      this.page,
      this.config.timeouts?.action ?? 5000
    );
    this.assertionExecutor = new AssertionExecutor(
      this.page,
      this.config.timeouts?.assertion ?? 10000
    );
    this.consentHandler = new ConsentHandler(this.page, this.config.consent, this.controller);
  }

  public resolvePageUrl(pageName: string): string {
    const rawPage = this.config.pages[pageName];
    if (!Object.hasOwn(this.config.pages, pageName) || !rawPage) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Page "${pageName}" is not configured for website "${this.config.name}"`,
        { website: this.config.name }
      );
    }

    if (rawPage.startsWith("http://") || rawPage.startsWith("https://")) {
      return rawPage;
    }

    const base = this.config.baseUrl.replace(/\/+$/, "");
    const suffix = rawPage.startsWith("/") ? rawPage : `/${rawPage}`;
    return `${base}${suffix}`;
  }

  public executeStep(step: ResolvedStep): Promise<void> {
    return this.execute(step.action, step.parameters, step.parsed.source.text, step);
  }

  public async execute(
    actionName: string,
    parameters: Record<string, string> = {},
    stepText = actionName,
    resolvedStep?: ResolvedStep
  ): Promise<void> {
    const startTime = Date.now();
    const waitBefore = this.controller?.waitMs ?? 0;
    const actionsBefore = this.getActionsCount();
    const collectedAttempts: LocatorAttemptRecord[] = [];
    let successfulLocator: string | undefined;

    try {
      const mapping = resolvedStep
        ? resolvedStep.mapping
        : Object.hasOwn(this.mappings, actionName) ? this.mappings[actionName] : undefined;

      if (mapping) {
        const result = await this.executeMapping(
          actionName,
          mapping,
          parameters
        );
        collectedAttempts.push(...result.attempts);
        successfulLocator = result.successfulLocator;
      } else if (actionName === "NAVIGATE_TO_PAGE") {
        await this.navigateToPage(parameters.page);
      } else if (actionName === "GO_BACK") {
        await this.goBack();
      } else if (actionName === "VERIFY_PAGE") {
        await this.verifyPage(parameters.page);
      } else if (actionName === "WAIT") {
        const seconds = Number(parameters.seconds ?? "1");
        await this.page.waitForTimeout(Math.max(0, seconds) * 1000);
      } else {
        throw new FrameworkError(
          "MAPPING_CONFIGURATION_ERROR",
          `No mapping found for semantic action "${actionName}" in website "${this.config.name}"`,
          { action: actionName, website: this.config.name, stepText }
        );
      }

      this.monitor?.recordStep({
        stepText,
        intent: resolvedStep?.parsed.intent,
        parsedArguments: resolvedStep?.parsed.arguments,
        source: resolvedStep?.parsed.source,
        semanticAction: actionName,
        parameters,
        website: this.config.name,
        status: "PASS",
        locatorAttempts: collectedAttempts,
        successfulLocator,
        actionsExecuted: this.getActionsCount() - actionsBefore,
        durationMs: Date.now() - startTime,
        controlWaitMs: (this.controller?.waitMs ?? 0) - waitBefore
      });
    } catch (err) {
      const classified = ExecutionMonitor.classifyError(err);
      const attempts =
        classified.locatorAttempts.length > 0
          ? classified.locatorAttempts
          : collectedAttempts;

      this.monitor?.recordStep({
        stepText,
        intent: resolvedStep?.parsed.intent,
        parsedArguments: resolvedStep?.parsed.arguments,
        source: resolvedStep?.parsed.source,
        semanticAction: actionName,
        parameters,
        website: this.config.name,
        status: "FAIL",
        locatorAttempts: attempts,
        successfulLocator,
        actionsExecuted: this.getActionsCount() - actionsBefore,
        durationMs: Date.now() - startTime,
        controlWaitMs: (this.controller?.waitMs ?? 0) - waitBefore,
        errorType: classified.category,
        errorMessage: classified.message
      });

      throw err;
    }
  }

  private async executeMapping(
    actionName: string,
    mapping: SemanticActionMapping,
    parameters: Record<string, string>
  ): Promise<{
    attempts: LocatorAttemptRecord[];
    successfulLocator?: string;
  }> {
    if (mapping.type !== "composite" && mapping.type !== "navigation") {
      await this.controller?.beforeOperation(`${actionName}: ${mapping.type}`);
    }
    if (mapping.type === "navigation") {
      if (mapping.action.type === "navigate") {
        const targetUrl = mapping.action.page
          ? this.resolvePageUrl(interpolate(mapping.action.page, parameters))
          : interpolate(mapping.action.url, parameters);
        await this.gotoUrl(targetUrl);
      } else if (mapping.action.type === "goBack") {
        await this.goBack();
      } else if (mapping.action.type === "waitForURL") {
        await this.controller?.beforeOperation(`${actionName}: wait for URL`);
        await this.assertionExecutor.execute(
          undefined,
          { type: "urlMatches", value: mapping.action.url },
          parameters,
          actionName
        );
      }
      return { attempts: [] };
    }

    if (mapping.type === "interaction") {
      const targets = this.extractTargets(mapping.target, mapping.targets);
      if (mapping.action.type === "pressKey") {
        await this.actionExecutor.execute(
          undefined,
          mapping.action,
          parameters,
          actionName
        );
        return { attempts: [] };
      }

      const resolved = await this.resolver.resolve(targets, {
        actionName,
        waitMs: this.config.timeouts?.action ?? 2000
      });

      await this.actionExecutor.execute(
        resolved.locator,
        mapping.action,
        parameters,
        actionName
      );

      return {
        attempts: resolved.attempts,
        successfulLocator: resolved.successfulDescription
      };
    }

    if (mapping.type === "verification") {
      if (mapping.assertion.type === "urlMatches") {
        await this.assertionExecutor.execute(
          undefined,
          mapping.assertion,
          parameters,
          actionName
        );
        return { attempts: [] };
      }

      const targets = this.extractTargets(mapping.target, mapping.targets);
      const waitMs =
        mapping.assertion.timeoutMs ?? this.config.timeouts?.assertion ?? 5000;

      const resolved = await this.resolver.resolve(targets, {
        actionName,
        waitMs
      });

      await this.assertionExecutor.execute(
        resolved.locator,
        mapping.assertion,
        parameters,
        actionName
      );

      return {
        attempts: resolved.attempts,
        successfulLocator: resolved.successfulDescription
      };
    }

    if (mapping.type === "composite") {
      const allAttempts: LocatorAttemptRecord[] = [];
      let lastSuccess: string | undefined;

      for (const subStep of mapping.steps) {
        const subResult = await this.executeSubStep(
          actionName,
          subStep,
          parameters
        );
        allAttempts.push(...subResult.attempts);
        if (subResult.successfulLocator) {
          lastSuccess = subResult.successfulLocator;
        }
      }

      return { attempts: allAttempts, successfulLocator: lastSuccess };
    }

    throw new FrameworkError(
      "MAPPING_CONFIGURATION_ERROR",
      `Unsupported mapping type for "${actionName}"`,
      { action: actionName, website: this.config.name }
    );
  }

  private async executeSubStep(
    parentAction: string,
    subStep: CompositeSubStep,
    parameters: Record<string, string>
  ): Promise<{
    attempts: LocatorAttemptRecord[];
    successfulLocator?: string;
  }> {
    if (subStep.type === "interaction" || subStep.type === "verification") {
      await this.controller?.beforeOperation(`${parentAction}: ${subStep.action?.type ?? subStep.assertion?.type ?? subStep.type}`);
    }
    try {
      if (subStep.type === "navigation") {
        if (subStep.page) {
          await this.navigateToPage(interpolate(subStep.page, parameters));
        } else if (subStep.url) {
          await this.gotoUrl(interpolate(subStep.url, parameters));
        }
        return { attempts: [] };
      }

      if (subStep.type === "interaction" && subStep.action) {
        if (subStep.action.type === "pressKey") {
          await this.actionExecutor.execute(
            undefined,
            subStep.action,
            parameters,
            parentAction
          );
          return { attempts: [] };
        }

        const targets = this.extractTargets(subStep.target, subStep.targets);
        const resolved = await this.resolver.resolve(targets, {
          actionName: parentAction,
          waitMs: this.config.timeouts?.action ?? 2000
        });
        await this.actionExecutor.execute(
          resolved.locator,
          subStep.action,
          parameters,
          parentAction
        );
        return {
          attempts: resolved.attempts,
          successfulLocator: resolved.successfulDescription
        };
      }

      if (subStep.type === "verification" && subStep.assertion) {
        if (subStep.assertion.type === "urlMatches") {
          await this.assertionExecutor.execute(
            undefined,
            subStep.assertion,
            parameters,
            parentAction
          );
          return { attempts: [] };
        }

        const targets = this.extractTargets(subStep.target, subStep.targets);
        const resolved = await this.resolver.resolve(targets, {
          actionName: parentAction,
          waitMs: subStep.assertion.timeoutMs ?? this.config.timeouts?.assertion ?? 5000
        });
        await this.assertionExecutor.execute(
          resolved.locator,
          subStep.assertion,
          parameters,
          parentAction
        );
        return {
          attempts: resolved.attempts,
          successfulLocator: resolved.successfulDescription
        };
      }

      return { attempts: [] };
    } catch (err) {
      this.controller?.throwIfStopped();
      if (subStep.optional) {
        return { attempts: [] };
      }
      throw err;
    }
  }

  private extractTargets(
    target?: LocatorTarget,
    targets?: LocatorTarget[]
  ): LocatorTarget[] {
    if (targets && targets.length > 0) return targets;
    if (target) return [target];
    return [];
  }

  private async gotoUrl(url: string): Promise<void> {
    await this.controller?.beforeOperation(`Navigate to ${url}`);
    const timeout = this.config.timeouts?.navigation ?? 15000;
    await this.page.goto(url, { waitUntil: "domcontentloaded", timeout });
    this.navigationActions++;
    await this.consentHandler.dismissIfPresent();
  }

  private async navigateToPage(pageName: string): Promise<void> {
    const url = this.resolvePageUrl(pageName);
    await this.gotoUrl(url);
  }

  private async goBack(): Promise<void> {
    await this.controller?.beforeOperation("Go back");
    const timeout = this.config.timeouts?.navigation ?? 10000;
    const response = await this.page.goBack({
      waitUntil: "domcontentloaded",
      timeout
    });
    if (response === null) {
      throw new FrameworkError(
        "PATH_FAILURE",
        "Unable to navigate back: no previous page in browser history",
        { action: "GO_BACK", website: this.config.name }
      );
    }
    this.navigationActions++;
  }

  private async verifyPage(pageName: string): Promise<void> {
    await this.controller?.beforeOperation(`Verify page ${pageName}`);
    const expectedUrl = this.resolvePageUrl(pageName);
    const timeout = this.config.timeouts?.assertion ?? 5000;
    try {
      await expect(this.page).toHaveURL(expectedUrl, { timeout });
    } catch (err) {
      throw new FrameworkError(
        "PATH_FAILURE",
        `Navigation verification failed for page "${pageName}". Expected "${expectedUrl}", got "${this.page.url()}"`,
        { action: "VERIFY_PAGE", website: this.config.name, cause: err }
      );
    }
  }

  public getActionsCount(): number {
    return this.navigationActions + this.actionExecutor.getActionsCount();
  }
}
