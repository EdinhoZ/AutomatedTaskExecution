import { IWorldOptions, setWorldConstructor, World } from "@cucumber/cucumber";
import { Browser, BrowserContext, Page } from "playwright";
import { TaskExecutor } from "../execution/TaskExecutor";
import { ExecutionMonitor } from "../reporting/ExecutionMonitor";
import { ResolvedStep } from "../types";
import { ExecutionController } from "../execution/ExecutionController";

export class FrameworkWorld extends World {
  public website = "";
  public browser?: Browser;
  public context?: BrowserContext;
  public page?: Page;
  public executor!: TaskExecutor;
  public controller?: ExecutionController;
  public monitor!: ExecutionMonitor;
  public preparedSteps = new Map<string, ResolvedStep[]>();
  public currentSteps?: ResolvedStep[];
  public startedSteps = new Set<ResolvedStep>();

  constructor(options: IWorldOptions) {
    super(options);
  }
}

setWorldConstructor(FrameworkWorld);

