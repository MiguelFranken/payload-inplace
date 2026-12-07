import { expect, it } from "vitest";
import {
  defaultEditorPosition,
  dockPoint,
  panelPlacement,
  positionAt,
  readEditorPosition,
} from "@internal/frontend/controllers/editor-position";

it("retains edge and relative position across viewport changes and rejects invalid stored coordinates", () => {
  const dock = { width: 250, height: 44 };
  const desktop = { x: 0, y: 0, width: 1440, height: 900 };
  const bottom = dockPoint(defaultEditorPosition, desktop, dock);
  expect(bottom).toEqual({ x: 1170, y: 840 });
  const top = positionAt({ x: 450, y: -15 }, desktop, dock, { x: 480, y: 6 });
  expect(top.edge).toBe("top");
  const decoded = readEditorPosition(JSON.stringify(top));
  expect(decoded).toEqual(top);
  const moved = dockPoint(
    decoded,
    { x: 60, y: 80, width: 800, height: 600 },
    dock,
  );
  expect(moved.x).toBeCloseTo(270.7, 1);
  expect(moved.y).toBe(92);
  expect(readEditorPosition('{"edge":"bottom","x":"1","y":0}')).toEqual(
    defaultEditorPosition,
  );
});

it("limits a side panel on a narrow visual viewport and preserves the visible dock offset", () => {
  const view = { x: 30, y: 110, width: 320, height: 430 };
  const dock = { width: 250, height: 44 };
  const form = { width: 590, height: 560 };
  const placement = panelPlacement(
    { edge: "right", x: 1, y: 1 },
    view,
    dock,
    form,
  );
  expect(placement).toMatchObject({
    dock: { x: 88, y: 484 },
    panel: { x: 42, y: 122 },
    side: "top",
    maxWidth: 296,
    maxHeight: 354,
    resizeY: "top",
  });
});
