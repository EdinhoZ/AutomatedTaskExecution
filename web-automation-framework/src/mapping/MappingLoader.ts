import fs from "fs";
import path from "path";
import yaml from "js-yaml";
import { FrameworkError } from "../errors/FrameworkError";
import { WebsiteConfig, WebsiteMappings } from "../types";

export interface LoadedWebsite {
  siteKey: string;
  config: WebsiteConfig;
  mappings: WebsiteMappings;
}

/**
 * Loads website configuration (config.yaml) and DOM mappings (mappings.yaml)
 * from the websites directory.
 */
export class MappingLoader {
  private readonly websitesRoot: string;

  constructor(websitesRoot = path.resolve(process.cwd(), "websites")) {
    this.websitesRoot = websitesRoot;
  }

  public getActiveSiteName(): string {
    return process.env.SITE || process.env.APP || "website-a";
  }

  public load(siteName?: string): LoadedWebsite {
    const siteKey = siteName || this.getActiveSiteName();
    const siteDir = path.join(this.websitesRoot, siteKey);

    if (!fs.existsSync(siteDir)) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Website configuration directory not found for "${siteKey}" at ${siteDir}`,
        { website: siteKey }
      );
    }

    const configPath = path.join(siteDir, "config.yaml");
    const mappingsPath = path.join(siteDir, "mappings.yaml");

    if (!fs.existsSync(configPath)) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Missing config.yaml for website "${siteKey}" at ${configPath}`,
        { website: siteKey }
      );
    }

    if (!fs.existsSync(mappingsPath)) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Missing mappings.yaml for website "${siteKey}" at ${mappingsPath}`,
        { website: siteKey }
      );
    }

    let config: WebsiteConfig;
    let mappings: WebsiteMappings;

    try {
      const rawConfig = fs.readFileSync(configPath, "utf-8");
      const parsedConfig = yaml.load(rawConfig);
      if (!parsedConfig || typeof parsedConfig !== "object") {
        throw new Error("config.yaml did not parse into an object");
      }
      config = parsedConfig as WebsiteConfig;
    } catch (err) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Failed to parse config.yaml for "${siteKey}": ${(err as Error).message}`,
        { website: siteKey, cause: err }
      );
    }

    // Allow overriding baseUrl at runtime (useful for local test servers or staging envs)
    if (process.env.BASE_URL) {
      config.baseUrl = process.env.BASE_URL;
    }

    try {
      const rawMappings = fs.readFileSync(mappingsPath, "utf-8");
      const parsedMappings = yaml.load(rawMappings);
      mappings = (parsedMappings && typeof parsedMappings === "object"
        ? parsedMappings
        : {}) as WebsiteMappings;
    } catch (err) {
      throw new FrameworkError(
        "MAPPING_CONFIGURATION_ERROR",
        `Failed to parse mappings.yaml for "${siteKey}": ${(err as Error).message}`,
        { website: siteKey, cause: err }
      );
    }

    return { siteKey, config, mappings };
  }
}

