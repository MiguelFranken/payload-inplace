import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { moveCaretToEnd } from "./testing/editor-fixtures";

async function createEditor(
  page: any,
  collection = "pages",
  heading = "Immediate heading",
  inheritedHeading = false,
  skipOpen = false,
  slugPrefix = "optimistic",
) {
  await page.goto("/visual-editor/start?collection=pages&slug=demo");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
  await page
    .getByLabel("Password", { exact: true })
    .fill("synthetic-demo-password");
  await page
    .getByRole("button", { name: "Sign in and start editing", exact: true })
    .click();
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
  const response = await page.request.post(`/api/${collection}`, {
    data: {
      title: "Optimistic proof",
      slug: `${slugPrefix}-${Date.now()}`,
      _status: "draft",
      layout: [
        {
          blockType: "hero",
          heading,
          caption: "Keep caption",
          privateNote: "Retain private",
          appearance: { tone: "light", align: "start" },
        },
        { blockType: "text", heading: "Second editable section" },
        {
          blockType: "serverData",
          heading: inheritedHeading ? undefined : "Server-only fragment",
        },
      ],
    },
  });
  expect(response.ok()).toBeTruthy();
  const doc = (await response.json()).doc;
  if (skipOpen) return doc;
  await page.goto(`/visual-editor/start?collection=${collection}&id=${doc.id}`);
  await page
    .getByRole("button", { name: "Start editing", exact: true })
    .click();
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
  return doc;
}

async function selectHeading(page: any) {
  await page
    .getByRole("button", { name: "Select content", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  return page.locator('main [contenteditable="plaintext-only"]');
}
import { observeAutosave } from "./testing/autosave";

test("instant inline edits and appearance survive delayed native saves and newer typing", async ({
  page,
}, testInfo) => {
  const doc = await createEditor(page);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((r) => (release = r)),
    requestStarted = new Promise<void>((r) => (started = r));
  let delayed = false;
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (route.request().method() === "PATCH" && !delayed) {
      delayed = true;
      started();
      await held;
    }
    await route.continue();
  });
  try {
    const inline = await selectHeading(page);
    await expect(
      page.getByRole("complementary", { name: "Edit content" }),
    ).toHaveCount(0);
    await inline.fill("Instant first edit");
    await expect(inline).toHaveText("Instant first edit");
    await expect(inline).toBeFocused();
    await requestStarted;
    await moveCaretToEnd(inline);
    await inline.pressSequentially(" and newer typing");
    await expect(inline).toHaveText("Instant first edit and newer typing");
    await page.screenshot({ path: "test-results/optimistic-save-pending.png" });
    release();
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await expect(inline).toBeFocused();
    await expect(inline).toHaveText("Instant first edit and newer typing");
    await page
      .getByRole("button", { name: "Options for Heading", exact: true })
      .click();
    const settings = page.getByRole("complementary", { name: "Edit content" });
    await expect(
      settings.getByRole("textbox", { name: "Heading", exact: true }),
    ).toHaveCount(0);
    await expect(
      settings.getByRole("textbox", { name: "Caption", exact: true }),
    ).toHaveCount(1);
    await page.getByRole("button", { name: "More tools", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Appearance", exact: true })
      .click();
    const appearance = page.getByRole("complementary", {
      name: "Appearance",
      exact: true,
    });
    await appearance.getByRole("combobox", { name: "Background" }).click();
    await page.getByText("Dark", { exact: true }).click();
    await expect(page.locator("main section").first()).toHaveCSS(
      "background-color",
      "lab(2.75381 0 0)",
    );
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    const saved = await (
      await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
    ).json();
    expect(saved.layout[0].heading).toBe("Instant first edit and newer typing");
    expect(saved.layout[0].privateNote).toBe("Retain private");
    expect(saved.layout[0].appearance.tone).toBe("dark");
    await testInfo.attach("optimistic-editor", {
      body: await page.screenshot({
        path: "test-results/optimistic-options.png",
      }),
      contentType: "image/png",
    });
  } finally {
    release();
  }
});

test("failed native save retains optimistic text and offers explicit recovery", async ({
  page,
}) => {
  const doc = await createEditor(page);
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (route.request().method() === "PATCH")
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          errors: [{ message: "Synthetic unavailable save" }],
        }),
      });
    else await route.continue();
  });
  const inline = await selectHeading(page);
  await inline.fill("Keep my unsaved working copy");
  await expect(
    page.getByRole("alert").filter({ hasText: "Saving did not finish" }),
  ).toBeVisible();
  await expect(
    page.locator('main [data-ve-field="heading"]').first(),
  ).toHaveText("Keep my unsaved working copy");
  await expect(
    page.getByRole("button", { name: "Download working copy" }),
  ).toBeVisible();
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toHaveCount(0);
  const saved = await (
    await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
  ).json();
  expect(saved.layout[0].heading).toBe("Immediate heading");
  await page.unroute(`**/api/pages/${doc.id}?*`);
  await page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
          ).json()
        ).layout[0].heading,
    )
    .toBe("Keep my unsaved working copy");
  await page.screenshot({ path: "test-results/optimistic-recovered.png" });
});

test("multiple fields edited during a pending save survive and unchanged server normalization is accepted", async ({
  page,
}) => {
  const doc = await createEditor(page);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((r) => (release = r)),
    pending = new Promise<void>((r) => (started = r));
  let delayed = false;
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (route.request().method() === "PATCH" && !delayed) {
      delayed = true;
      started();
      await held;
    }
    await route.continue();
  });
  try {
    const inline = await selectHeading(page);
    await inline.fill("First submitted heading");
    await pending;
    await inline.fill("Newer heading while saving");
    await page
      .getByRole("button", { name: "Options for Heading", exact: true })
      .click();
    const settings = page.getByRole("complementary", { name: "Edit content" });
    await settings
      .getByRole("textbox", { name: "Caption", exact: true })
      .fill("Newer caption while saving");
    await page.getByRole("button", { name: "More tools", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Page details", exact: true })
      .click();
    const details = page.getByRole("complementary", { name: "Page details" });
    await details
      .getByRole("textbox", { name: /^Title/ })
      .fill("  Canonical normalized title  ");
    release();
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await expect(details.getByRole("textbox", { name: /^Title/ })).toHaveValue(
      "Canonical normalized title",
    );
    await page
      .getByRole("button", { name: "Close Page details panel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Options for Heading", exact: true })
      .click();
    await expect(
      settings.getByRole("textbox", { name: "Caption", exact: true }),
    ).toHaveValue("Newer caption while saving");
    const saved = await (
      await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
    ).json();
    expect(saved.title).toBe("Canonical normalized title");
    expect(saved.layout[0].heading).toBe("Newer heading while saving");
    expect(saved.layout[0].caption).toBe("Newer caption while saving");
  } finally {
    release();
  }
});

for (const outcome of ["unavailable", "denied"] as const)
  test(`server preview ${outcome} preserves the working form after a saved draft`, async ({
    page,
  }) => {
    const doc = await createEditor(page);
    let saved = false,
      postSaveReads = 0,
      failed = false,
      writes = 0;
    page.on("response", (response) => {
      if (
        response.request().method() === "PATCH" &&
        new URL(response.url()).pathname === `/api/pages/${doc.id}` &&
        response.ok()
      ) {
        saved = true;
        writes++;
      }
    });
    await page.route("**/visual-editor?context=*", async (route) => {
      if (
        route.request().method() === "POST" &&
        saved &&
        ++postSaveReads === 2 &&
        !failed
      ) {
        failed = true;
        if (outcome === "unavailable") {
          await route.fulfill({
            status: 503,
            body: "Synthetic preview read failure",
          });
          return;
        }
        await page.request.post("/api/users/logout");
      }
      await route.continue();
    });
    const inline = await selectHeading(page);
    await inline.fill("Saved without replacing the native form");
    await inline.press("Tab");
    if (outcome === "unavailable") {
      await expect(
        page.getByText(
          "Your draft is saved. The server preview could not refresh.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("status", { name: "Draft saved", exact: true }),
      ).toBeVisible();
      const before = writes;
      await page
        .getByRole("button", { name: "Refresh saved preview", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Refresh saved preview",
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(page.locator("[data-server-revision]")).not.toHaveAttribute(
        "data-server-revision",
        String(doc._veRevision),
      );
      expect(writes).toBe(before);
    } else {
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Editing access expired or was revoked" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Download working copy",
          exact: true,
        }),
      ).toBeVisible();
      const oldURL = page.url();
      const deniedActivation = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/visual-editor/activate" &&
          response.request().method() === "POST",
      );
      page.once("dialog", (dialog) => dialog.accept());
      await page
        .getByRole("button", { name: "Reopen editor", exact: true })
        .click();
      expect((await deniedActivation).status()).toBe(403);
      await expect(page.getByText(/Could not reopen the editor/)).toBeVisible();
      expect(page.url()).toBe(oldURL);
      await expect(
        page.getByRole("link", { name: "Sign in (new tab)", exact: true }),
      ).toHaveAttribute("target", "_blank");
    }
    await expect(
      page.locator('main [data-ve-field="heading"]').first(),
    ).toHaveText("Saved without replacing the native form");
    await expect(
      page.getByRole("navigation", { name: "Editing toolbar" }),
    ).toBeVisible();
    expect(failed).toBe(true);
  });

test("an empty native layout can add its first section and edit its empty heading in place", async ({
  page,
}) => {
  await createEditor(page);
  const response = await page.request.post("/api/pages", {
    data: {
      title: "Empty layout",
      slug: `empty-${Date.now()}`,
      _status: "draft",
      layout: [],
    },
  });
  expect(response.ok()).toBe(true);
  const doc = (await response.json()).doc;
  await page.goto(`/visual-editor/start?collection=pages&id=${doc.id}`);
  await page
    .getByRole("button", { name: "Start editing", exact: true })
    .click();
  let releaseMetadata!: () => void, metadataStarted!: () => void;
  const metadataHeld = new Promise<void>((resolve) => {
    releaseMetadata = resolve;
  });
  const metadataRequest = new Promise<void>((resolve) => {
    metadataStarted = resolve;
  });
  let held = false;
  await page.route("**/visual-editor?*", async (route) => {
    if (
      !held &&
      route.request().method() === "POST" &&
      route.request().postData()?.includes("hero")
    ) {
      held = true;
      metadataStarted();
      await metadataHeld;
    }
    await route.continue();
  });
  try {
    await page.getByRole("button", { name: "Sections", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Add section", exact: true })
      .click();
    await page.getByRole("option", { name: "Hero", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Add a heading", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Close Sections panel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Select content", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Add a heading", exact: true })
      .click();
    await metadataRequest;
    await expect(
      page.getByRole("complementary", { name: "Edit content", exact: true }),
    ).toHaveCount(0);
    releaseMetadata();
    await page
      .locator('main [contenteditable="plaintext-only"]')
      .fill("First section, created inline");
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
            ).json()
          ).layout?.[0]?.heading,
      )
      .toBe("First section, created inline");
  } finally {
    releaseMetadata();
  }
});

test("sections drag on list and page keeps native order, undo, policy and keyboard cancellation", async ({
  page,
}, testInfo) => {
  const doc = await createEditor(page);
  const autosave = await observeAutosave(page, `/api/pages/${doc.id}`);
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  const panel = page.getByRole("complementary", {
    name: "Sections",
    exact: true,
  });
  const order = () =>
    page.locator("main section > h1,main section > h2").allTextContents();
  const before = await order();
  const rows = panel.locator("[data-ve-sortable]");
  const listHandle = rows
    .nth(2)
    .getByRole("button", { name: "Move Server data section", exact: true });
  const from = await listHandle.boundingBox();
  const target = await rows.nth(1).boundingBox();
  expect(from).toBeTruthy();
  expect(target).toBeTruthy();
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      new URL(request.url()).pathname === `/api/pages/${doc.id}`
    )
      writes++;
  });
  await page.mouse.move(from!.x + 20, from!.y + 20);
  await page.mouse.down();
  await page.mouse.move(from!.x + 20, from!.y + 10, { steps: 5 });
  await expect(listHandle).toHaveAttribute("aria-pressed", "true");
  // Observe longer than the demo autosave idle interval: dragging alone must not write.
  await autosave.advanceIdleWindow();
  expect(writes).toBe(0);
  await page.mouse.move(target!.x + 80, target!.y + target!.height / 2, {
    steps: 12,
  });
  await expect(rows.nth(1)).toHaveAttribute("data-ve-drop-target", "true");
  await page.mouse.up();
  await expect.poll(order).toEqual([before[0], before[2], before[1]]);
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  expect(
    (
      await (
        await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
      ).json()
    ).layout.map((b: any) => b.id),
  ).toEqual([doc.layout[0].id, doc.layout[2].id, doc.layout[1].id]);
  await page.getByRole("heading", { name: before[1], exact: true }).click();
  await page
    .locator('main [contenteditable="plaintext-only"]')
    .fill("Text changed after moving");
  before[1] = "Text changed after moving";
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await panel
    .getByRole("button", { name: "Undo section change", exact: true })
    .click();
  await expect.poll(order).toEqual(before);

  const pageHandle = page
    .locator(`[data-ve-canvas-handle="${doc.layout[2].id}"]`)
    .getByRole("button", { name: "Move Server data section", exact: true });
  const canvasTextSection = page.locator(
    `[data-ve-canvas-handle="${doc.layout[1].id}"]`,
  );
  // Undo changes the page order before the canvas handles are repositioned.
  // Hover waits for this handle to be stable and receive the pointer.
  await pageHandle.hover();
  await page.mouse.down();
  const targetPoint = await page
    .locator(`main [data-ve-block="${doc.layout[1].id}"]:not([data-ve-field])`)
    .evaluate((section) => {
      const { x, y, height } = section.getBoundingClientRect();
      return { x: x + 100, y: y + height / 2 };
    });
  await page.mouse.move(targetPoint.x, targetPoint.y, { steps: 12 });
  await expect(pageHandle).toHaveAttribute("aria-pressed", "true");
  await expect(
    canvasTextSection.locator("[data-ve-drop-indicator]"),
  ).toBeVisible();
  await page.mouse.up();
  await expect.poll(order).toEqual([before[0], before[2], before[1]]);
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Undo section change", exact: true })
    .click();
  await expect.poll(order).toEqual(before);
  // Keyboard reordering uses real page-bound rectangles, with no framework-specific canvas wrapper.
  await page
    .locator("main section")
    .nth(1)
    .evaluate((element: HTMLElement) => {
      element.style.minHeight = "1400px";
    });
  const canvasText = canvasTextSection.getByRole("button", {
    name: "Move Text section",
    exact: true,
  });
  await canvasText.focus();
  await page.keyboard.press("Space");
  await expect(canvasText).toHaveAttribute("aria-pressed", "true");
  await expect(canvasTextSection).toHaveAttribute("data-ve-drag-over", "true");
  // KeyboardSensor attaches its document movement listener asynchronously after
  // start; aria-pressed is already synchronous. Complete a browser frame cycle
  // before the next physical key, also allowing the tall fixture to be measured.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("ArrowDown");
  await expect(
    page.locator(`[data-ve-canvas-handle="${doc.layout[2].id}"]`),
  ).toHaveAttribute("data-ve-drag-over", "true");
  await expect(page.locator("[data-ve-drop-indicator]")).toBeVisible();
  await page.keyboard.press("Space");
  await expect.poll(order).toEqual([before[0], before[2], before[1]]);
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Undo section change", exact: true })
    .click();
  await expect.poll(order).toEqual(before);
  const hero = panel.getByRole("button", {
    name: "Move Hero section",
    exact: true,
  });
  await expect(hero).toBeDisabled();
  await expect(
    panel.getByText("Hero · Fixed first", { exact: true }),
  ).toBeVisible();
  await expect.poll(order).toEqual(before);
  const text = panel.getByRole("button", {
    name: "Move Text section",
    exact: true,
  });
  await text.focus();
  await page.keyboard.press("Space");
  await expect(text).toHaveAttribute("aria-pressed", "true");
  await expect(rows.nth(1)).toHaveAttribute("data-ve-drag-over", "true");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect.poll(order).toEqual(before);
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Add section", exact: true })
    .click();
  await expect(
    page.getByRole("option", { name: "Text", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("listbox")).toHaveCSS("opacity", "1");
  await page.screenshot({
    path: "test-results/compact-toolbar-sections-select.png",
  });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toBeHidden();
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "More tools", exact: true }),
  ).toBeInViewport();
  await expect(panel).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "test-results/compact-toolbar-mobile.png" });
  await testInfo.attach("reorder-persistence", {
    body: JSON.stringify({
      document: doc.id,
      pointerList: true,
      keyboardCanvas: true,
      cancel: true,
      firstBlockPolicy: true,
      noWritesDuringDrag: true,
    }),
    contentType: "application/json",
  });
});

test("context panels preserve keyboard focus and compact disclosure", async ({
  page,
}) => {
  await createEditor(page);
  const sections = page.getByRole("button", { name: "Sections", exact: true });
  await sections.focus();
  await sections.press("Enter");
  const panel = page.getByRole("complementary", {
    name: "Sections",
    exact: true,
  });
  await expect(
    panel.getByRole("button", { name: /1\. Immediate heading/ }),
  ).toBeFocused();
  await panel
    .getByRole("button", { name: "Close Sections panel", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(sections).toBeFocused();
  const more = page.getByRole("button", { name: "More tools", exact: true });
  await more.focus();
  await more.press("Enter");
  await expect(page.getByRole("menu", { name: "More tools" })).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Page details", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("menuitem", { name: "Check saved content", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(
    page.getByRole("menuitem", { name: "Page details", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const details = page.getByRole("complementary", {
    name: "Page details",
    exact: true,
  });
  await expect(details.getByRole("textbox", { name: /^Title/ })).toBeFocused();
  await details
    .getByRole("button", { name: "Close Page details panel", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(more).toBeFocused();
  const minimize = page.getByRole("button", {
    name: "Minimize editor",
    exact: true,
  });
  await minimize.focus();
  await minimize.press("Enter");
  const launcher = page.getByRole("button", { name: "Edit page", exact: true });
  await expect(launcher).toBeFocused();
  await launcher.press("Enter");
  await expect(
    page.getByRole("button", { name: "Select content", exact: true }),
  ).toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toHaveCSS("transition-duration", "0s");
});

test("direct editing stays active across text, panels and section navigation", async ({
  page,
}, testInfo) => {
  const doc = await createEditor(page);
  // The normal task requires no mode button between fields.
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  let inline = page.locator('main [contenteditable="plaintext-only"]');
  await expect(inline).toBeFocused();
  await inline.fill("A clearer page title");
  await page
    .getByRole("heading", { name: "Second editable section", exact: true })
    .click();
  inline = page.locator('main [contenteditable="plaintext-only"]');
  await expect(inline).toBeFocused();
  await inline.fill("A useful second section");
  await page.locator('main [data-ve-field="caption"]').click();
  await expect(inline).toBeFocused();
  await inline.fill("Write directly where the content lives.");
  await inline.press("Escape");
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Search appearance", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "Search appearance", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("heading", { name: "A clearer page title", exact: true })
    .click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  await expect(inline).toBeFocused();
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  const panel = page.getByRole("complementary", {
    name: "Sections",
    exact: true,
  });
  await panel
    .getByRole("button", { name: /2\. A useful second section/ })
    .click();
  await expect(panel).toHaveCount(0);
  await expect(inline).toHaveText("A useful second section");
  await expect(inline).toBeFocused();
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  await panel
    .getByRole("button", { name: "Settings for Text section", exact: true })
    .click();
  const settings = page.getByRole("complementary", {
    name: "Edit content",
    exact: true,
  });
  await expect(
    settings.getByRole("textbox", { name: "Heading", exact: true }),
  ).toHaveValue("A useful second section");
  await page
    .getByRole("button", { name: "Back to sections", exact: true })
    .click();
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Undo section change", exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("combobox", { name: "Add section", exact: true })
    .click();
  await expect(
    page.getByRole("option", { name: "Hero", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("option", { name: "Text", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  const saved = await (
    await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
  ).json();
  expect(saved.layout[0].heading).toBe("A clearer page title");
  expect(saved.layout[1].heading).toBe("A useful second section");
  expect(saved.layout[0].caption).toBe(
    "Write directly where the content lives.",
  );
  await page.screenshot({ path: "test-results/direct-editing-desktop.png" });
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(
    page
      .getByRole("navigation", { name: "Editing toolbar" })
      .getByRole("button", { name: "Select content", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sections", exact: true }),
  ).toBeInViewport();
  const bounds = await page
    .getByRole("navigation", { name: "Editing toolbar" })
    .locator("button")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const r = node.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }),
    );
  expect(bounds.every((r) => r.left >= 0 && r.right <= 320)).toBe(true);
  await page.screenshot({ path: "test-results/direct-editing-mobile.png" });
  await testInfo.attach("task-flow", {
    body: JSON.stringify({
      directClicksForThreeFields: 3,
      rearmClicks: 0,
      panelClosesOnPageSelection: true,
      rowSelectsContent: true,
      settingsSeparate: true,
      invalidAddOptionsHidden: true,
      allThreeFieldsPersisted: true,
      mobileIconNamesAccessible: true,
    }),
    contentType: "application/json",
  });
});

test("keyboard save keeps the caret and newer text, Escape closes settings without disabling editing", async ({
  page,
}) => {
  const doc = await createEditor(page);
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  const inline = page.locator('main [contenteditable="plaintext-only"]');
  await inline.fill("Keyboard save");
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => {
      release = resolve;
    }),
    pending = new Promise<void>((resolve) => {
      started = resolve;
    });
  let delayed = false;
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (
      route.request().method() === "PATCH" &&
      !new URL(route.request().url()).searchParams.has("autosave") &&
      !delayed
    ) {
      delayed = true;
      started();
      await held;
    }
    await route.continue();
  });
  try {
    await inline.press("ControlOrMeta+s");
    await pending;
    await expect(inline).toBeFocused();
    await moveCaretToEnd(inline);
    await inline.pressSequentially(" and keep typing");
    release();
    await expect(inline).toBeFocused();
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
            ).json()
          ).layout[0].heading,
      )
      .toBe("Keyboard save and keep typing");
    await page
      .getByRole("button", { name: "Options for Heading", exact: true })
      .click();
    const panel = page.getByRole("complementary", {
      name: "Edit content",
      exact: true,
    });
    await panel
      .getByRole("textbox", { name: "Caption", exact: true })
      .press("Escape");
    await expect(panel).toHaveCount(0);
    await page
      .getByRole("heading", { name: "Second editable section", exact: true })
      .click();
    await expect(inline).toBeFocused();
  } finally {
    release();
  }
});

test("an expired editing session reopens the saved draft with fresh authorization", async ({
  page,
}) => {
  await page.clock.install();
  const doc = await createEditor(page);
  const oldContext = new URL(page.url()).searchParams.get("context");
  await page.clock.fastForward(16 * 60 * 1000);
  await expect(
    page.getByRole("button", { name: "Reopen editor", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download working copy", exact: true }),
  ).toBeVisible();
  // Server timestamps use real time; the synthetic clock only exercises the client expiry boundary.
  await page.clock.setSystemTime(Date.now());
  await page
    .getByRole("button", { name: "Reopen editor", exact: true })
    .click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("context"))
    .not.toBe(oldContext);
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reopen editor", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  await expect(
    page.locator('main [contenteditable="plaintext-only"]'),
  ).toBeFocused();
  const saved = await page.request.get(
    `/api/pages/${doc.id}?draft=true&depth=0`,
  );
  expect((await saved.json()).layout[0].heading).toBe("Immediate heading");
  await page.goto("/visual-editor?context=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  await expect(
    page.getByRole("heading", { name: "Open the editor again", exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-ve-block]")).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.screenshot({
    path: "test-results/editor-link-recovery-mobile.png",
  });
  await page.getByRole("link", { name: "Open demo page", exact: true }).click();
  await page.getByRole("button", { name: "Edit page", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
});

test("German 320px dock contains every visible action and minimizes through its tools menu", async ({
  page,
}) => {
  await createEditor(page);
  await page
    .context()
    .addCookies([{ name: "payload-lng", value: "de", url: page.url() }]);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.reload();
  const dock = page.getByRole("navigation", { name: "Bearbeitungswerkzeuge" });
  await expect(
    page.getByRole("button", { name: "Inhalte auswählen", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Abschnitte", exact: true }),
  ).toBeVisible();
  const bounds = await dock.boundingBox();
  expect(bounds).toBeTruthy();
  for (const button of await dock.getByRole("button").all()) {
    if (!(await button.isVisible())) continue;
    const box = await button.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(bounds!.x + 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(
      bounds!.x + bounds!.width - 1,
    );
  }
  await page
    .getByRole("button", { name: "Weitere Werkzeuge", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Editor minimieren", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Seite bearbeiten", exact: true }),
  ).toBeVisible();
});

test("native dark controls remain accessible without changing the website theme", async ({
  page,
}) => {
  await createEditor(page);
  const websiteTheme = await page.locator("html").getAttribute("data-theme");
  await page
    .context()
    .addCookies([{ name: "payload-theme", value: "dark", url: page.url() }]);
  await page.reload();
  await expect(page.locator('[data-ve-ui][data-theme="dark"]')).toHaveCount(1);
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page.getByRole("menuitem", { name: "Appearance", exact: true }).click();
  const panel = page.getByRole("complementary", {
    name: "Appearance",
    exact: true,
  });
  await expect(
    panel.getByRole("combobox", { name: "Background" }),
  ).toBeVisible();
  expect(
    await panel.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  ).not.toBe("rgb(255, 255, 255)");
  expect(await page.locator("html").getAttribute("data-theme")).toBe(
    websiteTheme,
  );
  const audit = await new AxeBuilder({ page })
    .include("[data-ve-ui]")
    .analyze();
  expect(audit.violations).toEqual([]);
  await page.screenshot({ path: "test-results/frontend-dark.png" });
});

test("repeated contextual disclosure releases its document listeners and observers", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const types = new Set([
      "pointermove",
      "pointerleave",
      "keydown",
      "scroll",
      "resize",
      "focus",
      "message",
      "submit",
    ]);
    const active = new Map<string, { type: string }>();
    const ids = new WeakMap<object, number>();
    let next = 0;
    const add = EventTarget.prototype.addEventListener,
      remove = EventTarget.prototype.removeEventListener;
    const key = (
      target: EventTarget,
      type: string,
      callback: any,
      options: any,
    ) => {
      if (
        (target !== document && target !== window) ||
        !callback ||
        !types.has(type)
      )
        return;
      if (!ids.has(callback)) ids.set(callback, ++next);
      return `${target === document ? "document" : "window"}:${type}:${ids.get(callback)}:${typeof options === "boolean" ? options : Boolean(options?.capture)}`;
    };
    EventTarget.prototype.addEventListener = function (
      type,
      callback,
      options,
    ) {
      const id = key(this, type, callback, options);
      if (id) active.set(id, { type });
      return add.call(this, type, callback, options);
    };
    EventTarget.prototype.removeEventListener = function (
      type,
      callback,
      options,
    ) {
      const id = key(this, type, callback, options);
      if (id) active.delete(id);
      return remove.call(this, type, callback, options);
    };
    const observed = new Set<Set<Element>>();
    const NativeResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeResizeObserver {
      targets = new Set<Element>();
      constructor(callback: ResizeObserverCallback) {
        super(callback);
        observed.add(this.targets);
      }

      observe(target: Element, options?: ResizeObserverOptions) {
        this.targets.add(target);
        super.observe(target, options);
      }

      unobserve(target: Element) {
        this.targets.delete(target);
        super.unobserve(target);
      }

      disconnect() {
        this.targets.clear();
        super.disconnect();
      }
    };
    (window as any).__editorLifecycle = () => ({
      listeners: active.size,
      resizeTargets: [...observed].reduce(
        (count, targets) => count + targets.size,
        0,
      ),
      pointerMove: [...active.values()].filter(
        (value) => value.type === "pointermove",
      ).length,
    });
  });
  await createEditor(page);
  const cycle = async () => {
    await page.getByRole("button", { name: "Sections", exact: true }).click();
    await page
      .getByRole("button", { name: "Close Sections panel", exact: true })
      .click();
  };
  await cycle();
  const before = await page.evaluate(() => (window as any).__editorLifecycle());
  expect(before.pointerMove).toBeGreaterThan(0);
  for (let index = 0; index < 6; index++) await cycle();
  await expect
    .poll(() => page.evaluate(() => (window as any).__editorLifecycle()))
    .toEqual(before);
});

test("large documents keep native inline input within the active interaction budget", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  await createEditor(page);
  const response = await page.request.post("/api/pages", {
    data: {
      title: "Large document",
      slug: `large-${Date.now()}`,
      _status: "draft",
      layout: [
        {
          blockType: "hero",
          heading: "Large document heading",
          privateNote: "Retain this",
        },
        ...Array.from({ length: 74 }, (_, index) => ({
          blockType: "text",
          heading: `Section ${index + 1}`,
        })),
      ],
    },
  });
  expect(response.ok()).toBe(true);
  const document = (await response.json()).doc;
  await page.goto(`/visual-editor/start?collection=pages&id=${document.id}`);
  await page
    .getByRole("button", { name: "Start editing", exact: true })
    .click();
  // The website heading exists in the server shell before the editor hydrates.
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
  await page
    .getByRole("heading", { name: "Large document heading", exact: true })
    .click();
  const inline = page.locator('main [contenteditable="plaintext-only"]');
  await inline.evaluate((element: HTMLElement) => {
    const samples: number[] = [];
    (window as any).__inlineFrames = samples;
    element.addEventListener("input", () => {
      const start = performance.now();
      requestAnimationFrame(() => samples.push(performance.now() - start));
    });
  });
  await moveCaretToEnd(inline);
  await inline.pressSequentially(" feels immediate");
  await expect
    .poll(() => page.evaluate(() => (window as any).__inlineFrames.length))
    .toBeGreaterThanOrEqual(15);
  const frames: number[] = await page.evaluate(
    () => (window as any).__inlineFrames,
  );
  const ordered = [...frames].sort((a, b) => a - b),
    p95 = ordered[Math.ceil(ordered.length * 0.95) - 1];
  expect(p95).toBeLessThan(100);
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `/api/pages/${document.id}?draft=true&depth=0`,
            )
          ).json()
        ).layout[0].heading,
    )
    .toBe("Large document heading feels immediate");
  await testInfo.attach("large-document-budget", {
    body: JSON.stringify({
      blocks: 75,
      samples: frames.length,
      inputFrameP95Ms: p95,
      budgetMs: 100,
    }),
    contentType: "application/json",
  });
});

test("native save errors reveal an unmounted field and retry the same form", async ({
  page,
}) => {
  const doc = await createEditor(page, "validatedPages");
  // Model a slow revision check while native onChange metadata refreshes complete.
  await page.route("**/visual-editor/status?*", async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Page details", exact: true })
    .click();
  const details = page.getByRole("complementary", {
    name: "Page details",
    exact: true,
  });
  await details.getByRole("textbox", { name: /^Title/ }).fill("Rejected title");
  await details
    .getByRole("button", { name: "Close Page details panel", exact: true })
    .click();
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("button", { name: "Edit Title", exact: true }).click();
  const correction = page.getByRole("complementary", {
    name: "Fix field",
    exact: true,
  });
  const title = correction.getByRole("textbox", { name: /^Title/ });
  await expect(title).toHaveValue("Rejected title");
  await expect(title).toBeFocused();
  await expect(
    correction.getByText("Use a different title.", { exact: true }).first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 760 });
  await page.screenshot({
    path: "test-results/native-validation-correction.png",
  });
  await title.fill("Corrected native title");
  await correction
    .getByRole("button", { name: "Retry saving", exact: true })
    .click();
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await expect(correction).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "More tools", exact: true }),
  ).toBeFocused();
  const saved = await page.request.get(
    `/api/validatedPages/${doc.id}?draft=true&depth=0`,
  );
  expect((await saved.json()).title).toBe("Corrected native title");
});

test("native custom fields inside named tabs stay editable after background saves", async ({
  page,
}) => {
  const doc = await createEditor(page);
  const inline = await selectHeading(page);
  await inline.fill("A saved native heading");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Search appearance", exact: true })
    .click();
  const panel = page.getByRole("complementary", {
    name: "Search appearance",
    exact: true,
  });
  const title = panel.getByRole("textbox", {
    name: "Search title",
    exact: true,
  });
  await expect(title).toBeVisible();
  await title.fill("Native named tab title");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await expect(title).toHaveValue("Native named tab title");
  const saved = await page.request.get(
    `/api/pages/${doc.id}?draft=true&depth=0`,
  );
  expect((await saved.json()).meta.title).toBe("Native named tab title");
});

/** Merely selecting content must never turn layout whitespace into a persisted content change. */
test("focusing inline content does not save rendered whitespace until actual input", async ({
  page,
}) => {
  const original = "First line\nSecond line";
  const doc = await createEditor(page, "pages", original);
  const autosave = await observeAutosave(page, `/api/pages/${doc.id}`);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      new URL(request.url()).pathname === `/api/pages/${doc.id}`
    )
      writes++;
  });
  const heading = page.locator('main [data-ve-field="heading"]').first();
  await heading.click();
  await expect(heading).toHaveAttribute("contenteditable", "plaintext-only");
  await heading.press("Tab");
  await autosave.advanceIdleWindow();
  expect(writes).toBe(0);
  expect(
    (
      await (
        await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
      ).json()
    ).layout[0].heading,
  ).toBe(original);
  await heading.fill("An intentional change");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
          ).json()
        ).layout[0].heading,
    )
    .toBe("An intentional change");
  expect(writes).toBeGreaterThan(0);
});

test("inline adoption preserves rendered fallbacks until the user changes them", async ({
  page,
}) => {
  const doc = await createEditor(page, "pages", "Immediate heading", true);
  const heading = page.locator('main [data-ve-field="heading"]').nth(2);
  await heading.click();
  await expect(heading).toHaveAttribute("contenteditable", "plaintext-only");
  await expect(heading).toHaveText("Optimistic proof");
  await heading.press("Tab");
  await expect(heading).toHaveText("Optimistic proof");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await heading.click();
  await moveCaretToEnd(heading);
  await heading.pressSequentially(" with an explicit override");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
          ).json()
        ).layout[2].heading,
    )
    .toBe("Optimistic proof with an explicit override");
  await expect(heading).toHaveText(
    "Optimistic proof with an explicit override",
  );
});

test("in-place activation and exit preserve the website, URL and viewport while loading unpublished drafts", async ({
  page,
}) => {
  const doc = await createEditor(
    page,
    "pages",
    "Immediate heading",
    false,
    true,
    "inplace",
  );
  const review = await page.request.post("/api/visual-editor/review", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      target: { collection: "pages", id: doc.id, root: "layout" },
      candidate: doc,
    },
  });
  expect(review.ok(), await review.text()).toBeTruthy();
  const publish = await page.request.patch(`/api/pages/${doc.id}`, {
    data: {
      ...doc,
      _status: "published",
      _veReviewToken: (await review.json()).token,
    },
  });
  expect(publish.ok(), await publish.text()).toBeTruthy();
  const live = (await publish.json()).doc;
  const draft = await page.request.patch(`/api/pages/${doc.id}?draft=true`, {
    data: {
      _veRevision: live._veRevision,
      layout: live.layout.map((block: any, index: number) =>
        index === 0 ? { ...block, heading: "Unpublished headline" } : block,
      ),
    },
  });
  expect(draft.ok(), await draft.text()).toBeTruthy();
  await page.context().clearCookies({ name: /^payload-ve-/ });
  let releaseHydration!: () => void;
  const hydrationHeld = new Promise<void>((resolve) => {
    releaseHydration = resolve;
  });
  const deferScript = async (route: import("@playwright/test").Route) => {
    await hydrationHeld;
    await route.continue();
  };
  await page.route("**/_next/static/**/*.js", deferScript);
  try {
    await page.goto(`/pages/${doc.slug}?campaign=kept#site-footer`, {
      waitUntil: "commit",
    });
    await expect(
      page.getByRole("button", { name: "Edit page", exact: true }),
    ).toBeDisabled();
  } finally {
    releaseHydration();
  }
  await expect(
    page.getByRole("heading", { name: "Immediate heading", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    (window as any).__editorDocument = document;
    (window as any).__editorHeader = document.querySelector("header");
    (window as any).__editorFooter = document.querySelector("footer");
    window.scrollTo({ top: 180, behavior: "instant" });
  });
  const url = page.url(),
    y = await page.evaluate(() => scrollY);
  await page.getByRole("button", { name: "Edit page", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Editing toolbar" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Unpublished headline", exact: true }),
  ).toBeVisible();
  expect(page.url()).toBe(url);
  expect(
    await page.evaluate(
      () =>
        (window as any).__editorDocument === document &&
        (window as any).__editorHeader === document.querySelector("header") &&
        (window as any).__editorFooter === document.querySelector("footer"),
    ),
  ).toBe(true);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
  let releaseSave!: () => void, startedSave!: () => void;
  const heldSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const saveStarted = new Promise<void>((resolve) => {
    startedSave = resolve;
  });
  let delayed = false;
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (route.request().method() === "PATCH" && !delayed) {
      delayed = true;
      startedSave();
      await heldSave;
    }
    await route.continue();
  });
  const inline = page.locator('main [data-ve-field="heading"]').first();
  await inline.click();
  await inline.fill("Kept while saving");
  await saveStarted;
  try {
    await page.getByRole("link", { name: "Collection", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Stay on this page", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Stay on this page", exact: true })
      .click();
    expect(page.url()).toBe(url);
    await expect(inline).toHaveText("Kept while saving");
  } finally {
    releaseSave();
  }
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Exit editing", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit page", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Immediate heading", exact: true }),
  ).toBeVisible();
  expect(page.url()).toBe(url);
  expect(
    await page.evaluate(
      () =>
        (window as any).__editorDocument === document &&
        (window as any).__editorHeader === document.querySelector("header") &&
        (window as any).__editorFooter === document.querySelector("footer"),
    ),
  ).toBe(true);
});

test("the selected field retains its label and tint through a delayed save without moving its caret or dock", async ({
  page,
}) => {
  const doc = await createEditor(page);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saving = new Promise<void>((resolve) => {
    started = resolve;
  });
  let delayed = false;
  await page.route(`**/api/pages/${doc.id}?*`, async (route) => {
    if (route.request().method() === "PATCH" && !delayed) {
      delayed = true;
      started();
      await held;
    }
    await route.continue();
  });
  try {
    const inline = await selectHeading(page);
    const outline = page.locator("[data-ve-selection-outline]");
    const caption = outline.locator("span").first();
    await expect(caption).toBeVisible();
    await expect(caption).toContainText("Heading");
    const tint = await outline.evaluate(
      (element: Element) => getComputedStyle(element).backgroundColor,
    );
    expect(tint).not.toBe("rgba(0, 0, 0, 0)");
    const dock = page.getByRole("navigation", { name: "Editing toolbar" });
    const initialDock = (await dock.boundingBox())!;
    await inline.evaluate((element: HTMLElement) => {
      (window as any).__stableInline = element;
    });
    await inline.fill("A steady headline");
    await saving;
    await expect(caption).toBeVisible();
    expect(
      await outline.evaluate(
        (element: Element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe(tint);
    release();
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await expect(caption).toBeVisible();
    await expect(inline).toBeFocused();
    expect(
      await inline.evaluate(
        (element: HTMLElement) => element === (window as any).__stableInline,
      ),
    ).toBe(true);
    expect(
      await outline.evaluate(
        (element: Element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe(tint);
    const savedDock = (await dock.boundingBox())!;
    expect(savedDock.x).toBeCloseTo(initialDock.x, 0);
    expect(savedDock.y).toBeCloseTo(initialDock.y, 0);
    expect(savedDock.width).toBeCloseTo(initialDock.width, 0);
    await page.screenshot({ path: "test-results/stable-inline-selection.png" });
  } finally {
    release();
  }
});

test("the editor dock moves with its open native fields on desktop and phone", async ({
  page,
  context,
  browserName,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await createEditor(page);
  await selectHeading(page);
  await page
    .getByRole("button", { name: "Options for Heading", exact: true })
    .click();
  const panel = page.getByRole("complementary", {
    name: "Edit content",
    exact: true,
  });
  await panel
    .getByRole("button", { name: "Edit all section fields", exact: true })
    .click();
  const field = panel
    .getByRole("textbox", { name: "Heading", exact: false })
    .first();
  await expect(field).toHaveValue("Immediate heading");
  const fieldNode = await field.elementHandle();
  await field.fill("Editing while moving the editor");
  const dock = page.getByRole("navigation", { name: "Editing toolbar" });
  const grip = dock.getByRole("button", { name: "Move editor", exact: true });
  const wrapper = page.locator("[data-ve-dock]");
  const stack = page.locator("[data-ve-panel-stack]");

  async function dragTo(x: number, y: number) {
    const box = (await grip.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
  async function expectBeside(side: "left" | "right" | "top" | "bottom") {
    await expect(stack).toHaveAttribute("data-ve-panel-side", side);
    await expect
      .poll(async () => {
        const bar = (await dock.boundingBox())!;
        const box = (await panel.boundingBox())!;
        return {
          left: bar.x - box.x - box.width,
          right: box.x - bar.x - bar.width,
          top: bar.y - box.y - box.height,
          bottom: box.y - bar.y - bar.height,
        }[side];
      })
      .toBeGreaterThanOrEqual(7);
    await expect(panel).toBeInViewport({ ratio: 0.99 });
  }

  await expectBeside("top");
  await dragTo(1438, 320);
  await expect(wrapper).toHaveAttribute("data-ve-dock", "right");
  await expectBeside("left");
  await page.screenshot({ path: "test-results/editor-dock-right.png" });
  await dragTo(2, 330);
  await expect(wrapper).toHaveAttribute("data-ve-dock", "left");
  await expectBeside("right");
  const widthHandle = panel.getByRole("separator", {
    name: "Resize panel width",
  });
  const before = (await panel.boundingBox())!;
  await widthHandle.press("ArrowRight");
  await expect
    .poll(async () => (await panel.boundingBox())!.width)
    .toBeGreaterThan(before.width + 12);
  expect((await panel.boundingBox())!.x).toBeCloseTo(before.x, 0);

  await dragTo(680, 370);
  await expect(wrapper).toHaveAttribute("data-ve-dock", "floating");
  await expect(dock).toBeInViewport({ ratio: 0.99 });
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect(field).toHaveValue("Editing while moving the editor");
  expect(
    await field.evaluate((element, before) => element === before, fieldNode),
  ).toBe(true);

  const beforeNudge = (await dock.boundingBox())!;
  await grip.press("Alt+ArrowRight");
  await expect
    .poll(async () => (await dock.boundingBox())!.x)
    .toBeGreaterThan(beforeNudge.x + 12);
  const gripBox = (await grip.boundingBox())!;
  const beforeCancel = (await dock.boundingBox())!;
  await page.mouse.move(
    gripBox.x + gripBox.width / 2,
    gripBox.y + gripBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(70, 60, { steps: 6 });
  await grip.press("Escape");
  await page.mouse.up();
  expect((await dock.boundingBox())!.x).toBeCloseTo(beforeCancel.x, 0);
  expect((await dock.boundingBox())!.y).toBeCloseTo(beforeCancel.y, 0);

  const top = page.getByRole("menuitem", { name: "Dock at top", exact: true });
  await grip.click();
  await expect(top).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(top).toHaveCount(0);
  await grip.press("Enter");
  await expect(top).toBeVisible();
  await page.keyboard.press("Home");
  await expect(top).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(wrapper).toHaveAttribute("data-ve-dock", "top");
  await expectBeside("bottom");
  await page.screenshot({ path: "test-results/editor-dock-top.png" });
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeAttached();
  await page.reload();
  await expect(wrapper).toHaveAttribute("data-ve-dock", "top");

  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await selectHeadingAfterReload();
  await expectBeside("bottom");
  if (browserName === "chromium") {
    const touch = await context.newCDPSession(page);
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const start = (await grip.boundingBox())!;
    const x = start.x + start.width / 2;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: start.y + start.height / 2 }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: 680 }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: 718 }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(wrapper).toHaveAttribute("data-ve-dock", "bottom");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expectBeside("top");
    await touch.detach();
  }
  await page.screenshot({ path: "test-results/editor-dock-320.png" });
  await dock
    .getByRole("button", { name: "Minimize editor", exact: true })
    .click();
  await dock.getByRole("button", { name: "Edit page", exact: true }).click();
  await expect(grip).toBeInViewport();
  expect(errors).toEqual([]);

  async function selectHeadingAfterReload() {
    await dock
      .getByRole("button", { name: "Select content", exact: true })
      .click();
    await page
      .getByRole("heading", {
        name: "Editing while moving the editor",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Options for Heading", exact: true })
      .click();
  }
});

test("native field panels resize from the top and left, retain fields and match the admin input scale", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const doc = await createEditor(page);
  const inline = await selectHeading(page);
  await page
    .getByRole("button", { name: "Options for Heading", exact: true })
    .click();
  const panel = page.getByRole("complementary", {
    name: "Edit content",
    exact: true,
  });
  await panel
    .getByRole("button", { name: "Edit all section fields", exact: true })
    .click();
  const field = panel
    .getByRole("textbox", { name: "Heading", exact: false })
    .first();
  await expect(field).toHaveValue("Immediate heading");
  const before = (await panel.boundingBox())!;
  const inputBefore = await field.evaluate((element: HTMLElement) => {
    (window as any).__panelField = element;
    const css = getComputedStyle(element);
    return {
      height: css.height,
      size: css.fontSize,
      padding: css.padding,
      line: css.lineHeight,
    };
  });
  // This is Payload's desktop baseline, independent of the website's 16px html font size.
  expect(inputBefore.size).toBe("13px");
  expect(inputBefore.height).toBe("40px");
  const width = panel.getByRole("separator", { name: "Resize panel width" });
  const left = (await width.boundingBox())!;
  await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
  await page.mouse.down();
  await page.mouse.move(left.x - 180, left.y + left.height / 2, { steps: 12 });
  await page.mouse.up();
  const wider = (await panel.boundingBox())!;
  expect(wider.width).toBeGreaterThan(before.width + 170);
  expect(wider.x + wider.width).toBeCloseTo(before.x + before.width, 0);
  const height = panel.getByRole("separator", { name: "Resize panel height" });
  const top = (await height.boundingBox())!;
  await page.mouse.move(top.x + top.width / 2, top.y + 3);
  await page.mouse.down();
  await page.mouse.move(top.x + top.width / 2, top.y - 140, { steps: 12 });
  await page.mouse.up();
  const taller = (await panel.boundingBox())!;
  expect(taller.height).toBeGreaterThan(wider.height + 120);
  expect(taller.y + taller.height).toBeCloseTo(wider.y + wider.height, 0);
  expect(
    await field.evaluate(
      (element: HTMLElement) => element === (window as any).__panelField,
    ),
  ).toBe(true);
  await field.fill("Resize keeps the field mounted");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await expect(field).toBeFocused();
  await width.focus();
  await width.press("ArrowRight");
  expect((await panel.boundingBox())!.width).toBeCloseTo(taller.width - 16, 0);
  await page.screenshot({ path: "test-results/native-resizable-panel.png" });
  await page.setViewportSize({ width: 320, height: 740 });
  const narrow = (await panel.boundingBox())!;
  expect(narrow.x).toBeGreaterThanOrEqual(0);
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(320);
  expect(narrow.y).toBeGreaterThanOrEqual(0);
  await expect(field).toHaveValue("Resize keeps the field mounted");
  await page.screenshot({
    path: "test-results/native-resizable-panel-320.png",
  });
  // Compare the same native field in the real admin, at the same desktop viewport.
  const admin = await context.newPage();
  try {
    await admin.setViewportSize({ width: 1440, height: 1000 });
    await admin.goto(`/admin/collections/pages/${doc.id}`);
    const expand = admin
      .getByRole("button", { name: /Show all|Expand all/ })
      .first();
    if (await expand.count()) await expand.click();
    const native = admin
      .getByRole("textbox", { name: "Heading", exact: false })
      .first();
    await expect(native).toBeVisible();
    expect(
      await native.evaluate((element: HTMLElement) => {
        const css = getComputedStyle(element);
        return {
          height: css.height,
          size: css.fontSize,
          padding: css.padding,
          line: css.lineHeight,
        };
      }),
    ).toEqual(inputBefore);
  } finally {
    await admin.close();
  }
  expect(errors).toEqual([]);
  void inline;
});

test("streamed saved previews keep the native editor mounted throughout structural acknowledgement", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const doc = await createEditor(
    page,
    "pages",
    "Immediate heading",
    false,
    false,
    "streaming-optimistic",
  );
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  const panel = page.getByRole("complementary", {
    name: "Sections",
    exact: true,
  });
  const toolbar = page.getByRole("navigation", { name: "Editing toolbar" });
  await toolbar.evaluate((element: HTMLElement) => {
    const scope = window as any;
    scope.__streamToolbar = element;
    scope.__streamHidden = 0;
    scope.__streamTracking = true;
    function sample() {
      if (!scope.__streamTracking) return;
      if (!element.isConnected || element.getBoundingClientRect().height === 0)
        scope.__streamHidden++;
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  try {
    const handle = panel.getByRole("button", {
      name: "Move Server data section",
      exact: true,
    });
    const from = (await handle.boundingBox())!;
    const target = (await panel
      .locator("[data-ve-sortable]")
      .nth(1)
      .boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 5 });
    await page.mouse.move(target.x + 80, target.y + target.height / 2, {
      steps: 12,
    });
    await expect(panel.locator("[data-ve-sortable]").nth(1)).toHaveAttribute(
      "data-ve-drop-target",
      "true",
    );
    await page.mouse.up();
    await expect
      .poll(async () => {
        const saved = await (
          await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
        ).json();
        return saved.layout.map((block: { id: string }) => block.id);
      })
      .toEqual([doc.layout[0].id, doc.layout[2].id, doc.layout[1].id]);
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        Number(
          await page
            .locator("main [data-server-revision]")
            .getAttribute("data-server-revision"),
        ),
      )
      .toBeGreaterThan(doc._veRevision);
    const beforeInlineRevision = Number(
      await page
        .locator("main [data-server-revision]")
        .getAttribute("data-server-revision"),
    );
    await page
      .getByRole("button", { name: "Close Sections panel", exact: true })
      .click();
    const inline = await selectHeading(page);
    await inline.fill("Streamed inline update");
    await expect(
      page.getByRole("status", { name: "Draft saved", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sections", exact: true }).click();
    await expect
      .poll(async () =>
        Number(
          await page
            .locator("main [data-server-revision]")
            .getAttribute("data-server-revision"),
        ),
      )
      .toBeGreaterThan(beforeInlineRevision);
    await expect(
      page.getByRole("heading", {
        name: "Streamed inline update",
        exact: true,
      }),
    ).toBeVisible();
    await expect(panel).toBeVisible();
    expect(
      await toolbar.evaluate(
        (element: HTMLElement) => element === (window as any).__streamToolbar,
      ),
    ).toBe(true);
    expect(await page.evaluate(() => (window as any).__streamHidden)).toBe(0);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: "test-results/streamed-preview-stable-editor.png",
    });
  } finally {
    await page.evaluate(() => {
      (window as any).__streamTracking = false;
    });
  }
});

test("show on page locates fragment blocks without selecting or changing native fields", async ({
  page,
}) => {
  const doc = await createEditor(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page
    .locator("main section")
    .first()
    .evaluate((element: HTMLElement) => {
      element.style.minHeight = "1500px";
    });
  const fragment = page
    .locator(`main [data-ve-block="${doc.layout[2].id}"]`)
    .first();
  await fragment.evaluate((element: HTMLElement) => {
    element.style.display = "contents";
  });
  expect(
    await fragment.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
  ).toBe(0);
  let writes = 0;
  page.on("request", (request) => {
    if (request.method() === "PATCH") writes++;
  });
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  const sections = page.getByRole("complementary", {
    name: "Sections",
    exact: true,
  });
  await sections
    .getByRole("button", { name: "Show Server data on page", exact: true })
    .click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  await expect(
    page.getByRole("heading", { name: "Server-only fragment", exact: true }),
  ).toBeInViewport();
  await expect(sections).toBeVisible();
  await expect(page.locator("main [contenteditable]")).toHaveCount(0);
  expect(writes).toBe(0);
  await sections
    .getByRole("button", {
      name: "Settings for Server data section",
      exact: true,
    })
    .click();
  const settings = page.getByRole("complementary", {
    name: "Edit content",
    exact: true,
  });
  const input = settings.getByRole("textbox", { name: "Heading", exact: true });
  await expect(input).toHaveValue("Server-only fragment");
  await input.evaluate((element) => {
    (window as any).__locateField = element;
  });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await settings
    .getByRole("button", { name: "Show section on page", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Server-only fragment", exact: true }),
  ).toBeInViewport();
  expect(
    await input.evaluate(
      (element) => element === (window as any).__locateField,
    ),
  ).toBe(true);
  await expect(input).toHaveValue("Server-only fragment");
  expect(writes).toBe(0);
  await page.screenshot({ path: "test-results/locate-section.png" });
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(
    settings.getByRole("button", { name: "Show section on page", exact: true }),
  ).toBeInViewport();
  await page.screenshot({ path: "test-results/locate-section-320.png" });
});

test("review and toolbar actions reopen after every dismissal", async ({
  page,
}) => {
  await createEditor(page);
  const trigger = page.getByRole("button", {
    name: "Review changes",
    exact: true,
  });
  for (const dismissal of ["button", "escape", "button"]) {
    await expect(trigger).toBeEnabled();
    await trigger.click();
    const review = page.getByRole("dialog", { name: "Document changes" });
    await expect(review).toBeVisible();
    if (dismissal === "escape") await review.press("Escape");
    else
      await review
        .getByRole("button", { name: "Close review", exact: true })
        .click();
    await expect(review).toHaveCount(0);
  }
  for (let pass = 0; pass < 3; pass++) {
    await page.getByRole("button", { name: "Sections", exact: true }).click();
    await expect(
      page.getByRole("complementary", { name: "Sections", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Close Sections panel", exact: true })
      .click();
    await page.getByRole("button", { name: "More tools", exact: true }).click();
    await expect(
      page.getByRole("menuitem", { name: "Exit editing", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("menuitem", { name: "Exit editing", exact: true })
      .press("Escape");
    await page
      .getByRole("button", { name: "Minimize editor", exact: true })
      .click();
    await page.getByRole("button", { name: "Edit page", exact: true }).click();
  }
});

test("typing bursts save once after idle and composition never saves partial input", async ({
  page,
}) => {
  const doc = await createEditor(page);
  const autosave = await observeAutosave(page, `/api/pages/${doc.id}`);
  let writes = 0;
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      request.url().includes(`/api/pages/${doc.id}?`)
    )
      writes++;
  });
  const inline = await selectHeading(page);
  await moveCaretToEnd(inline);
  await inline.pressSequentially("AB", { delay: 250 });
  await expect(inline).toHaveText("Immediate headingAB");
  expect(writes).toBe(0);
  const typedSave = autosave.response();
  await autosave.advanceIdleWindow();
  expect((await typedSave).ok()).toBe(true);
  expect(writes).toBe(1);
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await inline.press("Tab");
  await autosave.advanceIdleWindow();
  expect(writes).toBe(1);
  await inline.focus();
  await inline.dispatchEvent("compositionstart");
  await inline.fill("Composing text");
  await autosave.advanceIdleWindow();
  expect(writes).toBe(1);
  const composedSave = autosave.response();
  await inline.dispatchEvent("compositionend", { data: "Composing text" });
  await expect(inline).toHaveText("Composing text");
  await autosave.advanceIdleWindow();
  expect((await composedSave).ok()).toBe(true);
  expect(writes).toBe(2);
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  await autosave.advanceIdleWindow();
  expect(writes).toBe(2);
  const saved = await (
    await page.request.get(`/api/pages/${doc.id}?draft=true&depth=0`)
  ).json();
  expect(saved.layout[0].heading).toBe("Composing text");
});

test("compact dock has delayed accessible tooltips and resizes diagonally with active accent", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createEditor(page);
  const dock = page.getByRole("navigation", { name: "Editing toolbar" });
  expect((await dock.boundingBox())!.width).toBeLessThan(310);
  const select = dock.getByRole("button", {
    name: "Select content",
    exact: true,
  });
  await page.mouse.move(1, 1);
  await select.hover();
  await page.waitForTimeout(200);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(
    page.getByRole("tooltip", { name: "Select content", exact: true }),
  ).toBeVisible();
  await page.mouse.move(1, 1);
  await select.focus();
  await expect(select).toBeFocused();
  await select.press("Enter");
  await page
    .getByRole("heading", { name: "Immediate heading", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Options for Heading", exact: true })
    .click();
  const panel = page.getByRole("complementary", {
    name: "Edit content",
    exact: true,
  });
  const before = (await panel.boundingBox())!;
  const corner = panel.getByRole("button", {
    name: "Resize panel width and height",
    exact: true,
  });
  const box = (await corner.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x - 90, box.y - 90, { steps: 8 });
  await expect(panel).toHaveAttribute("data-resizing", "both");
  await page.screenshot({ path: "test-results/compact-corner-active.png" });
  await page.mouse.up();
  await expect(panel).not.toHaveAttribute("data-resizing", "both");
  const enlarged = (await panel.boundingBox())!;
  expect(enlarged.width).toBeGreaterThan(before.width + 80);
  expect(enlarged.height).toBeGreaterThan(before.height + 80);
  const active = (await corner.boundingBox())!;
  await page.mouse.move(active.x + 5, active.y + 5);
  await page.mouse.down();
  await page.mouse.move(active.x - 30, active.y - 30);
  await corner.press("Escape");
  await page.mouse.up();
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox())!.width).toBeCloseTo(enlarged.width, 0);
  await page.setViewportSize({ width: 320, height: 720 });
  expect((await dock.boundingBox())!.width).toBeLessThanOrEqual(296);
  await expect(
    dock.getByRole("button", { name: "Minimize editor", exact: true }),
  ).toBeInViewport();
  await page.screenshot({ path: "test-results/compact-dock-320.png" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const results = await new AxeBuilder({ page })
    .include("[data-ve-ui]")
    .analyze();
  expect(results.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test("review shows only changed fields, preserves the opening baseline and recovers from request failure", async ({
  page,
}) => {
  const doc = await createEditor(
    page,
    "pages",
    "Immediate heading",
    false,
    true,
  );
  const reviewed = await page.request.post("/api/visual-editor/review", {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      target: { collection: "pages", id: doc.id, root: "layout" },
      candidate: doc,
    },
  });
  expect(reviewed.ok()).toBeTruthy();
  const publication = await page.request.patch(`/api/pages/${doc.id}`, {
    data: {
      ...doc,
      _status: "published",
      _veReviewToken: (await reviewed.json()).token,
    },
  });
  expect(publication.ok()).toBeTruthy();
  const live = (await publication.json()).doc;
  const draft = await page.request.patch(`/api/pages/${doc.id}?draft=true`, {
    data: {
      _veRevision: live._veRevision,
      layout: live.layout.map((row: any, index: number) =>
        index === 0 ? { ...row, caption: "Earlier unpublished change" } : row,
      ),
    },
  });
  expect(draft.ok()).toBeTruthy();
  await page.goto(`/visual-editor/start?collection=pages&id=${doc.id}`);
  await page
    .getByRole("button", { name: "Start editing", exact: true })
    .click();
  const inline = await selectHeading(page);
  await inline.fill("A focused headline change");
  await expect(
    page.getByRole("status", { name: "Draft saved", exact: true }),
  ).toBeVisible();
  let fail = true;
  await page.route("**/api/visual-editor/review*", async (route) => {
    if (fail) {
      fail = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic review unavailable" }),
      });
    } else await route.continue();
  });
  const trigger = page.getByRole("button", {
    name: "Review changes",
    exact: true,
  });
  await trigger.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Synthetic review unavailable" }),
  ).toBeVisible();
  await trigger.click();
  const review = page.getByRole("dialog", { name: "Document changes" });
  await expect(review).toBeVisible();
  await expect(review.locator("[data-ve-diff-path]")).toHaveCount(2);
  await expect(review.getByText("Keep caption", { exact: true })).toBeVisible();
  await expect(review.getByText("Retain private", { exact: true })).toHaveCount(
    0,
  );
  await review.getByRole("button", { name: /^Since opening/ }).click();
  await expect(review.locator("[data-ve-diff-path]")).toHaveCount(1);
  await expect(
    review.getByText("Earlier unpublished change", { exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: "test-results/focused-session-review.png" });
  await review.getByRole("button", { name: /^Published/ }).click();
  await page.screenshot({ path: "test-results/focused-published-review.png" });
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(
    review.getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeInViewport();
  const audit = await new AxeBuilder({ page })
    .include("[data-ve-ui]")
    .analyze();
  expect(audit.violations).toEqual([]);
  await page.screenshot({ path: "test-results/focused-review-320.png" });
  await review
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(trigger).toBeFocused();
  await page
    .getByRole("button", { name: "Minimize editor", exact: true })
    .click();
  await page.getByRole("button", { name: "Edit page", exact: true }).click();
  await trigger.click();
  await review.getByRole("button", { name: /^Since opening/ }).click();
  await expect(review.locator("[data-ve-diff-path]")).toHaveCount(1);
  await review
    .getByRole("button", { name: "Close review", exact: true })
    .click();
});

test("confirmed custom actions can cancel, reopen and retry after failure", async ({
  page,
}) => {
  await createEditor(page);
  await page.getByRole("button", { name: "More tools", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Check saved content", exact: true })
    .click();
  const action = page.getByRole("button", {
    name: "Check saved content",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "Check saved draft",
    exact: true,
  });
  for (let cycle = 0; cycle < 3; cycle++) {
    await action.click();
    await expect(dialog).toBeVisible();
    if (cycle === 1) await dialog.press("Escape");
    else
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  let fail = true;
  await page.route("**/api/visual-editor/action*", async (route) => {
    if (fail) {
      fail = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic action unavailable" }),
      });
    } else await route.continue();
  });
  await action.click();
  await dialog.getByRole("button", { name: "Run check", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Run check", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/3 sections in the saved draft/)).toBeVisible();
  await action.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
});
