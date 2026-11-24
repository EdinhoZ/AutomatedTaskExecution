import fs from "fs";
import path from "path";
import yaml from "js-yaml";
import { FrameworkError } from "../errors/FrameworkError";
import { describeSource, Intent, intentContract, isIntent, ParsedStep, StepInput } from "./intents";

type Token = { kind: "word" | "quoted" | "equals"; value: string };
type Atom = { argument: string } | { words: string[][]; optional: boolean };
interface Form {
  intent: Intent;
  atoms: Atom[];
}

const normalizeWord = (word: string): string => word.normalize("NFC").toLowerCase();
const argumentName = /^[a-z][a-zA-Z0-9_]*$/;

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object");
  return value as Record<string, unknown>;
}

function compileLocale(value: unknown): Form[] {
  const locale = asObject(value);
  const vocabulary = new Map<string, string[][]>();
  for (const [key, words] of Object.entries(asObject(locale.vocabulary))) {
    if (!argumentName.test(key) || !Array.isArray(words) || words.length === 0) {
      throw new Error("Invalid vocabulary entry " + key);
    }
    const alternatives = words.map((word: unknown) => {
      if (typeof word !== "string" || !/^[\p{L}\p{M}\p{N}-]+(?:\s+[\p{L}\p{M}\p{N}-]+)*$/u.test(word)) {
        throw new Error("Invalid vocabulary alternative in " + key);
      }
      return normalizeWord(word).split(/\s+/u);
    });
    if (new Set(alternatives.map((words) => words.join(" "))).size !== alternatives.length) {
      throw new Error("Duplicate vocabulary alternative in " + key);
    }
    vocabulary.set(key, alternatives);
  }

  const forms = Object.entries(asObject(locale.forms)).flatMap(([intent, patterns]) => {
    if (!isIntent(intent) || !Array.isArray(patterns) || patterns.length === 0) {
      throw new Error("Invalid forms for intent " + intent);
    }
    return patterns.map((pattern: unknown): Form => {
      if (typeof pattern !== "string") throw new Error("Expected a form string for " + intent);
      const argumentsSeen = new Set<string>();
      const atoms = pattern.trim().split(/\s+/u).map((part): Atom => {
        const name = part.slice(1).replace(/\?$/, "");
        if (part === "$" + name && intentContract(intent).arguments.includes(name) && !argumentsSeen.has(name)) {
          argumentsSeen.add(name);
          return { argument: name };
        }
        const optional = part.endsWith("?");
        const words = vocabulary.get(name);
        if (part.startsWith("%") && words) return { words, optional };
        throw new Error("Invalid form atom " + part + " in " + intent);
      });
      if (!atoms.some((atom) => "words" in atom && !atom.optional)) throw new Error("Form needs a required vocabulary entry");
      return { intent, atoms };
    });
  });
  if (forms.length === 0) throw new Error("Expected at least one form");
  return forms;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const chunks = /\s+|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|“(?:\\[\s\S]|[^”\\])*”|‘(?:\\[\s\S]|[^’\\])*’|=|[^\s"'“”‘’=]+/uy;
  let consumed = 0;
  let chunk: RegExpExecArray | null;
  while ((chunk = chunks.exec(text))) {
    consumed = chunks.lastIndex;
    const raw = chunk[0];
    const first = raw[0];
    if (/\s/u.test(first)) continue;
    if ("\"'“‘".includes(first)) {
      const delimiter = raw[raw.length - 1];
      const value = raw.slice(1, -1).replace(/\\([\s\S])/g, (escape, next: string) =>
        next === delimiter || next === "\\" ? next : escape
      );
      tokens.push({ kind: "quoted", value });
    } else {
      tokens.push({ kind: first === "=" ? "equals" : "word", value: normalizeWord(raw) });
    }
  }
  if (consumed !== text.length) throw new Error("Unmatched or misplaced quotation mark");
  return tokens;
}

function readText(text: string): { tokens: Token[]; named: [string, string][] } {
  const tokens = tokenize(text);
  const equals = tokens.findIndex((token) => token.kind === "equals");
  if (equals === -1) return { tokens, named: [] };

  const start = equals - 1;
  if (start < 0) throw new Error('Expected an argument name before "="');
  const named: [string, string][] = [];
  for (let index = start; index < tokens.length; index += 3) {
    const [name, separator, value] = tokens.slice(index, index + 3);
    if (name?.kind !== "word" || separator?.kind !== "equals" || value?.kind !== "quoted") {
      throw new Error('Expected named arguments in the form name="value" after the operation');
    }
    named.push([name.value, value.value]);
  }
  return { tokens: tokens.slice(0, start), named };
}

function matchForm(atoms: Atom[], tokens: Token[]): [string, string][][] {
  function match(atomIndex: number, tokenIndex: number, captured: [string, string][]): [string, string][][] {
    const atom = atoms[atomIndex];
    if (!atom) return tokenIndex === tokens.length ? [captured] : [];

    if ("argument" in atom) {
      const token = tokens[tokenIndex];
      const skipped = match(atomIndex + 1, tokenIndex, captured);
      return token?.kind === "quoted"
        ? [...match(atomIndex + 1, tokenIndex + 1, [...captured, [atom.argument, token.value]]), ...skipped]
        : skipped;
    }

    const matches = atom.words
      .filter((words) => words.every((word, offset) => {
        const token = tokens[tokenIndex + offset];
        return token?.kind === "word" && token.value === word;
      }))
      .flatMap((words) => match(atomIndex + 1, tokenIndex + words.length, captured));
    return atom.optional ? [...matches, ...match(atomIndex + 1, tokenIndex, captured)] : matches;
  }
  return match(0, 0, []);
}

export class GherkinIntentParser {
  private readonly locales = new Map<string, Form[]>();

  constructor(grammar?: unknown) {
    try {
      const configured = grammar ?? yaml.load(fs.readFileSync(path.resolve(process.cwd(), "grammar/locales.yaml"), "utf8"));
      for (const [language, locale] of Object.entries(asObject(configured))) {
        try {
          this.locales.set(language, compileLocale(locale));
        } catch (error) {
          throw new Error(language + ": " + (error as Error).message);
        }
      }
      if (this.locales.size === 0) throw new Error("Expected at least one locale");
    } catch (error) {
      throw new FrameworkError("MAPPING_CONFIGURATION_ERROR", "Invalid Gherkin grammar: " + (error as Error).message);
    }
  }

  public parse(step: StepInput): ParsedStep {
    const forms = this.locales.get(step.language);
    if (!forms) throw this.error(step, "unsupported", 'Unsupported Gherkin language "' + step.language + '"');
    const role = step.role;
    if (!role) throw this.error(step, "malformed", "A continuation step needs a preceding Given, When, or Then");

    let input: ReturnType<typeof readText>;
    try {
      input = readText(step.text);
    } catch (error) {
      throw this.error(step, "malformed", (error as Error).message);
    }

    const matches = forms.flatMap(({ intent, atoms }) =>
      matchForm(atoms, input.tokens).map((captured) => ({ intent, captured }))
    );
    if (matches.length === 0) throw this.error(step, "unsupported", "Unsupported Gherkin wording or argument syntax");
    const eligible = matches.filter(({ intent }) => intentContract(intent).roles.includes(role));
    if (eligible.length > 1) {
      throw this.error(step, "ambiguous", "Ambiguous Gherkin step matched " + eligible.map(({ intent }) => intent).join(", "));
    }
    if (eligible.length === 0) {
      throw this.error(step, "unsupported", "Intent is unsupported after " + role, matches[0].intent);
    }

    const { intent, captured } = eligible[0];
    const contract = intentContract(intent);
    const entries = [...captured, ...input.named];
    const attachment = step.attachment;
    if (attachment && "docString" in attachment) {
      if (!contract.docString) throw this.error(step, "malformed", "This intent does not accept a doc string", intent);
      entries.push([contract.docString, attachment.docString]);
    } else if (attachment) {
      for (const row of attachment.table) {
        if (row.length !== 2 || !argumentName.test(row[0])) {
          throw this.error(step, "malformed", "A data table needs exactly two columns per row, argument name and value", intent);
        }
        entries.push([row[0], row[1]]);
      }
    }

    const values = new Map<string, string>();
    for (const [name, value] of entries) {
      if (!contract.arguments.includes(name)) throw this.error(step, "malformed", 'Unknown argument "' + name + '"', intent);
      if (values.has(name)) throw this.error(step, "malformed", 'Duplicate argument "' + name + '"', intent);
      if (name !== "value" && !value.trim()) throw this.error(step, "malformed", 'Empty argument "' + name + '"', intent);
      values.set(name, value);
    }
    const missing = contract.arguments.filter((name) => !values.has(name));
    if (missing.length) throw this.error(step, "malformed", "Missing arguments " + missing.join(", "), intent);

    return { intent, arguments: Object.fromEntries(values), source: step.source };
  }

  private error(step: StepInput, reason: "unsupported" | "malformed" | "ambiguous", message: string, intent?: Intent): FrameworkError {
    return new FrameworkError("STEP_MAPPING_ERROR", describeSource(step.source) + ": " + (intent ? "[" + intent + "] " : "") + message, {
      stepText: step.source.text, source: step.source, reason, intent
    });
  }
}
