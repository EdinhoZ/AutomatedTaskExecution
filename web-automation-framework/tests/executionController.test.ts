import assert from "assert";
import { ExecutionController, parseDelay } from "../src/execution/ExecutionController";
import { TaskExecutor } from "../src/execution/TaskExecutor";
import { Page } from "playwright";
import { spawnSync } from "child_process";

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const silent = () => {};

async function run(): Promise<void> {
  for (const value of ["-1", "1.5", "NaN", "", "Infinity", "2147483648"]) {
    assert.throws(() => parseDelay(value));
  }
  assert.strictEqual(parseDelay("0"), 0);
  const paced = new ExecutionController(70, silent);
  const start = Date.now();
  await paced.beforeOperation("paced");
  assert.ok(Date.now() - start >= 60, "Configured delay must be observed");
  assert.ok(paced.waitMs >= 60);

  const controller = new ExecutionController(10000, silent);
  controller.command("p");
  let completed = false;
  const waiting = controller.beforeOperation("paused").then(() => { completed = true; });
  await sleep(25);
  assert.strictEqual(completed, false);
  controller.command("n");
  await waiting;
  assert.strictEqual(controller.assisted, true);
  completed = false;
  const next = controller.beforeOperation("still paused").then(() => { completed = true; });
  await sleep(25);
  assert.strictEqual(completed, false, "Next must permit exactly one operation");
  controller.command("delay 0");
  controller.command("r");
  await next;
  controller.command("-");
  assert.strictEqual(controller.delayMs, 250);
  controller.command("+");
  assert.strictEqual(controller.delayMs, 0);
  controller.command("delay invalid");
  assert.strictEqual(controller.delayMs, 0);

  const changing = new ExecutionController(10000, silent);
  const changingWait = changing.beforeOperation("change live delay");
  changing.command("delay 0");
  await changingWait;

  controller.command("p");
  const stopped = controller.beforeOperation("stop during pause");
  controller.command("q");
  await assert.rejects(stopped, /Execution stopped/);
  controller.dispose();

  // Integration at the executor boundary: a single semantic search contains two
  // separately gated operations. Locator resolution must wait for the gate too.
  const calls: string[] = [];
  const locator = {
    count: async () => 1,
    fill: async () => { calls.push("fill"); },
    click: async () => { calls.push("click"); }
  };
  const page = { locator: () => { calls.push("resolve"); return locator; } } as unknown as Page;
  const stepping = new ExecutionController(0, silent);
  stepping.command("p");
  const executor = new TaskExecutor({
    page, config: { name: "local", baseUrl: "http://localhost", pages: {} },
    mappings: { SEARCH: { type: "composite", steps: [
      { type: "interaction", target: { strategy: "css", value: "input" }, action: { type: "fill", value: "query" } },
      { type: "interaction", target: { strategy: "css", value: "button" }, action: { type: "click" } }
    ] } }, controller: stepping
  });
  const search = executor.execute("SEARCH");
  await sleep(20);
  assert.deepStrictEqual(calls, []);
  stepping.command("n");
  await sleep(20);
  assert.deepStrictEqual(calls, ["resolve", "fill"]);
  stepping.command("n");
  await search;
  assert.deepStrictEqual(calls, ["resolve", "fill", "resolve", "click"]);
  stepping.dispose();
  // Exercise the actual wrapper/Cucumber boundary: custom flags must be removed
  // while ordinary Cucumber options still reach its CLI.
  const env = { ...process.env, TEST_INTERACTIVE: "false", TEST_ACTION_DELAY_MS: "0" };
  const dryRun = spawnSync(process.execPath, [
    "scripts/run-tests.cjs", "features/shopping.feature", "--delay=10", "--dry-run"
  ], { env, encoding: "utf8", timeout: 15000 });
  assert.strictEqual(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /1 scenario \(1 skipped\)/);
  for (const args of [["--delay", "-1"], ["--delay"], ["--delay=1.5"]]) {
    const invalid = spawnSync(process.execPath, ["scripts/run-tests.cjs", ...args], {
      env, encoding: "utf8", timeout: 15000
    });
    assert.strictEqual(invalid.status, 1);
    assert.match(invalid.stderr, /--delay requires/);
  }
  console.log("PASS: delay validation, pacing, live controls, cancellation, and composite action stepping");
}

run().catch(err => { console.error(err); process.exitCode = 1; });
