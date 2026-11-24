import fs from "fs";
import path from "path";
import { FrameworkError } from "../errors/FrameworkError";
import { LocatorAttemptRecord, StepExecutionRecord } from "../types";

export interface ScenarioReport {
  website: string;
  scenario: string;
  status: "PASS" | "FAIL";
  steps: StepExecutionRecord[];
  totalActionsExecuted: number;
  durationMs: number;
  controlWaitMs?: number;
  assistedRun?: boolean;
  failure?: {
    category: string;
    action: string;
    message: string;
    locatorAttempts: LocatorAttemptRecord[];
    screenshotPath?: string;
  };
}

export interface ExecutionSummaryReport {
  generatedAt: string;
  metrics: {
    totalScenarios: number;
    passedScenarios: number;
    failedScenarios: number;
    scenarioPassRate: number;
    totalSteps: number;
    passedSteps: number;
    failedSteps: number;
    skippedSteps: number;
    locatorAttemptsTotal: number;
    locatorSuccessRate: number;
    totalActionsExecuted: number;
    totalDurationMs: number;
  };
  scenarios: ScenarioReport[];
}

/**
 * Collects step-level execution telemetry, error classifications, locator attempts,
 * and generates both machine-readable (JSON) and human-readable reports.
 */
export class ExecutionMonitor {
  private readonly scenarios: ScenarioReport[] = [];
  private currentScenario: {
    website: string;
    scenario: string;
    startTime: number;
    steps: StepExecutionRecord[];
  } | null = null;

  public startScenario(website: string, scenario: string): void {
    this.currentScenario = {
      website,
      scenario,
      startTime: Date.now(),
      steps: []
    };
  }

  public recordStep(record: StepExecutionRecord): void {
    if (!this.currentScenario) return;
    this.currentScenario.steps.push(record);
  }

  public attachScreenshotToLastFailedStep(screenshotPath: string): void {
    if (!this.currentScenario) return;
    const lastFailed = [...this.currentScenario.steps]
      .reverse()
      .find((s) => s.status === "FAIL");
    if (lastFailed) {
      lastFailed.screenshotPath = screenshotPath;
    }
    const existing = this.scenarios[this.scenarios.length - 1];
    if (existing && existing.failure && !existing.failure.screenshotPath) {
      existing.failure.screenshotPath = screenshotPath;
    }
  }

  public finishScenario(totalActionsExecuted: number): ScenarioReport | null {
    if (!this.currentScenario) return null;

    const failedStep = this.currentScenario.steps.find(
      (s) => s.status === "FAIL"
    );

    const report: ScenarioReport = {
      website: this.currentScenario.website,
      scenario: this.currentScenario.scenario,
      status: failedStep ? "FAIL" : "PASS",
      steps: this.currentScenario.steps,
      totalActionsExecuted,
      durationMs: Date.now() - this.currentScenario.startTime,
      failure: failedStep
        ? {
            category: failedStep.errorType || "ASSERTION_FAILURE",
            action: failedStep.semanticAction,
            message: failedStep.errorMessage || "Unknown error",
            locatorAttempts: failedStep.locatorAttempts,
            screenshotPath: failedStep.screenshotPath
          }
        : undefined
    };

    this.scenarios.push(report);
    this.currentScenario = null;
    return report;
  }

  public formatScenarioSummary(report: ScenarioReport): string {
    const lines: string[] = [];
    lines.push(`Website: ${report.website}`);
    lines.push(`Scenario: ${report.scenario}`);
    lines.push("");

    for (const step of report.steps) {
      lines.push(`${step.status} - ${step.semanticAction}`);
      if (step.source) {
        const row = step.source.exampleLine === undefined ? "" : ` [example row at line ${step.source.exampleLine}]`;
        lines.push(`  ${step.source.filePath}:${step.source.line} ${step.source.keyword} ${step.stepText}${row}`);
      }
      if (step.intent) {
        const argumentsText = step.parsedArguments ? ` ${JSON.stringify(step.parsedArguments)}` : "";
        lines.push(`  Intent ${step.intent}${argumentsText}`);
      }
      if (step.errorMessage) lines.push(`  ${step.errorMessage}`);
    }

    if (report.failure) {
      lines.push("");
      lines.push(`Failure: ${report.failure.category}`);
      lines.push("");
      lines.push(`Action: ${report.failure.action}`);
      if (report.failure.locatorAttempts.length > 0) {
        lines.push("");
        lines.push("Locators attempted:");
        report.failure.locatorAttempts.forEach((attempt, idx) => {
          lines.push(
            `  ${idx + 1}. ${attempt.description} (${attempt.outcome}${
              attempt.matchCount !== undefined ? `: ${attempt.matchCount}` : ""
            })`
          );
        });
      }
      if (report.failure.screenshotPath) {
        lines.push(`Screenshot: ${report.failure.screenshotPath}`);
      }
    }

    lines.push("");
    lines.push(`Actions executed: ${report.totalActionsExecuted}`);
    lines.push(`Duration: ${report.durationMs}ms`);
    if (report.controlWaitMs || report.assistedRun) {
      lines.push(`Execution control wait: ${report.controlWaitMs ?? 0}ms`);
      lines.push(`Manually assisted: ${report.assistedRun ? "yes" : "no"}`);
    }
    return lines.join("\n");
  }

  public buildSummaryReport(): ExecutionSummaryReport {
    const totalScenarios = this.scenarios.length;
    const passedScenarios = this.scenarios.filter((s) => s.status === "PASS").length;
    const failedScenarios = totalScenarios - passedScenarios;

    const allSteps = this.scenarios.flatMap((s) => s.steps);
    const totalSteps = allSteps.length;
    const passedSteps = allSteps.filter((s) => s.status === "PASS").length;
    const failedSteps = allSteps.filter((s) => s.status === "FAIL").length;
    const skippedSteps = allSteps.filter((s) => s.status === "SKIP").length;

    const stepsWithLocators = allSteps.filter(
      (s) => s.locatorAttempts.length > 0
    );
    const locatorSuccessCount = stepsWithLocators.filter(
      (s) => Boolean(s.successfulLocator)
    ).length;

    const totalActionsExecuted = this.scenarios.reduce(
      (acc, s) => acc + s.totalActionsExecuted,
      0
    );
    const totalDurationMs = this.scenarios.reduce(
      (acc, s) => acc + s.durationMs,
      0
    );

    return {
      generatedAt: new Date().toISOString(),
      metrics: {
        totalScenarios,
        passedScenarios,
        failedScenarios,
        scenarioPassRate:
          totalScenarios === 0
            ? 0
            : Math.round((passedScenarios / totalScenarios) * 100),
        totalSteps,
        passedSteps,
        failedSteps,
        skippedSteps,
        locatorAttemptsTotal: allSteps.reduce(
          (acc, s) => acc + s.locatorAttempts.length,
          0
        ),
        locatorSuccessRate:
          stepsWithLocators.length === 0
            ? 100
            : Math.round((locatorSuccessCount / stepsWithLocators.length) * 100),
        totalActionsExecuted,
        totalDurationMs
      },
      scenarios: this.scenarios
    };
  }

  public writeReports(reportsDir = path.resolve(process.cwd(), "reports")): void {
    if (!fs.existsSync(reportsDir)) {
      fs.mkdirSync(reportsDir, { recursive: true });
    }

    const summary = this.buildSummaryReport();
    const jsonPath = path.join(reportsDir, "execution-report.json");
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf-8");

    const textSections = this.scenarios.map((s) => this.formatScenarioSummary(s));
    textSections.push(
      [
        "=== Overall Metrics ===",
        `Scenarios: ${summary.metrics.passedScenarios}/${summary.metrics.totalScenarios} passed (${summary.metrics.scenarioPassRate}%)`,
        `Steps: ${summary.metrics.passedSteps} passed, ${summary.metrics.failedSteps} failed, ${summary.metrics.skippedSteps} skipped`,
        `Locator Success Rate: ${summary.metrics.locatorSuccessRate}%`,
        `Total Actions Executed: ${summary.metrics.totalActionsExecuted}`,
        `Total Duration: ${summary.metrics.totalDurationMs}ms`
      ].join("\n")
    );

    const txtPath = path.join(reportsDir, "execution-report.txt");
    fs.writeFileSync(txtPath, textSections.join("\n\n---\n\n"), "utf-8");
  }

  public static classifyError(err: unknown): {
    category: string;
    message: string;
    locatorAttempts: LocatorAttemptRecord[];
  } {
    if (err instanceof FrameworkError) {
      return {
        category: err.category,
        message: err.message,
        locatorAttempts: (err.details.locatorAttempts ||
          []) as LocatorAttemptRecord[]
      };
    }

    const message = err instanceof Error ? err.message : String(err);
    return {
      category: "ACTION_FAILURE",
      message,
      locatorAttempts: []
    };
  }
}

