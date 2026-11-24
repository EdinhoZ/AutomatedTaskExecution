import { DataTable, defineStep } from "@cucumber/cucumber";
import { ordinaryStepPattern, repeatBlockPattern } from "../parsing/RepeatBlock";
import { FrameworkWorld } from "./world";

type Done = (error?: unknown) => void;

function executePreparedSteps(this: FrameworkWorld, attachmentOrDone: string | DataTable | Done) {
  const run = async () => {
    if (!this.currentSteps) throw new Error("Cucumber step was not prepared");
    for (const step of this.currentSteps) {
      this.startedSteps.add(step);
      await this.executor.executeStep(step);
    }
  };

  // Cucumber supplies a callback for a plain step at this arity. With an
  // attachment, it supplies the argument and expects a promise. The preflight
  // plan already contains the attachment from the same Cucumber pickle.
  if (typeof attachmentOrDone === "function") {
    void run().then(() => attachmentOrDone(), attachmentOrDone);
    return;
  }
  return run();
}

defineStep(ordinaryStepPattern, executePreparedSteps);
// A block can run many bounded Playwright operations within one Cucumber step.
defineStep(repeatBlockPattern, { timeout: -1 }, executePreparedSteps);
