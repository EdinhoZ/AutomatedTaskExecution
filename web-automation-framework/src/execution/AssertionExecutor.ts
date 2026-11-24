import { expect } from "@playwright/test";
import { Locator, Page } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import { AssertionDefinition } from "../types";
import { interpolate } from "./ActionExecutor";

/**
 * Executes Playwright state and content assertions without website-specific logic.
 */
export class AssertionExecutor {
  private readonly page: Page;
  private readonly defaultTimeoutMs: number;

  constructor(page: Page, defaultTimeoutMs = 10000) {
    this.page = page;
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  public async execute(
    locator: Locator | undefined,
    assertion: AssertionDefinition,
    parameters: Record<string, string> = {},
    actionName = "unknown"
  ): Promise<void> {
    const timeout = assertion.timeoutMs ?? this.defaultTimeoutMs;
    const expectedValue = interpolate(assertion.value, parameters);

    try {
      switch (assertion.type) {
        case "visible":
          if (!locator) throw new Error("Locator required for visible assertion");
          await expect(locator).toBeVisible({ timeout });
          break;

        case "hidden":
          if (!locator) throw new Error("Locator required for hidden assertion");
          await expect(locator).toBeHidden({ timeout });
          break;

        case "enabled":
          if (!locator) throw new Error("Locator required for enabled assertion");
          await expect(locator).toBeEnabled({ timeout });
          break;

        case "textEquals":
          if (!locator) throw new Error("Locator required for textEquals assertion");
          await expect(locator).toHaveText(expectedValue, { timeout });
          break;

        case "containsText":
          if (!locator) throw new Error("Locator required for containsText assertion");
          await expect(locator).toContainText(expectedValue, { timeout });
          break;

        case "urlMatches": {
          const regex = new RegExp(expectedValue);
          try {
            await expect(this.page).toHaveURL(regex, { timeout });
          } catch (urlErr) {
            throw new FrameworkError(
              "PATH_FAILURE",
              `Expected URL to match "${expectedValue}", but current URL is "${this.page.url()}"`,
              { action: actionName, cause: urlErr }
            );
          }
          break;
        }

        default:
          throw new FrameworkError(
            "MAPPING_CONFIGURATION_ERROR",
            `Unsupported assertion type "${String(assertion.type)}"`,
            { action: actionName }
          );
      }
    } catch (err) {
      if (err instanceof FrameworkError) {
        throw err;
      }
      throw new FrameworkError(
        "ASSERTION_FAILURE",
        `Assertion "${assertion.type}" failed for "${actionName}": ${(err as Error).message}`,
        { action: actionName, cause: err }
      );
    }
  }
}

