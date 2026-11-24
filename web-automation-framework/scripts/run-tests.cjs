// Consume framework options before forwarding all remaining arguments to Cucumber.
const { spawn } = require("child_process");
const path = require("path");
const args = process.argv.slice(2);
const forwarded = [];
const env = { ...process.env };
try {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--interactive") env.TEST_INTERACTIVE = "true";
    else if (arg === "--pause") {
      env.TEST_INTERACTIVE = "true";
      env.TEST_START_PAUSED = "true";
    } else if (arg === "--delay" || arg.startsWith("--delay=")) {
      const value = arg === "--delay" ? args[++i] : arg.slice(8);
      if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 2147483647) {
        throw new Error("--delay requires an integer between 0 and 2147483647 milliseconds");
      }
      env.TEST_ACTION_DELAY_MS = value;
    } else if (arg === "--site" || arg.startsWith("--site=")) {
      const value = arg === "--site" ? args[++i] : arg.slice(7);
      if (!value || !/^[a-zA-Z0-9_-]+$/.test(value)) {
        throw new Error("--site requires a valid site name (letters, numbers, hyphens, underscores)");
      }
      env.SITE = value;
    } else if (arg === "--feature" || arg.startsWith("--feature=")) {
      const value = arg === "--feature" ? args[++i] : arg.slice(10);
      if (!value || !/^[a-zA-Z0-9_-]+$/.test(value)) {
        throw new Error("--feature requires a valid feature name without path or extension");
      }
      forwarded.push("features/" + value + ".feature");
    } else forwarded.push(arg);
  }
  // Redrawing the progress bar hides terminal prompts and action labels.
  if (env.TEST_INTERACTIVE === "true") forwarded.push("--format", "progress");
  const cucumberRoot = path.dirname(require.resolve("@cucumber/cucumber/package.json"));
  const child = spawn(process.execPath, [path.join(cucumberRoot, "bin/cucumber.js"), ...forwarded], {
    stdio: "inherit", env
  });
  // The child handles terminal interrupts and closes the browser in its hooks.
  process.on("SIGINT", () => {});
  child.on("error", error => { console.error(error.message); process.exitCode = 1; });
  child.on("exit", code => { process.exitCode = code ?? 1; });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
