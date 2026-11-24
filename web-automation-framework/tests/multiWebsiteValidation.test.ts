import assert from "assert";
import path from "path";
import { chromium } from "playwright";
import { FrameworkError } from "../src/errors/FrameworkError";
import { TaskExecutor } from "../src/execution/TaskExecutor";
import { MappingLoader } from "../src/mapping/MappingLoader";
import { MappingValidator } from "../src/mapping/MappingValidator";
import { StepExtractor } from "../src/parsing/StepExtractor";
import { ExecutionMonitor } from "../src/reporting/ExecutionMonitor";
import { StepResolver } from "../src/resolver/StepResolver";
import { startTestServer } from "./testServer";

/**
 * Runs Phase 8 Multi-Website Validation tests (Tests 1 through 5)
 * against deterministic local web applications.
 */
async function runValidationSuite(): Promise<void> {
  const { server, baseUrl } = await startTestServer(0);
  const browser = await chromium.launch({ headless: true });

  const loader = new MappingLoader();
  const validator = new MappingValidator();
  const extractor = new StepExtractor();
  const resolver = new StepResolver();
  const monitor = new ExecutionMonitor();

  const shoppingFeature = extractor.extractFromFile(
    path.resolve(process.cwd(), "features/shopping.feature")
  );

  try {
    // Test 1: Same scenario, different DOM (Website A and Website B)
    for (const site of ["website-a", "website-b"]) {
      const loaded = loader.load(site);
      loaded.config.baseUrl = `${baseUrl}/${site}`;
      validator.validateConfig(loaded.config, site);
      validator.validateMappings(loaded.mappings, site);

      const coverage = validator.validateFeatureCoverage(
        [shoppingFeature],
        resolver,
        loaded.config,
        loaded.mappings,
        site
      );
      assert.strictEqual(coverage.valid, true);
      assert.strictEqual(coverage.coveragePercentage, 100);

      const context = await browser.newContext();
      const page = await context.newPage();
      monitor.startScenario(loaded.config.name, shoppingFeature.scenarios[0].name);
      const executor = new TaskExecutor({
        page,
        config: loaded.config,
        mappings: loaded.mappings,
        monitor
      });

      for (const step of coverage.steps) {
        if ("error" in step) throw step.error;
        await executor.executeStep(step.resolved);
      }

      const report = monitor.finishScenario(executor.getActionsCount());
      assert.strictEqual(report?.status, "PASS");
      await context.close();
      console.log(`PASS Test 1 (${site}): Same scenario executed on distinct DOM`);
    }

    // Test 2: Modified DOM -> fallback & LOCATION_FAILURE
    {
      const loaded = loader.load("website-a");
      loaded.config.baseUrl = `${baseUrl}/website-a`;
      loaded.config.timeouts = { action: 300, navigation: 5000, assertion: 300 };

      // Break all fallback locators for ADD_TO_CART
      const brokenMappings = structuredClone(loaded.mappings);
      brokenMappings.ADD_TO_CART = {
        type: "interaction",
        targets: [
          { strategy: "role", role: "button", name: "Broken Button" },
          { strategy: "testId", value: "broken-test-id" },
          { strategy: "css", value: ".broken-selector" }
        ],
        action: { type: "click" }
      };

      const context = await browser.newContext();
      const page = await context.newPage();
      monitor.startScenario("Website A (Modified DOM)", "Add product to cart");
      const executor = new TaskExecutor({
        page,
        config: loaded.config,
        mappings: brokenMappings,
        monitor
      });

      await executor.execute("OPEN_PRODUCT_PAGE", {}, "the user is on the product page");

      await assert.rejects(
        () =>
          executor.execute(
            "ADD_TO_CART",
            {},
            "the user adds a product to the cart"
          ),
        (err: unknown) =>
          err instanceof FrameworkError &&
          err.category === "LOCATION_FAILURE" &&
          err.details.locatorAttempts?.length === 3
      );

      const report = monitor.finishScenario(executor.getActionsCount());
      assert.strictEqual(report?.status, "FAIL");
      assert.strictEqual(report?.failure?.category, "LOCATION_FAILURE");
      assert.strictEqual(report?.totalActionsExecuted, 1);
      await context.close();
      console.log("PASS Test 2: Modified DOM triggered fallback attempts and LOCATION_FAILURE");
    }

    // Test 3: Unsupported functionality caught before execution
    {
      const loaded = loader.load("youtube");
      const coverage = validator.validateFeatureCoverage(
        [shoppingFeature],
        resolver,
        loaded.config,
        loaded.mappings,
        "youtube"
      );
      assert.strictEqual(coverage.valid, false);
      assert.ok(coverage.errors.some((e) => e.includes("[add_to_cart]")));
      console.log("PASS Test 3: Unsupported functionality detected pre-execution");
    }

    // Test 4: Incorrect navigation -> PATH_FAILURE
    {
      const loaded = loader.load("website-a");
      loaded.config.baseUrl = `${baseUrl}/website-a`;
      loaded.config.timeouts = { action: 500, navigation: 5000, assertion: 500 };

      const context = await browser.newContext();
      const page = await context.newPage();
      monitor.startScenario("Website A", "Verify incorrect navigation");
      const executor = new TaskExecutor({
        page,
        config: loaded.config,
        mappings: loaded.mappings,
        monitor
      });

      await executor.execute("NAVIGATE_TO_PAGE", { page: "inicial" });
      await assert.rejects(
        () => executor.execute("VERIFY_PAGE", { page: "cart" }),
        (err: unknown) =>
          err instanceof FrameworkError && err.category === "PATH_FAILURE"
      );

      const report = monitor.finishScenario(executor.getActionsCount());
      assert.strictEqual(report?.failure?.category, "PATH_FAILURE");
      await context.close();
      console.log("PASS Test 4: Incorrect navigation classified as PATH_FAILURE");
    }

    // Test 5: Third website added purely via configuration (Website C)
    {
      const loaded = loader.load("website-c");
      loaded.config.baseUrl = `${baseUrl}/website-c`;
      validator.validateConfig(loaded.config, "website-c");
      validator.validateMappings(loaded.mappings, "website-c");

      const context = await browser.newContext();
      const page = await context.newPage();
      monitor.startScenario(loaded.config.name, shoppingFeature.scenarios[0].name);
      const executor = new TaskExecutor({
        page,
        config: loaded.config,
        mappings: loaded.mappings,
        monitor
      });

      const steps = validator.prepareScenario(shoppingFeature.scenarios[0], resolver, loaded.config, loaded.mappings, loaded.siteKey);
      for (const step of steps) {
        if ("error" in step) throw step.error;
        await executor.executeStep(step.resolved);
      }

      const report = monitor.finishScenario(executor.getActionsCount());
      assert.strictEqual(report?.status, "PASS");
      await context.close();
      console.log("PASS Test 5 (website-c): Third website added purely via config");
    }

    const loaded = loader.load("continente");
    loaded.config.baseUrl = `${baseUrl}/continente`;
    const indexed = extractor.extract([
      "Feature: Choose a matching product",
      "Scenario: Select and add two units of the second match",
      'Given navigate page="inicial"',
      'When search query="Arroz"',
      'And select result "2"',
      'And add to cart',
      'And set quantity "2"',
      'Then verify cart count "1"',
      'When click element="cart link"',
      'Then verify cart contains "Arroz alternative"'
    ].join("\n"), "indexed.feature");
    const coverage = validator.validateFeatureCoverage([indexed], resolver, loaded.config, loaded.mappings, loaded.siteKey);
    assert.strictEqual(coverage.valid, true, coverage.errors.join("\n"));
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const executor = new TaskExecutor({ page, ...loaded });
      for (const step of coverage.steps) {
        if ("error" in step) throw step.error;
        await executor.executeStep(step.resolved);
      }
      assert.strictEqual(await page.locator("#minicart-products-container input.add-to-cart-quantity").inputValue(), "2");
    } finally {
      await context.close();
    }
    console.log("PASS Test 6 (continente): Select an indexed result and verify its quantity in the cart");
  } finally {
    await browser.close();
    server.close();
  }
}

runValidationSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});

