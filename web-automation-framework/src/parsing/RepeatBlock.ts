import { compile, dialects } from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import { FrameworkError } from "../errors/FrameworkError";
import { describeSource, StepInput } from "./intents";
import { extractScenario, parseGherkin } from "./StepExtractor";

const repeatWording = "(?:repeat for each|repete para cada)";
export const repeatBlockPattern = new RegExp(`^${repeatWording}$`, "i");
export const ordinaryStepPattern = new RegExp(`^(?!${repeatWording}$)[\\s\\S]*$`, "i");

export function expandRepeatBlock(input: StepInput): StepInput[] {
  const { attachment, language, source } = input;
  function fail(message: string, cause?: unknown): never {
    throw new FrameworkError("STEP_MAPPING_ERROR", describeSource(source) + ": " + message, {
      source, stepText: source.text, reason: "malformed", cause
    });
  }

  if (!input.role) fail("A continuation step needs a preceding Given, When, or Then");
  if (!attachment || !("docString" in attachment)) fail("Repeat needs a doc string with steps and an Examples table");

  const dialect = dialects[language];
  if (!dialect) fail(`Unknown Gherkin dialect "${language}"`);
  const newId = IdGenerator.uuid();
  const prefix = [`# language: ${language}`, `${dialect.feature[0]}: Repeat`, `${dialect.scenarioOutline[0]}: Repeat`];
  const offset = (attachment.line ?? source.line + 1) - prefix.length;
  let document;
  try {
    document = parseGherkin([...prefix, attachment.docString].join("\n"), newId);
  } catch (cause) {
    const message = (cause as Error).message.replace(/\((\d+):(\d+)\)/g,
      (_, line: string, column: string) => `(${Number(line) + offset}:${column})`);
    fail("Invalid Gherkin in repeat block\n" + message, cause);
  }
  const children = document.feature?.children ?? [];
  const outline = children[0]?.scenario;
  if (children.length !== 1 || !outline?.steps.length || !outline.examples.length) {
    fail("Repeat needs one block of steps followed by Examples");
  }
  if (outline.steps.some((step) => repeatBlockPattern.test(step.text))) fail("Repeat blocks cannot be nested");

  const placeholders = new Set(outline.steps.flatMap((step) => {
    const tableValues = step.dataTable?.rows.flatMap((row) => row.cells.map((cell) => cell.value)) ?? [];
    const fields = [step.text, step.docString?.content ?? "", step.docString?.mediaType ?? "", ...tableValues];
    return fields.flatMap((field) => Array.from(field.matchAll(/<([^<>\r\n]+)>/g), ([, name]) => name));
  }));
  for (const examples of outline.examples) {
    const line = examples.location.line + offset;
    const headers = examples.tableHeader?.cells.map((cell) => cell.value) ?? [];
    if (!headers.length || !examples.tableBody.length) fail(`Examples at line ${line} needs a header and at least one data row`);
    const columns = new Set(headers);
    if (columns.size !== headers.length || columns.has("")) fail(`Examples at line ${line} needs unique, non-empty column names`);
    for (const name of placeholders) {
      if (!columns.has(name)) fail(`Examples at line ${line} is missing the "${name}" column`);
    }
  }

  return compile(document, source.filePath, newId).flatMap((pickle) => {
    const row = extractScenario(document, pickle);
    return row.steps.map((step): StepInput => ({
      ...step,
      dispatchId: input.id,
      source: { ...step.source, line: step.source.line + offset, exampleLine: row.line + offset }
    }));
  });
}
