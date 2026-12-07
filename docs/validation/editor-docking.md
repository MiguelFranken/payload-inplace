# Moving the editor

The production demo was tested with native Payload fields and an isolated
MongoDB fixture. At 1440 × 900 in Chromium, dragging the grip moved the toolbar
freely and docked it on either side. The open panel moved inward and kept the
same input element and draft value. The width resize handle followed the panel
edge. Alt+Right moved the toolbar, Escape canceled an in-progress drag, and
the keyboard menu docked it at the top. Reloading restored that position and
the saved heading.

At 320 × 720 with reduced motion, the selected field's actions remained
accessible under the top dock. Emulated touch moved the toolbar to the bottom
and brought the panel above it. The panel stayed within the viewport, and the
editor could still collapse and reopen. The browser test captures the right
dock, top dock and narrow viewport under `test-results/`.

```sh
VE_TEST_SCHEMA=1 corepack pnpm test:e2e:prod tests/browser/optimistic.e2e.spec.ts \
  --grep 'the editor dock moves|native field panels resize|German 320px dock|compact dock has|repeated contextual disclosure'
```

All five Chromium cases passed. The same docking case passed in WebKit at both
widths with mouse and keyboard input. The geometry tests cover restoring stored
positions, edge placement, visual viewport offsets and the narrow-screen
fallback. The active editor's own gzip module budget grew by 4,373 bytes
compared with the published 0.2.6 archive. The registration module and optional
feature measurements stayed the same.
