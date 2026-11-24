import { Locator, Page } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import { ActionDefinition } from "../types";

/**
 * Replaces ${param} placeholders in strings using scenario/step parameters.
 */
export function interpolate(
  template: string | undefined,
  parameters: Record<string, string>
): string {
  if (!template) return "";
  return template.replace(/\$\{(\w+)\}/g, (_, key: string) =>
    Object.hasOwn(parameters, key) ? parameters[key] ?? "" : ""
  );
}

/**
 * Executes Playwright DOM interactions independently of website specifics.
 */
export class ActionExecutor {
  private readonly page: Page;
  private readonly defaultTimeoutMs: number;
  private actionsExecuted = 0;

  constructor(page: Page, defaultTimeoutMs = 5000) {
    this.page = page;
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  public async execute(
    locator: Locator | undefined,
    action: ActionDefinition,
    parameters: Record<string, string> = {},
    actionName = "unknown"
  ): Promise<void> {
    const timeout = this.defaultTimeoutMs;
    const value = interpolate(action.value, parameters);
    const key = interpolate(action.key ?? action.value, parameters);

    try {
      switch (action.type) {
        case "click":
          if (!locator) throw new Error("Locator required for click");
          await locator.click({ timeout });
          break;

        case "fill":
          if (!locator) throw new Error("Locator required for fill");
          await locator.fill(value, { timeout });
          break;

        case "press":
          if (!locator) throw new Error("Locator required for press");
          await locator.press(key, { timeout });
          break;

        case "pressKey":
          await this.page.keyboard.press(key);
          break;

        case "select":
          if (!locator) throw new Error("Locator required for select");
          await locator.selectOption(value, { timeout });
          break;

        case "check":
          if (!locator) throw new Error("Locator required for check");
          await locator.check({ timeout });
          break;

        case "uncheck":
          if (!locator) throw new Error("Locator required for uncheck");
          await locator.uncheck({ timeout });
          break;

        case "hover":
          if (!locator) throw new Error("Locator required for hover");
          await locator.hover({ timeout });
          break;

        default:
          throw new FrameworkError(
            "MAPPING_CONFIGURATION_ERROR",
            `Unsupported interaction action "${String(action.type)}"`,
            { action: actionName }
          );
      }

      this.actionsExecuted++;
    } catch (err) {
      if (err instanceof FrameworkError) {
        throw err;
      }
      throw new FrameworkError(
        "ACTION_FAILURE",
        `Failed to execute "${action.type}" for action "${actionName}": ${(err as Error).message}`,
        { action: actionName, cause: err }
      );
    }
  }

  public getActionsCount(): number {
    return this.actionsExecuted;
  }
}

