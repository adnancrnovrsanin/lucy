# Scenario and script

The scenario is look's input: what to do on each step and what its screen must show. `look-check` parses it strictly, so the line formats below are exact.

## scenario.md

```markdown
# Scenario: checkout

Flow: from the cart to the order confirmation. Changed: CartSummary, CheckoutForm.

## S1: open the cart with two items

- S1.E1: the cart lists 2 items and a total of 40,00 KM
- S1.E2: the Checkout button is visible without scrolling at both widths

## S2: submit the empty checkout form

- S2.E1: the error summary lists the 3 required fields (inspect F7, fix by craft forms/playbook.md#errors)

## S3: open a product that no longer exists

Signal: 404 /api/products/999
Signal: console Product 999 not found
- S3.E1: the page says the product is gone and links back to the shop
```

- A step is `## S<n>: <title>`; ids are unique and numbered in walking order.
- An expectation is `- S<n>.E<m>: <text>` under its own step. Inspect items end with `(inspect <id>, fix by <pointer>)`, copied from the checklist.
- A signal the step is meant to produce is `Signal: <status> <url substring>`, `Signal: console <text substring>`, or `Signal: pageerror <text substring>`. A declared status also covers the "Failed to load resource" console line Chromium prints for that response. Anything undeclared fails the run; a request aborted by navigation never does.

## Writing expectations

An expectation is a statement a screenshot can prove false: a count, a label, a value, a state, a position. "The cart lists 2 items and a total of 40,00 KM" can fail; "the cart looks right" cannot, so it is never written. Name the viewport when the two widths differ: "desktop shows three nav links; mobile shows a Menu button instead".

Cover what the change touched and what a user would notice broken: the changed text and values, the empty, loading, and error states the change reaches, focus and error placement for forms, and layout at 375 px (nothing cut off, no horizontal scroll, controls reachable).

The scenario is written before the first capture and frozen for the run. An expectation edited after its screen was captured changes the scenario's digest, so `look-check --fresh` fails until a new run is judged.

## script.mjs (Playwright driver)

```js
export default async ({ page, step, values, baseURL }) => {
  await step("S1", async () => {
    await page.goto(`${baseURL}/cart`);
    await page.getByRole("heading", { name: "Cart" }).waitFor();
  });
  await step("S2", async () => {
    await page.getByRole("button", { name: "Checkout" }).click();
    await page.getByRole("button", { name: "Place order" }).click();
    await page.getByRole("alert").waitFor();
  });
  await step("S3", async () => {
    await page.goto(`${baseURL}/products/999`);
    await page.getByText("no longer available").waitFor();
  });
};
```

- The helper calls the default export once per viewport, with a fresh page each time. `baseURL` is the profile's `url`; `values` holds the profile's test values by name (`values.email`).
- `step(id, action)` runs the action under the step timeout (15 s), screenshots the full page after it, and tags every hard signal that arrives with that step. End each action on a wait for what the screen should show, so the screenshot is taken after the screen settles.
- A step that times out or throws gets its screenshot and stops that viewport; every later step there is `not-run`. Nothing retries.
- Use the page's roles and labels (`getByRole`, `getByLabel`, `getByText`) over CSS selectors, so the script survives styling changes.
- The script imports nothing from look and holds no path into a plugin cache, so it runs wherever look is installed.
