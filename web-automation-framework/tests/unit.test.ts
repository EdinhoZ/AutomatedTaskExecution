import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { chromium } from "playwright";
import { FrameworkError } from "../src/errors/FrameworkError";
import { LocatorResolver } from "../src/mapping/LocatorResolver";
import { MappingLoader } from "../src/mapping/MappingLoader";
import { MappingValidator } from "../src/mapping/MappingValidator";
import { GherkinIntentParser } from "../src/parsing/GherkinIntentParser";
import { StepExtractor } from "../src/parsing/StepExtractor";
import { ExecutionMonitor } from "../src/reporting/ExecutionMonitor";
import { StepResolver } from "../src/resolver/StepResolver";

async function runUnitTests(): Promise<void> {
  let passed = 0;

  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  // 1. StepExtractor tests
  await test("StepExtractor parses shopping.feature and video_search.feature", () => {
    const extractor = new StepExtractor();
    const shopping = extractor.extractFromFile(
      path.resolve(process.cwd(), "features/shopping.feature")
    );
    assert.strictEqual(shopping.name, "Shopping cart");
    assert.strictEqual(shopping.scenarios.length, 1);
    assert.strictEqual(shopping.scenarios[0].steps.length, 3);

    const videoFeature = extractor.extractFromFile(
      path.resolve(process.cwd(), "features/video_search.feature")
    );
    assert.strictEqual(videoFeature.language, "en");
    assert.strictEqual(videoFeature.scenarios[0].steps.length, 3);
  });

  const extractor = new StepExtractor();
  const parser = new GherkinIntentParser();
  function parse(text: string, keyword: "Given" | "When" | "Then" = "When") {
    const [step] = extractor.extract("Feature: parsing\n  Scenario: a step\n    " + keyword + " " + text, "parse.feature").scenarios[0].steps;
    return parser.parse(step);
  }

  await test("Intent parser recognizes English and Portuguese vocabulary and preserves argument values", () => {
    const parsed = parse('SEARCH query=“Laptop  Pro”', "Then");
    assert.strictEqual(parsed.intent, "search");
    assert.deepStrictEqual(parsed.arguments, { query: "Laptop  Pro" });
    assert.deepStrictEqual(parsed.source, { filePath: "parse.feature", line: 3, keyword: "Then", text: 'SEARCH query=“Laptop  Pro”' });
    assert.deepStrictEqual(parse('fill element="email" value=\'"a@example.com"\'').arguments, { element: "email", value: '"a@example.com"' });
    assert.deepStrictEqual(parse('search query="an \\"escaped\\" quote"').arguments, { query: 'an "escaped" quote' });
    assert.deepStrictEqual(parse('fill element="field" value=""').arguments, { element: "field", value: "" });
    assert.strictEqual(parse('verify visible element="search results"', "Then").intent, "verify_visible");

    const feature = extractor.extract([
      "# language: pt",
      "Funcionalidade: Pesquisar",
      "  Cenário: Pesquisar",
      '    Dado que o utilizador esta\u0301 na pa\u0301gina "inicial"',
      '    E navega para a página "contactos"',
      '    Quando pesquisa pelo termo "João"',
      '    Mas pesquisa por "Maria"',
      '    Então deve visualizar resultados da pesquisa',
      '    E o elemento "resultados" deve estar visível'
    ].join("\n"), "portuguese.feature");
    const steps = feature.scenarios[0].steps;
    assert.deepStrictEqual(steps.map((step) => step.role), ["Given", "Given", "When", "When", "Then", "Then"]);
    assert.deepStrictEqual(steps.map((step) => parser.parse(step).intent),
      ["navigate", "navigate", "search", "search", "verify_search_results", "verify_visible"]);
    assert.deepStrictEqual(parser.parse(steps[2]).arguments, { query: "João" });
  });

  await test("The extractor expands Background, Rule, Scenario Outline, and attachment values", () => {
    const feature = extractor.extract([
      "Feature: Expanded steps",
      "  Background:",
      '    Given navigate page="inicial"',
      "  Rule: Fill through attachments",
      "    Background:",
      '      And click element="search box"',
      "    Scenario Outline: Search for <query>",
      "      When fill",
      "        | element | search box |",
      "        | value   | <query>    |",
      "      And search",
      '        """text/plain',
      "        <query>",
      "        second line",
      '        """',
      '      But press key="Enter" element="search box"',
      "      Examples:",
      "        | query |",
      "        | João  |",
      "        | Maria |"
    ].join("\n"), "outline.feature");

    assert.strictEqual(feature.scenarios.length, 2);
    for (const [query, scenario] of [["João", feature.scenarios[0]], ["Maria", feature.scenarios[1]]] as const) {
      const [navigation, click, fill, search, press] = scenario.steps;
      assert.strictEqual(click.role, "Given");
      assert.strictEqual(navigation.source.line, 3);
      assert.strictEqual(fill.source.line, 8);
      assert.deepStrictEqual(parser.parse(fill).arguments, { element: "search box", value: query });
      assert.deepStrictEqual(parser.parse(search).arguments, { query: query + "\nsecond line" });
      assert.deepStrictEqual(parser.parse(press).arguments, { key: "Enter", element: "search box" });
      assert.strictEqual(search.attachment && "docString" in search.attachment && search.attachment.mediaType, "text/plain");
    }
  });

  await test("Collection intents parse in English and Portuguese", () => {
    const steps = [
      ["When", 'select result "2"', "Quando", 'seleciona o resultado número "2"', "select_result", { index: "2" }],
      ["When", 'change quantity "3"', "Quando", 'define a quantidade para "3"', "set_quantity", { value: "3" }],
      ["Then", 'verify cart has "4"', "Então", 'deve ter no carrinho "4" itens', "verify_cart_count", { value: "4" }],
      ["Then", 'verify cart contains "Pão de forma"', "Então", 'deve conter no carrinho "Pão de forma"', "verify_cart_item", { query: "Pão de forma" }],
      ["When", "remove from cart", "Quando", "remove do carrinho", "remove_from_cart", {}],
      ["When", "empty cart", "Quando", "esvazia o carrinho", "clear_cart", {}]
    ] as const;
    for (const [role, english, keyword, portuguese, intent, args] of steps) {
      const pt = extractor.extract(`# language: pt\nFuncionalidade: Carrinho\nCenário: Passo\n${keyword} ${portuguese}`, "cart.feature");
      for (const parsed of [parse(english, role), parser.parse(pt.scenarios[0].steps[0])]) {
        assert.strictEqual(parsed.intent, intent);
        assert.deepStrictEqual(parsed.arguments, args);
      }
    }
  });

  await test("Continente coverage validates repeat rows and ordinary Scenario Outlines", () => {
    const { siteKey, config, mappings } = new MappingLoader().load("continente");
    const validator = new MappingValidator();
    const resolver = new StepResolver();
    validator.validateConfig(config, siteKey);
    validator.validateMappings(mappings, siteKey);

    const cart = extractor.extractFromFile("features/continente_cart.feature");
    const collection = extractor.extractFromFile("features/continente_collection.feature");
    const outline = extractor.extract([
      "Feature: Independent searches",
      "Scenario Outline: Search for <product>",
      'Given navigate page="inicial"',
      'When search query="<product>"',
      "Examples:",
      "| product      |",
      "| leite        |",
      "| pão de forma |",
      "| arroz        |",
      "| azeite       |"
    ].join("\n"), "outline.feature");
    assert.strictEqual(outline.scenarios.length, 4);
    for (const feature of [cart, collection, ...outline.scenarios.map((scenario) => ({ ...outline, scenarios: [scenario] }))]) {
      const coverage = validator.validateFeatureCoverage([feature], resolver, config, mappings, siteKey);
      assert.strictEqual(coverage.valid, true, coverage.errors.join("\n"));
      assert.strictEqual(coverage.coveragePercentage, 100);
    }

    assert.strictEqual(collection.scenarios.length, 1);
    const steps = validator.prepareScenario(collection.scenarios[0], resolver, config, mappings, siteKey);
    const searches = steps.flatMap((step) => "resolved" in step && step.resolved.parsed.intent === "search" ? [step] : []);
    assert.deepStrictEqual(searches.map((step) => step.resolved.parameters.query), ["leite", "pão de forma", "arroz", "azeite"]);
    assert.deepStrictEqual(searches.map((step) => step.input.source.exampleLine), [15, 16, 17, 18]);
    assert.ok(searches.every((step) => step.input.source.line === 8));
    assert.deepStrictEqual(resolver.parse(outline.scenarios[1].steps[1]).arguments, { query: "pão de forma" });
    const indexed = resolver.resolve(parse('select result "2"'), config, mappings, siteKey);
    assert.strictEqual(indexed.mapping?.type === "interaction" && indexed.mapping.target?.index, 2);
    assert.throws(() => resolver.resolve(parse('select result "0"'), config, mappings, siteKey), /Locator index must be a positive integer/);
  });

  await test("Repeat preflight reports malformed tables and invalid steps in later rows", () => {
    const { siteKey, config, mappings } = new MappingLoader().load("website-b");
    const validator = new MappingValidator();
    const resolver = new StepResolver();
    const content = [
      "Feature: Repeat validation",
      "Scenario: Invalid input",
      'Given navigate page="inicial"',
      "When repeat for each",
      '  """',
      '  When click element="<target>"',
      "  Examples:",
      "    | target        |",
      "    | submit search |",
      "    | missing       |",
      '  """'
    ].join("\n");
    const validate = (source: string) => validator.validateFeatureCoverage(
      [extractor.extract(source, "repeat.feature")], resolver, config, mappings, siteKey
    );
    const invalidRow = validate(content);
    assert.strictEqual(invalidRow.valid, false);
    assert.match(invalidRow.errors[0], /repeat\.feature:6.*example row at line 10.*Element "missing"/);
    assert.match(validate(content.replace("| target        |", "| typo          |")).errors[0],
      /repeat\.feature:4.*missing the "target" column/);
  });

  await test("Intent parser reports malformed, unsupported, and ambiguous steps with source", () => {
    function errorAtLine(reason: string) {
      return (err: unknown) => err instanceof FrameworkError && err.category === "STEP_MAPPING_ERROR" &&
        err.details.reason === reason && err.message.includes("parse.feature:3");
    }
    assert.throws(() => parse("the user flies to Mars"), errorAtLine("unsupported"));
    assert.throws(() => parse('search "unclosed'), errorAtLine("malformed"));
    assert.throws(() => parse('search query="first" query="second"'), errorAtLine("malformed"));
    assert.throws(() => parse('search wrong="query"'), errorAtLine("malformed"));
    assert.throws(() => parse("search"), errorAtLine("malformed"));
    assert.throws(() => parse('click element="element"', "Then"), errorAtLine("unsupported"));

    const [step] = extractor.extract('Feature: ambiguity\nScenario: example\nWhen compare "key"', "parse.feature").scenarios[0].steps;
    const ambiguous = new GherkinIntentParser({
      en: { vocabulary: { compare: ["compare"] }, forms: { click: ["%compare $element"], search: ["%compare $query"] } }
    });
    assert.throws(() => ambiguous.parse(step), errorAtLine("ambiguous"));
    assert.throws(() => parser.parse({ ...step, text: 'click "key"', role: undefined }), errorAtLine("malformed"));
    assert.throws(() => parser.parse({ ...step, text: "search", attachment: { table: [["query", "one", "two"]] } }), errorAtLine("malformed"));
    assert.throws(() => new GherkinIntentParser({ en: { vocabulary: {}, forms: { search: ["%typo $query"] } } }),
      /Invalid Gherkin grammar.*%typo/);
  });

  await test("StepResolver binds explicit arguments and resolves site keys and capabilities", () => {
    const resolver = new StepResolver(parser);
    const site = new MappingLoader().load("website-a");
    const { config, mappings, siteKey } = site;
    const fill = parse('fill element="search box" value="value"');
    const resolved = resolver.resolve(fill, config, mappings, siteKey);
    assert.strictEqual(resolved.action, "FILL_FIELD");
    assert.deepStrictEqual(resolved.parameters, { targetKey: "search box", text: "value" });
    assert.strictEqual(resolved.mapping?.type === "interaction" && resolved.mapping.targets?.[0].strategy, "placeholder");
    assert.strictEqual(resolver.resolve(parse('navigate page="inicial"', "Given"), config, mappings, siteKey).action, "NAVIGATE_TO_PAGE");
    assert.throws(() => resolver.resolve(parse('navigate page="missing"', "Given"), config, mappings, siteKey), /parse.feature:3.*navigate.*Page "missing"/);
    assert.throws(() => resolver.resolve(parse('click element="missing"'), config, mappings, siteKey), /parse.feature:3.*click.*CLICK_ELEMENT.*Element "missing"/);

    const search = parse('search query="Laptop"');
    assert.throws(() => resolver.resolve(search, config, { ...mappings, DUPLICATE: mappings.SEARCH_CONTENT }, siteKey),
      /parse.feature:3.*SEARCH_CONTENT, DUPLICATE.*More than one mapping/);
    assert.throws(() => resolver.resolve(search, config, { ...mappings, SEARCH_CONTENT: { ...mappings.SEARCH_CONTENT, arguments: {} } }, siteKey),
      /parse.feature:3.*SEARCH_CONTENT.*missing parameter bindings/);
    assert.throws(() => resolver.resolve(search, config, { ...mappings, SEARCH_CONTENT: { ...mappings.SEARCH_CONTENT, arguments: { query: "other" } } }, siteKey),
      /parse.feature:3.*SEARCH_CONTENT.*unknown intent argument/);
    assert.throws(() => resolver.resolve(fill, config, { ...mappings, FILL_FIELD: { ...mappings.FILL_FIELD, arguments: { targetKey: "element", text: "element" } } }, siteKey),
      /parse.feature:3.*FILL_FIELD.*more than once/);
    assert.strictEqual(resolver.resolve(parse('open product page', "Given"), config, mappings, siteKey).action, "OPEN_PRODUCT_PAGE");
  });

  // 3. MappingLoader & MappingValidator tests
  await test("MappingLoader loads and MappingValidator validates configured websites", () => {
    const loader = new MappingLoader();
    const validator = new MappingValidator();

    for (const site of ["website-a", "website-b", "website-c", "youtube", "hcispecs"]) {
      const loaded = loader.load(site);
      validator.validateConfig(loaded.config, loaded.siteKey);
      validator.validateMappings(loaded.mappings, loaded.siteKey);
    }

    assert.throws(
      () => loader.load("non-existent-site"),
      (err: unknown) =>
        err instanceof FrameworkError &&
        err.category === "MAPPING_CONFIGURATION_ERROR"
    );
  });

  await test("MappingValidator detects unsupported actions before execution", () => {
    const extractor = new StepExtractor();
    const resolver = new StepResolver();
    const loader = new MappingLoader();
    const validator = new MappingValidator();

    const shoppingFeature = extractor.extractFromFile(
      path.resolve(process.cwd(), "features/shopping.feature")
    );

    const yt = loader.load("youtube");
    const report = validator.validateFeatureCoverage(
      [shoppingFeature],
      resolver,
      yt.config,
      yt.mappings,
      yt.siteKey
    );

    assert.strictEqual(report.valid, false);
    assert.strictEqual(report.coveragePercentage, 0);
    assert.strictEqual(report.errors.length, 3);
  });

  await test("Preflight resolves supported site features and identifies existing coverage gaps", () => {
    const validator = new MappingValidator();
    const resolver = new StepResolver(parser);
    const loader = new MappingLoader();

    for (const [siteKey, featureName] of [["youtube", "video_search"], ["hcispecs", "hcispecs_search"], ["examples", "navigation"]]) {
      const { config, mappings } = loader.load(siteKey);
      const feature = extractor.extractFromFile(path.resolve("features", featureName + ".feature"));
      const coverage = validator.validateFeatureCoverage([feature], resolver, config, mappings, siteKey);
      assert.strictEqual(coverage.valid, true, coverage.errors.join("\n"));
      assert.strictEqual(coverage.coveragePercentage, 100);
    }

    const { config, mappings, siteKey } = loader.load("hcispecs");
    const coverage = validator.validateFeatureCoverage([
      extractor.extractFromFile(path.resolve("features", "search.feature"))
    ], resolver, config, mappings, siteKey);
    assert.strictEqual(coverage.valid, false);
    assert.strictEqual(coverage.errors.length, 1);
    assert.match(coverage.errors[0], /search\.feature:\d+.*verify_no_results.*No mapping/);
  });

  // 4. LocatorResolver tests (all 7 strategies, scoping, fallbacks, ambiguity)
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.setContent(`
      <html>
        <body>
          <main>
            <button>Add to Cart</button>
            <p>Item added successfully</p>
            <div data-testid="cart-badge">1</div>
            <input placeholder="Search products" />
            <label for="qty">Quantity</label>
            <input id="qty" type="number" value="1" />
            <section class="product-card" id="card-1">
              <button class="buy-btn">Buy Now</button>
            </section>
            <section class="product-card" id="card-2">
              <button class="buy-btn">Buy Now</button>
            </section>
            <div id="xpath-target"><span>Target Span</span></div>
          </main>
        </body>
      </html>
    `);

    const resolver = new LocatorResolver(page);

    await test("LocatorResolver resolves all 7 locator strategies uniquely", async () => {
      const strategies = [
        { strategy: "role" as const, role: "button", name: "Add to Cart", exact: true },
        { strategy: "text" as const, value: "Item added successfully" },
        { strategy: "testId" as const, value: "cart-badge" },
        { strategy: "placeholder" as const, value: "Search products" },
        { strategy: "label" as const, value: "Quantity" },
        { strategy: "css" as const, value: "#card-1 .buy-btn" },
        { strategy: "xpath" as const, value: "//div[@id='xpath-target']/span" }
      ];

      for (const target of strategies) {
        const res = await resolver.resolve(target, { actionName: "TEST" });
        assert.strictEqual(await res.locator.count(), 1);
      }
    });

    await test("LocatorResolver supports DOM scoping inside a container", async () => {
      const res = await resolver.resolve({
        strategy: "css",
        value: ".buy-btn",
        scope: { strategy: "css", value: "#card-2" }
      });
      assert.strictEqual(await res.locator.count(), 1);
    });

    await test("LocatorResolver rejects ambiguous matches and falls back by priority", async () => {
      // Ambiguous alone (.buy-btn matches 2 elements)
      await assert.rejects(
        () => resolver.resolve({ strategy: "css", value: ".buy-btn" }),
        (err: unknown) =>
          err instanceof FrameworkError &&
          err.category === "LOCATION_FAILURE" &&
          err.details.locatorAttempts?.[0]?.outcome === "ambiguous"
      );

      // Fallback list: 1st not found, 2nd ambiguous, 3rd unique match
      const fallbackRes = await resolver.resolve([
        { strategy: "testId", value: "missing-btn" },
        { strategy: "css", value: ".buy-btn" },
        { strategy: "css", value: "#card-1 .buy-btn" }
      ]);

      assert.strictEqual(fallbackRes.attempts.length, 3);
      assert.strictEqual(fallbackRes.attempts[0].outcome, "not_found");
      assert.strictEqual(fallbackRes.attempts[1].outcome, "ambiguous");
      assert.strictEqual(fallbackRes.attempts[2].outcome, "matched");
    });

    await test("LocatorResolver throws LOCATION_FAILURE when all strategies fail", async () => {
      await assert.rejects(
        () =>
          resolver.resolve([
            { strategy: "role", role: "button", name: "Ghost Button" },
            { strategy: "css", value: ".does-not-exist" }
          ]),
        (err: unknown) =>
          err instanceof FrameworkError &&
          err.category === "LOCATION_FAILURE" &&
          err.details.locatorAttempts?.length === 2
      );
    });
  } finally {
    await browser.close();
  }

  // 5. ExecutionMonitor reporting tests
  await test("ExecutionMonitor generates JSON and human-readable reports", () => {
    const monitor = new ExecutionMonitor();
    monitor.startScenario("Website B", "Add product to cart");
    monitor.recordStep({
      stepText: "the user is on the product page",
      semanticAction: "OPEN_PRODUCT_PAGE",
      parameters: {},
      website: "Website B",
      status: "PASS",
      locatorAttempts: [],
      actionsExecuted: 1,
      durationMs: 20
    });
    monitor.recordStep({
      stepText: "the user adds a product to the cart",
      semanticAction: "ADD_TO_CART",
      parameters: {},
      website: "Website B",
      status: "FAIL",
      locatorAttempts: [
        { strategy: "role", description: "role: button / Add to Cart", outcome: "not_found", matchCount: 0 },
        { strategy: "css", description: "css: .add-button", outcome: "not_found", matchCount: 0 }
      ],
      actionsExecuted: 0,
      durationMs: 35,
      errorType: "LOCATION_FAILURE",
      errorMessage: "Element not found"
    });
    const scenarioReport = monitor.finishScenario(1);
    assert.ok(scenarioReport);
    const formatted = monitor.formatScenarioSummary(scenarioReport);
    assert.ok(formatted.includes("FAIL - ADD_TO_CART"));
    assert.ok(formatted.includes("Failure: LOCATION_FAILURE"));
    assert.ok(formatted.includes("Actions executed: 1"));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "waf-report-"));
    monitor.writeReports(tmpDir);
    assert.ok(fs.existsSync(path.join(tmpDir, "execution-report.json")));
    assert.ok(fs.existsSync(path.join(tmpDir, "execution-report.txt")));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  console.log(`\nAll ${passed} unit tests passed.`);
}

runUnitTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

