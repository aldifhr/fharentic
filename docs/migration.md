# Migrating tests to Fharentic YAML

Honest scope: these are manual conversion guides, not automatic converters.
Fharentic YAML is web-first (Chromium via Playwright). Anything that needs a
native app, a device farm, or arbitrary code stays in its original tool.

## From Playwright

| Playwright | Fharentic YAML |
| --- | --- |
| `page.goto(url)` | `navigate: <url>` (or the file `url:`) |
| `page.getByRole("button", { name: "Sign In" }).click()` | `click: Sign In` or `click: { role: button, name: Sign In }` |
| `page.getByLabel("Email").fill(x)` | `type: { label: Email, value: x }` |
| `expect(page.getByText("Welcome")).toBeVisible()` | `checkPageContains: Welcome` / `checkElement: Welcome` |
| `page.route("**/api/**", ...)` | `mock: { url: "**/api/**", status: 500, body: {...} }` |
| `storageState` fixture | `authSave: { name: admin }` once, then `authLoad: { name: admin }` |
| `expect(page).toHaveScreenshot()` | `visualDiff: { name: home }` (first run creates the baseline) |
| test steps / fixtures | `before:` / `after:` + reusable `modules/*.module.yaml` |
| `test.describe` tags | `labels: [smoke, checkout]` |
| arbitrary JS | `javascript: { code: "..." }` in the page; Node JS is sandboxed (no require/process) |

What does not map: custom fixtures with code, network HAR replay,
multi-browser projects (Chromium only), and `page.evaluate` helpers that
return complex objects (extract stores strings).

## From Cypress

`cy.visit` → `navigate`; `cy.contains("Sign In").click()` → `click: Sign In`;
`cy.get("[data-testid=email]").type(x)` → `type: { testId: email, value: x }`
(prefer label/role over testId where the markup allows); `cy.intercept` →
`mock`; `cy.request` → `request`; assertions `should("be.visible")` →
`checkElement`. Cypress commands that retry the whole chain map to
`retries: 2` on a step. Custom commands become modules. There is no
time-travel debugger; runs keep video/screenshots/console/network instead.

## From Selenium

WebDriver `findElement(By.xpath(...))` has no equivalent — XPath is
rejected on purpose. Re-locate by accessible role/name/label/text first;
`css:` is the escape hatch. `sendKeys` → `type`, `Select` → `select`,
explicit waits → `waitForUrl` / `checkElement` (condition waits, no hard
sleeps), `JavascriptExecutor` → `javascript`. Page objects become modules
with parameters.

## From Appium / Maestro (mobile)

Not available: Fharentic does not drive native iOS/Android apps (no
simulator/emulator/build pipeline). What does work today:

- Mobile **web** via a target with a phone viewport/user-agent/locale in
  `fharentic.config.yaml`.
- Maestro-style YAML flows for web map almost 1:1 (`tapOn` → `click`,
  `inputText` → `type`, `assertVisible` → `checkElement`).
- Keep Appium/Maestro for native builds; use Fharentic for the web surface
  and for brief-driven exploration of the same flows in a browser.
