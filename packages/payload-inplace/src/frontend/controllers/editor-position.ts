export type EditorEdge = "top" | "right" | "bottom" | "left";
export type EditorPosition = { edge: EditorEdge | null; x: number; y: number };
export type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Viewport = Point & Size;

export const defaultEditorPosition: EditorPosition = {
  edge: "bottom",
  x: 1,
  y: 1,
};
const edges = ["top", "right", "bottom", "left"] as const;
const gap = 8;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(min, max), Math.max(min, value));

/** A stored position uses proportions of the available travel so it survives viewport changes. */
export function readEditorPosition(value: string | null): EditorPosition {
  try {
    const stored = JSON.parse(value ?? "null") as EditorPosition | null;
    if (
      stored &&
      (stored.edge === null || edges.includes(stored.edge)) &&
      Number.isFinite(stored.x) &&
      Number.isFinite(stored.y)
    ) {
      return {
        edge: stored.edge,
        x: clamp(stored.x, 0, 1),
        y: clamp(stored.y, 0, 1),
      };
    }
  } catch {
    // Browsers can retain an earlier or malformed preference.
  }
  return defaultEditorPosition;
}

function editorBounds(view: Viewport, dock: Size) {
  const gutter = view.width < 640 ? 12 : 20;
  const bottomInset = view.width < 640 ? 12 : 16;
  return {
    left: view.x + gutter,
    top: view.y + 12,
    right: view.x + view.width - gutter - dock.width,
    bottom: view.y + view.height - bottomInset - dock.height,
  };
}

/** Resolve an edge or a freely positioned dock inside the currently visible viewport. */
export function dockPoint(
  position: EditorPosition,
  view: Viewport,
  dock: Size,
): Point {
  const bounds = editorBounds(view, dock);
  const { edge, x, y } = position;
  return {
    x:
      edge === "left"
        ? bounds.left
        : edge === "right"
          ? Math.max(bounds.left, bounds.right)
          : bounds.left + Math.max(0, bounds.right - bounds.left) * x,
    y:
      edge === "top"
        ? bounds.top
        : edge === "bottom"
          ? Math.max(bounds.top, bounds.bottom)
          : bounds.top + Math.max(0, bounds.bottom - bounds.top) * y,
  };
}

/** Convert a pointer or keyboard move to a clamped position. Pointer drops snap near the closest edge. */
export function positionAt(
  point: Point,
  view: Viewport,
  dock: Size,
  drop?: Point,
): EditorPosition {
  const bounds = editorBounds(view, dock);
  const fraction = (value: number, start: number, end: number) =>
    end > start ? clamp((value - start) / (end - start), 0, 1) : 0;
  let edge: EditorEdge | null = null;
  if (drop) {
    const distance = [
      drop.y - view.y,
      view.x + view.width - drop.x,
      view.y + view.height - drop.y,
      drop.x - view.x,
    ];
    const closest = Math.min(...distance);
    if (closest <= 28) edge = edges[distance.indexOf(closest)]!;
  }
  return {
    edge,
    x: fraction(point.x, bounds.left, bounds.right),
    y: fraction(point.y, bounds.top, bounds.bottom),
  };
}

const inward = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
} as const;

/** Place and constrain the contextual panel against the dock. On narrow screens the panel falls back above or below. */
export function panelPlacement(
  position: EditorPosition,
  view: Viewport,
  dock: Size,
  panel: Size,
) {
  const at = dockPoint(position, view, dock);
  const minX = view.x + 12;
  const minY = view.y + 12;
  const maxX = view.x + view.width - 12;
  const maxY = view.y + view.height - 12;
  const space = {
    top: at.y - minY - gap,
    right: maxX - at.x - dock.width - gap,
    bottom: maxY - at.y - dock.height - gap,
    left: at.x - minX - gap,
  };
  const vertical = space.top >= space.bottom ? "top" : "bottom";
  const horizontal = space.left >= space.right ? "left" : "right";
  const preferred = position.edge ? inward[position.edge] : horizontal;
  const isSide = (side: EditorEdge) => side === "left" || side === "right";
  const side =
    isSide(preferred) && space[preferred] < 280 ? vertical : preferred;
  const maxWidth = Math.max(1, isSide(side) ? space[side] : maxX - minX);
  const maxHeight = Math.max(1, isSide(side) ? maxY - minY : space[side]);
  const width = Math.min(panel.width, maxWidth);
  const height = Math.min(panel.height, maxHeight);
  const alignRight = at.x + dock.width / 2 >= view.x + view.width / 2;
  const alignBottom = at.y + dock.height / 2 >= view.y + view.height / 2;
  const x =
    side === "left"
      ? at.x - gap - width
      : side === "right"
        ? at.x + dock.width + gap
        : alignRight
          ? at.x + dock.width - width
          : at.x;
  const y =
    side === "top"
      ? at.y - gap - height
      : side === "bottom"
        ? at.y + dock.height + gap
        : alignBottom
          ? at.y + dock.height - height
          : at.y;
  return {
    dock: at,
    panel: {
      x: clamp(x, minX, maxX - width),
      y: clamp(y, minY, maxY - height),
    },
    side,
    maxWidth,
    maxHeight,
    resizeX: (isSide(side) ? side : alignRight ? "left" : "right") as
      | "left"
      | "right",
    resizeY: (!isSide(side) ? side : alignBottom ? "top" : "bottom") as
      | "top"
      | "bottom",
    feedback: isSide(side) ? vertical : alignRight ? "left" : "right",
  };
}
