# Web automation framework

Run commands from this directory after `npm ci` and `npx playwright install chromium`.

## Authoring Gherkin

Write steps using the English grammar (the default) or start the feature with
`# language: pt` for Portuguese. Cucumber expands Background steps, Rules, and
Scenario Outlines before the framework interprets the steps. `And`, `But`, and
`*` inherit the last Given, When, or Then in the expanded scenario. Begin with an
explicit role.

| Intent | English example | Portuguese example |
| --- | --- | --- |
| `navigate` | `Given navigate page="home"` | `Dado que o utilizador está na página "inicial"` |
| `go_back` | `When go back` | `Quando volta à página anterior` |
| `verify_page` | `Then verify page page="home"` | `Então deve estar na página "inicial"` |
| `search` | `When search query="Playwright tutorial"` | `Quando pesquisa pelo termo "Playwright tutorial"` |
| `click` | `When click element="submit search"` | `Quando clica no elemento "submit search"` |
| `fill` | `When fill element="search box" value="Playwright tutorial"` | `Quando preenche o campo "search box" com "Playwright tutorial"` |
| `press` | `When press key="Enter" element="search box"` | `Quando pressiona a tecla "Enter" no campo "search box"` |
| `verify_visible` | `Then verify visible element="search results"` | `Então o elemento "search results" deve estar visível` |
| `verify_search_results` | `Then verify search results` | `Então deve visualizar resultados da pesquisa` |
| `select_result` | `When select result "2"` | `Quando seleciona o resultado número "2"` |
| `set_quantity` | `When set quantity "2"` | `Quando define a quantidade para "2"` |
| `verify_cart_count` | `Then verify cart count "2"` | `Então deve ter no carrinho "2" produtos` |
| `verify_cart_item` | `Then verify cart contains "Leite"` | `Então deve conter no carrinho "Leite"` |
| `remove_from_cart` | `When remove from cart` | `Quando remove do carrinho` |
| `clear_cart` | `When clear cart` | `Quando esvazia o carrinho` |

The grammar also recognizes opening a product page, adding an item to a cart,
verifying a cart item, selecting the first result, and checking for related
results or no results. The selected website must declare the corresponding
capability. Interactions can run under Given or When. Verification steps
use Then. Search accepts all three roles.

Page and element arguments use exact keys from the selected site's `config.yaml`.
Quote positional arguments with single, double, or matching typographic quotes.
A backslash escapes the closing quote or another backslash. Operation words are
case-insensitive and Unicode-normalized. Argument values preserve their spelling,
case, and spacing. Fill accepts an empty string to clear a field.

Named arguments go at the end of the step. A doc string supplies `query` for
search or `value` for fill. A data table supplies arguments in two columns,
name and value, with one argument per row and no header. Each argument can
be supplied once.

```gherkin
When search query="Playwright tutorial"

When fill element="search box"
  """
  Playwright tutorial
  """

When fill
  | element | search box          |
  | value   | Playwright tutorial |
```

### Repeat steps within a scenario

Use `When repeat for each` with a doc string containing Gherkin steps followed by
an `Examples:` table. Use `Quando repete para cada` and `Exemplos:` in Portuguese.

```gherkin
Given navigate page="inicial"
When repeat for each
  """
  When search query="<product>"
  And select first result
  And add to cart
  Then verify cart count "<total>"

  Examples:
    | product      | total |
    | leite        | 1     |
    | pão de forma | 2     |
  """
When click element="cart link"
Then verify cart contains "Leite"
And verify cart contains "Pão"
```

The framework runs the rows in order on the same page and browser context.
Any mapped step can run in the block, including generic click, fill, and
verification steps. Use multiple columns to vary several arguments per row.
For values containing literal quotation marks, put the placeholder in a step's
argument data table so the value bypasses step-text tokenization.

The block starts with an explicit step keyword and cannot contain another repeat
block. Preflight validates all expanded steps before opening the browser. Reports
record each operation and its example row. If a step fails, the rest of the
scenario is skipped. Use a standard Scenario Outline for rows that should run
in separate browser contexts.

Run the Continente example with `npm run test:continente:collection`.
On Continente, `verify cart count` reads the header badge, which counts distinct
products. To verify an empty cart, open the drawer and use
`Then verify visible element="empty cart"`. The product page exposes the
quantity field after the first add.

### Configure a website capability

Add one mapping per intent in the site's `mappings.yaml`. The mapping ID appears
in reports. The `arguments` object maps placeholder names to canonical argument
names. Use `arguments: {}` for an intent without arguments. Existing interactions,
assertions, navigation, and composites can serve as capabilities.

```yaml
FILL_FIELD:
  intent: fill
  arguments:
    fieldKey: element
    inputText: value
  type: interaction
  element: "${fieldKey}"
  action:
    type: fill
    value: "${inputText}"
```

The `element` field looks up a locator list in `config.yaml`.
For example, `website-a` identifies `search box` by placeholder and
`website-b` identifies the same key by label. A mapping can also supply static
`target` or `targets`. Parameter placeholders are supported in element keys,
navigation pages and URLs, effective action values and keys, and assertion
values for text and URL matching. Locator selectors are defined by the site.
Use a one-based locator `index` to select a particular match. An inline target
can bind its index to a step argument, as in Continente's `select_result` mapping.

Page navigation, back navigation, and page verification have built-in
implementations. A site can override one by declaring a mapping with its intent.

### Extend the grammar and diagnose errors

[The locale grammar](grammar/locales.yaml) defines reusable vocabulary groups
and forms. In a form, `%name` references a vocabulary group, `%name?` makes it
optional, and `$name` is a positional slot. To add a language, use its Cucumber
dialect key and supply vocabulary and forms for the intents it supports. To add
an operation, declare its roles and argument contract in
[src/parsing/intents.ts](src/parsing/intents.ts), add its forms, and configure
site mappings.

The Cucumber Before hook validates every step in the selected scenario before
launching the browser. Unsupported wording, malformed or ambiguous steps,
unknown keys, and missing or conflicting mappings report the feature path and
line. `MappingValidator.validateFeatureCoverage` uses the same path for
standalone checks. Cucumber's `--dry-run` checks the catch-all registration only.
Reports retain source text, resolved mapping, normalized
intent, and parsed arguments. The page screenshot hook runs on browser step
failures. Serial execution reports go to `reports/`. Parallel workers write their
execution reports to `reports/workers/<worker-id>/`.

The authentication and form features are illustrative examples. The repository
has no site mappings for those flows or for the no-results assertion in
`features/search.feature`. Preflight reports these gaps.

## Watching and controlling tests

```powershell
# A fixed 1-second delay before each operation
npm run test:youtube -- --delay 1000

# Start at 1 second; change speed or pause from the terminal
npm run test:youtube -- --delay 1000 --interactive

# Start paused, then advance one operation at a time
npm run test:youtube -- --pause --delay=500

# These options work with the other Cucumber npm scripts too
npm run test:nav -- --interactive --delay 750
```

Delays are milliseconds, from 0 to 2147483647. Default: 0 (normal speed).
`--interactive` opens a visible browser and requires an interactive terminal.
`--pause` also enables interactive mode. Without interactive mode, a delay works
in headless runs and CI too. Existing Cucumber arguments (e.g. `--tags`) are forwarded.

Type a command in the terminal and press **Enter**:

| Command | Effect |
| --- | --- |
| `p` / `pause` | Pause before the next operation |
| `r` / `resume` | Resume automatic execution |
| `n` / `next` | Execute one operation and stay paused |
| `+` | Faster: reduce the delay by 250ms, down to zero |
| `-` | Slower: increase the delay by 250ms |
| `delay 1500` | Set the delay directly, including during a pending wait |
| `q` / `quit` | Stop execution and close the browser |
| `h` | Show controls |

Operations include navigation, interactions, assertions, each composite substep,
and consent dismissal. Pausing does not interrupt an operation already running;
its existing timeout still applies. Pauses do not freeze the website or its timers.
While paused you can interact with the browser normally. Resuming runs the next
scripted operation against the current state; it does not skip actions or undo
your changes. Use `--pause` to avoid missing the start of a short scenario.
The browser closes when the scenario finishes. To inspect it, pause or step before
the last operation. Closing the browser while paused stops execution as well.

For direct `npx cucumber-js` usage, equivalent environment variables are
`TEST_ACTION_DELAY_MS`, `TEST_INTERACTIVE=true`, and `TEST_START_PAUSED=true`
(the latter requires interactive mode). Custom flags are handled by npm scripts,
not by Cucumber itself. Terminal controls are intended for serial local execution;
do not combine them with Cucumber `--parallel`.

Paced/interactive runs disable Cucumber's overall step/hook timeout so human waits
and long composite sequences can finish. Playwright's navigation, locator, action,
and assertion timeouts remain active. Normal runs retain the 30-second timeout.
Reports retain wall-clock duration and add `controlWaitMs` separately; `assistedRun`
marks scenarios where pause/step controls were used. Browser interactions performed
by hand are not counted as automated actions.

## Verification

```powershell
npm run build
npm run test:controls
npm run test:unit
npm run test:validation
npm run test:e2e
```
