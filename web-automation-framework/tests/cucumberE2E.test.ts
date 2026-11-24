import assert from "assert";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { ExecutionSummaryReport } from "../src/reporting/ExecutionMonitor";
import { startTestServer } from "./testServer";

const reportsDir = path.resolve("reports");
const cucumberPackage = require.resolve("@cucumber/cucumber/package.json");
const cucumber = path.join(path.dirname(cucumberPackage), require(cucumberPackage).bin["cucumber-js"]);

function runCucumber(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cucumber, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

function readReport(directory = reportsDir): ExecutionSummaryReport {
  assert.ok(fs.existsSync(path.join(directory, "execution-report.txt")));
  return JSON.parse(fs.readFileSync(path.join(directory, "execution-report.json"), "utf-8"));
}

async function runCucumberE2E(): Promise<void> {
  const { server, baseUrl } = await startTestServer(0);
  let fixtureDirectory: string | undefined;
  let fixturePath: string | undefined;

  function siteEnvironment(site: string): NodeJS.ProcessEnv {
    return { ...process.env, SITE: site, BASE_URL: baseUrl + "/" + site, HEADLESS: "true" };
  }

  try {
    for (const site of ["website-a", "website-b", "website-c"]) {
      const run = await runCucumber(["features/shopping.feature", "--format", "progress"], siteEnvironment(site));
      assert.strictEqual(run.code, 0, run.output);

      const report = readReport();
      assert.strictEqual(report.metrics.passedScenarios, 1);
      assert.strictEqual(report.metrics.failedScenarios, 0);
      assert.strictEqual(report.metrics.scenarioPassRate, 100);
      assert.deepStrictEqual(report.scenarios[0].steps.map((step) => step.intent), ["open_product_page", "add_to_cart", "verify_cart"]);
      assert.strictEqual(report.scenarios[0].steps[1].stepText, "add to cart");
      assert.strictEqual(report.scenarios[0].steps[1].source?.line, 7);
      console.log("PASS: unchanged shopping scenario on " + site);
    }

    const collection = await runCucumber([
      "features/continente_cart.feature", "features/continente_collection.feature", "--format", "progress"
    ], siteEnvironment("continente"));
    assert.strictEqual(collection.code, 0, collection.output);
    const collectionReport = readReport();
    assert.strictEqual(collectionReport.metrics.passedScenarios, 2);
    const cart = collectionReport.scenarios.find(({ scenario }) => scenario.startsWith("Adicionar quatro") || scenario.startsWith("Add four"));
    assert.ok(cart);
    const searches = cart.steps.filter(({ intent }) => intent === "search");
    assert.deepStrictEqual(searches.map(({ parsedArguments }) => parsedArguments?.query), ["leite", "pão de forma", "arroz", "azeite"]);
    assert.deepStrictEqual(searches.map(({ source }) => source?.exampleLine), [15, 16, 17, 18]);
    assert.deepStrictEqual(cart.steps.filter(({ intent }) => intent === "verify_cart_item")
      .map(({ parsedArguments }) => parsedArguments?.query), ["Leite", "Pão", "Arroz", "Azeite"]);
    console.log("PASS: all four products remain in one Continente cart");

    fixtureDirectory = fs.mkdtempSync(path.join(reportsDir, "cucumber-e2e-"));
    fixturePath = path.join(fixtureDirectory, "dispatch.feature");
    const fixture = [
      "Feature: Generic dispatch",
      "  @attachments",
      "  Scenario Outline: Dispatch attachments",
      '    Given navigate page="inicial"',
      '    When fill element="search box"',
      '      """',
      "      value from a doc string",
      '      """',
      "    And fill",
      "      | element | search box |",
      "      | value   | <query>    |",
      '    And click element="submit search"',
      '    Then verify visible element="search results"',
      "    Examples:",
      "      | query     |",
      "      | João      |",
      "",
      "  @unsupported",
      "  Scenario: Invalid later steps stop preflight",
      '    Given navigate page="inicial"',
      "    When I invent an operation",
      '    And click element="missing"',
      "",
      "  @browser_failure",
      "  Scenario: Failed browser step retains its screenshot",
      '    Given navigate page="inicial"',
      '    Then verify visible element="search results"',
      '    And verify page page="inicial"',
      "",
      "  @parallel",
      "  Scenario: First parallel scenario",
      '    Given navigate page="inicial"',
      '    Then verify page page="inicial"',
      "",
      "  @parallel",
      "  Scenario: Second parallel scenario",
      '    Given navigate page="product"',
      '    Then verify page page="product"',
      "",
      "  @repeat",
      "  Scenario: Repeat ordinary search actions",
      '    Given navigate page="inicial"',
      '    When repeat for each',
      '      """',
      '      When fill',
      '        | element | search box |',
      '        | value   | <title>    |',
      '      And click element="submit search"',
      '      Then verify search results',
      '      Examples:',
      '        | title                |',
      '        | Playwright tutorial  |',
      '        | Gherkin "quickstart" |',
      '      """',
      "",
      "  @repeat_failure",
      "  Scenario: Stop at the first failed repeat row",
      '    Given navigate page="inicial"',
      '    When repeat for each',
      '      """',
      '      Then verify page page="<destination>"',
      '      Examples:',
      '        | destination |',
      '        | inicial     |',
      '        | product     |',
      '        | inicial     |',
      '      """',
      '    Then verify page page="inicial"'
    ];
    fs.writeFileSync(fixturePath, fixture.join("\n"), "utf-8");

    const relativePath = path.relative(process.cwd(), fixturePath).split(path.sep).join("/");
    const runTag = (tag: string, env = siteEnvironment("website-b")) =>
      runCucumber([relativePath, "--tags", tag, "--format", "progress"], env);

    const attachments = await runTag("@attachments");
    assert.strictEqual(attachments.code, 0, attachments.output);
    const dispatched = readReport().scenarios[0];
    assert.strictEqual(dispatched.status, "PASS");
    assert.strictEqual(dispatched.steps.length, 5);
    assert.deepStrictEqual(dispatched.steps[1].parsedArguments, { element: "search box", value: "value from a doc string" });
    assert.deepStrictEqual(dispatched.steps[2].parsedArguments, { element: "search box", value: "João" });
    assert.deepStrictEqual(dispatched.steps[3].parsedArguments, { element: "submit search" });
    console.log("PASS: the generic callback executes plain steps, a doc string, and an expanded table");

    const repeated = await runTag("@repeat");
    assert.strictEqual(repeated.code, 0, repeated.output);
    assert.deepStrictEqual(readReport().scenarios[0].steps.filter(({ intent }) => intent === "fill")
      .map(({ parsedArguments }) => parsedArguments?.value), ["Playwright tutorial", 'Gherkin "quickstart"']);
    console.log("PASS: repeat blocks accept generic actions and literal quotes in table arguments");

    const repeatFailure = await runTag("@repeat_failure");
    assert.strictEqual(repeatFailure.code, 1, repeatFailure.output);
    const stopped = readReport().scenarios[0];
    assert.deepStrictEqual(stopped.steps.map(({ status }) => status), ["PASS", "PASS", "FAIL", "SKIP", "SKIP"]);
    assert.deepStrictEqual(stopped.steps.slice(1, 4).map(({ parameters }) => parameters.page), ["inicial", "product", "inicial"]);
    assert.ok(stopped.failure?.screenshotPath && fs.existsSync(stopped.failure.screenshotPath));
    console.log("PASS: repeat blocks stop on a failing row and report skipped operations");

    const blocked = await runTag("@unsupported", {
      ...siteEnvironment("website-b"),
      PLAYWRIGHT_BROWSERS_PATH: path.join(fixtureDirectory, "missing-browser")
    });
    assert.strictEqual(blocked.code, 1, blocked.output);
    assert.match(blocked.output, /dispatch\.feature:21.*Unsupported Gherkin wording/);
    assert.match(blocked.output, /dispatch\.feature:22.*CLICK_ELEMENT.*Element "missing"/);
    assert.doesNotMatch(blocked.output, /Executable doesn't exist/);
    const preflight = readReport().scenarios[0];
    assert.strictEqual(preflight.status, "FAIL");
    assert.strictEqual(preflight.totalActionsExecuted, 0);
    assert.deepStrictEqual(preflight.steps.map((step) => step.status), ["SKIP", "FAIL", "FAIL"]);
    assert.strictEqual(preflight.steps[2].intent, "click");
    console.log("PASS: preflight reports all invalid lines before browser launch");

    const failure = await runTag("@browser_failure");
    assert.strictEqual(failure.code, 1, failure.output);
    const failed = readReport().scenarios[0];
    assert.deepStrictEqual(failed.steps.map((step) => step.status), ["PASS", "FAIL", "SKIP"]);
    assert.strictEqual(failed.steps[1].source?.line, 27);
    assert.ok(failed.failure?.screenshotPath && fs.existsSync(failed.failure.screenshotPath));
    console.log("PASS: browser failures retain the screenshot, source line, and skipped steps");

    const parallel = await runCucumber([relativePath, "--tags", "@parallel", "--parallel", "2", "--format", "progress"], siteEnvironment("website-b"));
    assert.strictEqual(parallel.code, 0, parallel.output);
    const concurrentReports = ["0", "1"].flatMap((worker) => readReport(path.join(reportsDir, "workers", worker)).scenarios);
    assert.deepStrictEqual(concurrentReports.map((report) => report.scenario).sort(), ["First parallel scenario", "Second parallel scenario"]);
    assert.ok(concurrentReports.every((report) => report.status === "PASS"));
    console.log("PASS: parallel workers preserve both scenario reports");
  } finally {
    if (fixturePath && fs.existsSync(fixturePath)) fs.unlinkSync(fixturePath);
    if (fixtureDirectory) fs.rmdirSync(fixtureDirectory);
    server.close();
  }
}

runCucumberE2E().catch((err) => {
  console.error(err);
  process.exit(1);
});
