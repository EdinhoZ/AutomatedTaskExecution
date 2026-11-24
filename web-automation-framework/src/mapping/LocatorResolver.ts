import { FrameLocator, Locator, Page } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import {
  LocatorAttemptRecord,
  LocatorScope,
  LocatorTarget
} from "../types";

export interface ResolvedLocatorResult {
  locator: Locator;
  successfulTarget: LocatorTarget;
  successfulDescription: string;
  attempts: LocatorAttemptRecord[];
}

export interface ResolveOptions {
  actionName?: string;
  waitMs?: number;
}

type SearchRoot = Page | FrameLocator | Locator;

/**
 * Resolves declarative locator targets (with scoping, child chaining, and fallbacks)
 * into Playwright Locator instances while detecting missing or ambiguous matches.
 */
export class LocatorResolver {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  public describeTarget(target: LocatorTarget): string {
    const base =
      target.strategy === "role"
        ? `role: ${target.role}${target.name !== undefined ? ` / ${target.name}` : ""}`
        : `${target.strategy}: ${target.value}`;

    const scopePart = target.scope
      ? ` (inside ${this.describeScope(target.scope)})`
      : "";
    const childPart = target.child ? ` -> ${target.child}` : "";

    const indexPart = target.index === undefined ? "" : ` [match ${target.index}]`;
    return `${base}${childPart}${scopePart}${indexPart}`;
  }

  private describeScope(scope: LocatorScope): string {
    if (scope.frame) {
      return `frame(${scope.frame})`;
    }
    return scope.strategy === "role"
      ? `role(${scope.role}${scope.name ? `, ${scope.name}` : ""})`
      : `${scope.strategy}(${scope.value})`;
  }

  public buildLocator(target: LocatorTarget): Locator {
    let root: SearchRoot = this.page;

    if (target.scope) {
      if (target.scope.frame) {
        root = this.page.frameLocator(target.scope.frame);
      } else {
        root = this.applyStrategy(this.page, target.scope);
      }
    }

    let locator = this.applyStrategy(root, target);
    if (target.child) {
      locator = locator.locator(target.child);
    }
    if (target.index === undefined) return locator;
    if (typeof target.index !== "number" || !Number.isSafeInteger(target.index) || target.index < 1 || target.first) {
      throw new FrameworkError("MAPPING_CONFIGURATION_ERROR", "Locator index must be a positive integer and cannot be combined with first");
    }
    return locator.nth(target.index - 1);
  }

  private applyStrategy(
    root: SearchRoot,
    spec: Pick<LocatorTarget, "strategy" | "value" | "role" | "name" | "exact">
  ): Locator {
    switch (spec.strategy) {
      case "role": {
        if (!spec.role) {
          throw new FrameworkError(
            "MAPPING_CONFIGURATION_ERROR",
            "Role locator requires a 'role' property"
          );
        }
        const options: { name?: string; exact?: boolean } = {};
        if (spec.name !== undefined) {
          options.name = spec.name;
          options.exact = spec.exact ?? true;
        }
        return root.getByRole(
          spec.role as Parameters<Page["getByRole"]>[0],
          options
        );
      }

      case "text":
        return root.getByText(spec.value ?? "", { exact: spec.exact ?? false });

      case "testId":
        return root.getByTestId(spec.value ?? "");

      case "placeholder":
        return root.getByPlaceholder(spec.value ?? "", {
          exact: spec.exact ?? false
        });

      case "label":
        return root.getByLabel(spec.value ?? "", {
          exact: spec.exact ?? false
        });

      case "css":
        return root.locator(spec.value ?? "");

      case "xpath": {
        const val = spec.value ?? "";
        const expr = val.startsWith("xpath=") ? val : `xpath=${val}`;
        return root.locator(expr);
      }

      default:
        throw new FrameworkError(
          "MAPPING_CONFIGURATION_ERROR",
          `Unknown locator strategy: ${String(spec.strategy)}`
        );
    }
  }

  public async resolve(
    targetOrTargets: LocatorTarget | LocatorTarget[],
    options: ResolveOptions = {}
  ): Promise<ResolvedLocatorResult> {
    const targets = Array.isArray(targetOrTargets)
      ? targetOrTargets
      : [targetOrTargets];

    if (targets.length === 0) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `No locator targets provided${options.actionName ? ` for "${options.actionName}"` : ""}`,
        { action: options.actionName }
      );
    }

    const waitMs = options.waitMs ?? 0;
    const deadline = Date.now() + waitMs;
    let finalAttempts: LocatorAttemptRecord[] = [];

    do {
      finalAttempts = [];
      let hadAmbiguousOnly = false;

      for (const target of targets) {
        const description = this.describeTarget(target);

        let locator: Locator;
        try {
          locator = this.buildLocator(target);
        } catch (err) {
          if (err instanceof FrameworkError) throw err;
          finalAttempts.push({
            strategy: target.strategy,
            description,
            outcome: "error",
            error: (err as Error).message
          });
          continue;
        }

        let count = 0;
        try {
          count = await locator.count();
        } catch (err) {
          finalAttempts.push({
            strategy: target.strategy,
            description,
            outcome: "error",
            error: (err as Error).message
          });
          continue;
        }

        if (count === 1) {
          finalAttempts.push({
            strategy: target.strategy,
            description,
            outcome: "matched",
            matchCount: 1
          });
          return {
            locator: target.first ? locator.first() : locator,
            successfulTarget: target,
            successfulDescription: description,
            attempts: finalAttempts
          };
        }

        if (count > 1) {
          if (target.first) {
            finalAttempts.push({
              strategy: target.strategy,
              description,
              outcome: "matched",
              matchCount: count
            });
            return {
              locator: locator.first(),
              successfulTarget: target,
              successfulDescription: `${description} [first of ${count}]`,
              attempts: finalAttempts
            };
          }

          hadAmbiguousOnly = true;
          finalAttempts.push({
            strategy: target.strategy,
            description,
            outcome: "ambiguous",
            matchCount: count
          });
          continue;
        }

        finalAttempts.push({
          strategy: target.strategy,
          description,
          outcome: "not_found",
          matchCount: 0
        });
      }

      // If ambiguity occurred and no fallback matched, waiting won't resolve ambiguity
      if (hadAmbiguousOnly && finalAttempts.every((a) => a.outcome !== "not_found")) {
        break;
      }

      if (Date.now() < deadline) {
        await this.page.waitForTimeout(150);
      }
    } while (Date.now() < deadline);

    const summary = finalAttempts
      .map(
        (a, idx) =>
          `  ${idx + 1}. ${a.description} -> ${a.outcome}${
            a.matchCount !== undefined ? ` (${a.matchCount})` : ""
          }`
      )
      .join("\n");

    throw new FrameworkError(
      "LOCATION_FAILURE",
      `Unable to uniquely locate element${
        options.actionName ? ` for "${options.actionName}"` : ""
      }.\nLocators attempted:\n${summary}`,
      {
        action: options.actionName,
        locatorAttempts: finalAttempts
      }
    );
  }
}

