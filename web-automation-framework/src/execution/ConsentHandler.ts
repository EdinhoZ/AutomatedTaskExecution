import { Page } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import { ConsentConfig } from "../types";
import { ExecutionController } from "./ExecutionController";

/**
 * Config-driven handler for interrupting consent dialogs across websites.
 */
export class ConsentHandler {
  private readonly page: Page;
  private readonly config?: ConsentConfig;

  constructor(page: Page, config?: ConsentConfig, private readonly controller?: ExecutionController) {
    this.page = page;
    this.config = config;
  }

  public async dismissIfPresent(): Promise<boolean> {
    if (!this.config) return false;

    const {
      detectText,
      rejectButton,
      rejectSelector,
      preferencesSelector,
      timeoutMs = 10000,
      waitAfterDismissMs = 2000
    } = this.config;

    if (!rejectButton && !rejectSelector) return false;

    let consentDetected = false;
    let preferencesOpened = false;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      for (const frame of this.page.frames()) {
        if (detectText) {
          const title = frame.getByText(detectText, { exact: false }).first();
          if (await title.isVisible().catch(() => false)) {
            consentDetected = true;
          }
        }

        if (rejectButton) {
          const button = frame
            .getByRole("button", { name: rejectButton, exact: false })
            .first();

          if (await button.isVisible().catch(() => false)) {
            await this.controller?.beforeOperation("Dismiss consent");
            await button.click({ timeout: 5000 });
            await this.page.waitForTimeout(waitAfterDismissMs);
            return true;
          }
        }

        if (rejectSelector) {
          const element = frame.locator(rejectSelector).first();
          if (await element.isVisible().catch(() => false)) {
            await this.controller?.beforeOperation("Dismiss consent");
            await element.click({ timeout: 5000 });
            await this.page.waitForTimeout(waitAfterDismissMs);
            return true;
          }
        }

        if (preferencesSelector && !preferencesOpened) {
          const preferences = frame.locator(preferencesSelector).first();
          if (await preferences.isVisible().catch(() => false)) {
            await this.controller?.beforeOperation("Open consent preferences");
            await preferences.click({ timeout: 5000 });
            preferencesOpened = true;
            consentDetected = true;
          }
        }
      }

      if (!consentDetected && !preferencesSelector && Date.now() > deadline - timeoutMs + 3000) {
        return false;
      }

      await this.page.waitForTimeout(250);
    }

    if (consentDetected) {
      throw new FrameworkError(
        "ACTION_FAILURE",
        "Consent dialog detected, but could not be dismissed automatically"
      );
    }

    return false;
  }
}

