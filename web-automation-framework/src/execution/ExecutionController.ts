import readline from "readline";

export function parseDelay(value: string): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 2147483647) {
    throw new Error("Delay must be an integer between 0 and 2147483647 milliseconds");
  }
  return Number(value);
}

/** Gates operations before locator resolution, so human pauses consume no action timeout. */
export class ExecutionController {
  private paused = false;
  private permits = 0;
  private stopped = false;
  private wake?: () => void;
  private terminal?: readline.Interface;
  public waitMs = 0;
  public assisted = false;

  constructor(public delayMs = 0, private readonly log: (message: string) => void = console.log) {
    parseDelay(String(delayMs));
  }

  public command(input: string): void {
    const command = input.trim().toLowerCase();
    if (command === "p" || command === "pause") {
      this.paused = true;
      this.permits = 0;
      this.assisted = true;
      this.log("Pause requested; the current operation will finish. Use the browser, then enter r or n.");
    } else if (command === "r" || command === "resume") {
      this.paused = false;
      this.permits = 0;
      this.log("Resuming.");
    } else if (command === "n" || command === "next") {
      this.paused = true;
      this.permits = 1;
      this.assisted = true;
      this.log("Running the next operation, then pausing.");
    } else if (command === "+" || command === "-") {
      this.delayMs = Math.max(0, Math.min(2147483647, this.delayMs + (command === "+" ? -250 : 250)));
      this.log(`Delay: ${this.delayMs}ms (+ faster, - slower).`);
    } else if (command.startsWith("delay ")) {
      try {
        this.delayMs = parseDelay(command.slice(6).trim());
        this.log(`Delay: ${this.delayMs}ms.`);
      } catch (err) {
        this.log((err as Error).message);
      }
    } else if (command === "q" || command === "quit") {
      this.stop();
    } else {
      this.log("Controls (press Enter): p pause | r resume | n next | + faster | - slower | delay <ms> | q quit | h help");
    }
    this.wake?.();
  }

  public attachTerminal(): void {
    if (!process.stdin.isTTY) throw new Error("Interactive mode requires a terminal (TTY)");
    this.terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
    this.terminal.on("line", line => this.command(line));
    this.terminal.on("SIGINT", () => this.stop());
    this.terminal.on("close", () => this.stop());
    this.log(`Interactive execution; delay ${this.delayMs}ms.`);
    this.command("h");
  }

  public stop(): void {
    this.stopped = true;
    this.wake?.();
  }

  public throwIfStopped(): void {
    if (this.stopped) throw new Error("Execution stopped by user or browser closure");
  }

  public get isStopped(): boolean {
    return this.stopped;
  }

  public dispose(): void {
    this.stop();
    this.terminal?.close();
    this.terminal = undefined;
  }

  public async beforeOperation(label: string): Promise<void> {
    this.throwIfStopped();
    const start = Date.now();
    if (this.terminal) this.log(`Next: ${label}`);
    try {
      while (true) {
        this.throwIfStopped();
        if (this.paused && this.permits > 0) {
          this.permits--;
          return;
        }
        const remaining = this.delayMs - (Date.now() - start);
        if (!this.paused && remaining <= 0) return;
        await new Promise<void>(resolve => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          this.wake = () => {
            if (timer) clearTimeout(timer);
            this.wake = undefined;
            resolve();
          };
          if (!this.paused) timer = setTimeout(this.wake, remaining);
        });
      }
    } finally {
      this.waitMs += Date.now() - start;
    }
  }
}
