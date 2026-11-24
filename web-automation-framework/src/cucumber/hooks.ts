import fs from "fs";
import path from "path";
import {
  After,
  AfterAll,
  AfterStep,
  Before,
  BeforeStep,
  setDefaultTimeout,
  Status
} from "@cucumber/cucumber";
import { chromium } from "playwright";
import { FrameworkError } from "../errors/FrameworkError";
import { ExecutionController, parseDelay } from "../execution/ExecutionController";
import { TaskExecutor } from "../execution/TaskExecutor";
import { MappingLoader } from "../mapping/MappingLoader";
import { MappingValidator, PreparedStep } from "../mapping/MappingValidator";
import { extractScenario } from "../parsing/StepExtractor";
import { ExecutionMonitor } from "../reporting/ExecutionMonitor";
import { StepResolver } from "../resolver/StepResolver";
import { FrameworkWorld } from "./world";

const interactive = process.env.TEST_INTERACTIVE === "true";
const actionDelay = parseDelay(process.env.TEST_ACTION_DELAY_MS ?? "0");
// Interactive pauses can exceed Cucumber's timeout. Playwright timeouts stay bounded.
setDefaultTimeout(interactive || actionDelay > 0 ? -1 : 30 * 1000);

const sharedMonitor = new ExecutionMonitor();
const validator = new MappingValidator();
let resolver: StepResolver | undefined;
let executionStopped = false;

function recordPreflightStep(world: FrameworkWorld, step: PreparedStep): void {
  const resolved = "resolved" in step ? step.resolved : undefined;
  const failed = "error" in step ? step : undefined;
  const parsed = resolved?.parsed ?? failed?.parsed;
  const error = failed?.error;
  world.monitor.recordStep({
    stepText: step.input.source.text,
    semanticAction: resolved?.action ?? error?.details.action ?? parsed?.intent ?? error?.details.intent ?? "<unparsed>",
    parameters: resolved?.parameters ?? {},
    intent: parsed?.intent ?? error?.details.intent,
    parsedArguments: parsed?.arguments,
    source: step.input.source,
    website: world.website,
    status: error ? "FAIL" : "SKIP",
    locatorAttempts: [],
    actionsExecuted: 0,
    durationMs: 0,
    errorType: error?.category,
    errorMessage: error?.message
  });
}

Before(async function (this: FrameworkWorld, scenario) {
  if (executionStopped) return "skipped";
  if (interactive && process.env.CUCUMBER_WORKER_ID !== undefined) {
    throw new Error("Interactive execution requires serial Cucumber execution. Remove --parallel.");
  }
  if (interactive && !process.stdin.isTTY) {
    throw new Error("Interactive mode requires a terminal (TTY). Omit --interactive for unattended runs.");
  }

  const { siteKey, config, mappings } = new MappingLoader().load();
  validator.validateConfig(config, siteKey);
  resolver ??= new StepResolver();
  const extracted = extractScenario(scenario.gherkinDocument, scenario.pickle);
  const steps = validator.prepareScenario(extracted, resolver, config, mappings, siteKey);
  const failures = steps.flatMap((step) => "error" in step ? [step.error] : []);

  this.website = config.name;
  this.monitor = sharedMonitor;
  if (failures.length) {
    this.monitor.startScenario(config.name, extracted.name);
    for (const step of steps) recordPreflightStep(this, step);
    throw new FrameworkError(failures[0].category, failures.map((error) => error.message).join("\n"), failures[0].details);
  }

  validator.validateMappings(mappings, siteKey);
  for (const step of steps) {
    if ("resolved" in step) {
      const id = step.input.dispatchId ?? step.input.id;
      const group = this.preparedSteps.get(id) ?? [];
      group.push(step.resolved);
      this.preparedSteps.set(id, group);
    }
  }

  if (interactive || actionDelay > 0) {
    this.controller = new ExecutionController(actionDelay);
    if (interactive) {
      this.controller.attachTerminal();
      if (process.env.TEST_START_PAUSED === "true") this.controller.command("p");
    }
  }

  const headless = process.env.HEADLESS === undefined ? config.headless ?? false : process.env.HEADLESS === "true";
  this.browser = await chromium.launch({ headless: interactive ? false : headless });
  this.browser.on("disconnected", () => this.controller?.stop());
  this.context = await this.browser.newContext();
  this.page = await this.context.newPage();
  this.page.on("close", () => this.controller?.stop());

  this.monitor.startScenario(config.name, extracted.name);
  this.executor = new TaskExecutor({
    page: this.page,
    config,
    mappings,
    monitor: this.monitor,
    controller: this.controller
  });
});

BeforeStep(function (this: FrameworkWorld, { pickleStep }) {
  this.currentSteps = this.preparedSteps.get(pickleStep.id);
});

AfterStep(async function (this: FrameworkWorld, step) {
  if (step.result.status !== Status.FAILED || !this.page) return;
  const screenshotsDir = path.resolve(process.cwd(), "reports", "screenshots");
  fs.mkdirSync(screenshotsDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const site = (this.website || "site").replace(/[^a-zA-Z0-9_-]/g, "_");
  const filepath = path.join(screenshotsDir, [site, timestamp, process.pid, step.testStepId].join("_") + ".png");

  try {
    await this.page.screenshot({ path: filepath, fullPage: true });
    this.monitor.attachScreenshotToLastFailedStep(filepath);
    await this.attach(fs.readFileSync(filepath), "image/png");
  } catch {
    // The browser may already be closed.
  }
});

After(async function (this: FrameworkWorld) {
  if (this.controller?.isStopped) executionStopped = true;
  this.controller?.dispose();

  if (this.executor) {
    for (const step of [...this.preparedSteps.values()].flat()) {
      if (this.startedSteps.has(step)) continue;
      this.monitor.recordStep({
        stepText: step.parsed.source.text,
        semanticAction: step.action,
        parameters: step.parameters,
        intent: step.parsed.intent,
        parsedArguments: step.parsed.arguments,
        source: step.parsed.source,
        website: this.website,
        status: "SKIP",
        locatorAttempts: [],
        actionsExecuted: 0,
        durationMs: 0
      });
    }
  }

  const report = this.monitor?.finishScenario(this.executor?.getActionsCount() ?? 0);
  if (report) {
    report.controlWaitMs = this.controller?.waitMs ?? 0;
    report.assistedRun = this.controller?.assisted ?? false;
    console.log("\n" + this.monitor.formatScenarioSummary(report));
  }

  if (this.context) await this.context.close().catch(() => undefined);
  if (this.browser) await this.browser.close().catch(() => undefined);
});

AfterAll(function () {
  const reportsDir = path.resolve(process.cwd(), "reports");
  const worker = process.env.CUCUMBER_WORKER_ID;
  sharedMonitor.writeReports(worker === undefined ? reportsDir : path.join(reportsDir, "workers", worker));
});
