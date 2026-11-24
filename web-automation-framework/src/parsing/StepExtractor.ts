import fs from "fs";
import path from "path";
import { AstBuilder, compile, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import { GherkinDocument, IdGenerator, Pickle, Step, StepKeywordType } from "@cucumber/messages";
import { StepInput, StepRole } from "./intents";

export interface ExtractedScenario {
  name: string;
  line: number;
  steps: StepInput[];
}

export interface ExtractedFeature {
  filePath: string;
  name: string;
  language: string;
  scenarios: ExtractedScenario[];
}

export function extractScenario(document: GherkinDocument, pickle: Pickle): ExtractedScenario {
  const sourceSteps = new Map<string, Step>();
  for (const child of document.feature?.children ?? []) {
    for (const entry of child.rule?.children ?? [child]) {
      for (const step of entry.background?.steps ?? entry.scenario?.steps ?? []) {
        sourceSteps.set(step.id, step);
      }
    }
  }

  let role: StepRole | undefined;
  const steps = pickle.steps.map((step): StepInput => {
    const source = step.astNodeIds.map((id) => sourceSteps.get(id)).find(Boolean);
    if (!source) throw new Error(`Missing Gherkin source for "${step.text}" in ${pickle.uri}`);

    switch (source.keywordType) {
      case StepKeywordType.CONTEXT: role = "Given"; break;
      case StepKeywordType.ACTION: role = "When"; break;
      case StepKeywordType.OUTCOME: role = "Then"; break;
      case StepKeywordType.CONJUNCTION:
      case StepKeywordType.UNKNOWN: break;
      default: role = undefined;
    }

    const { docString, dataTable } = step.argument ?? {};
    return {
      id: step.id,
      language: pickle.language,
      role,
      text: step.text,
      source: { filePath: pickle.uri, line: source.location.line, keyword: source.keyword.trim(), text: source.text },
      attachment: docString ? { docString: docString.content, mediaType: docString.mediaType, line: source.docString?.location.line }
        : dataTable ? { table: dataTable.rows.map((row) => row.cells.map((cell) => cell.value)) }
        : undefined
    };
  });

  return { name: pickle.name, line: pickle.location?.line ?? steps[0]?.source.line ?? 1, steps };
}

export function parseGherkin(content: string, newId: IdGenerator.NewId): GherkinDocument {
  return new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(content);
}

export class StepExtractor {
  public extractFromFile(filePath: string): ExtractedFeature {
    return this.extract(fs.readFileSync(filePath, "utf-8"), filePath);
  }

  public extract(content: string, filePath: string): ExtractedFeature {
    const newId = IdGenerator.uuid();
    const document = parseGherkin(content, newId);
    return {
      filePath,
      name: document.feature?.name ?? path.basename(filePath),
      language: document.feature?.language ?? "en",
      scenarios: compile(document, filePath, newId).map((pickle) => extractScenario(document, pickle))
    };
  }

  public extractFromDirectory(dirPath: string): ExtractedFeature[] {
    if (!fs.existsSync(dirPath)) return [];

    return fs.readdirSync(dirPath, { withFileTypes: true }).flatMap((entry) => {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) return this.extractFromDirectory(fullPath);
      return entry.isFile() && entry.name.endsWith(".feature") ? [this.extractFromFile(fullPath)] : [];
    });
  }
}
