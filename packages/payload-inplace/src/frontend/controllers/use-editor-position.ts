"use client";

import {
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  defaultEditorPosition,
  dockPoint,
  panelPlacement,
  positionAt,
  readEditorPosition,
  type EditorEdge,
  type EditorPosition,
  type Point,
} from "./editor-position";

const storageKey = "payload-inplace:editor-position:v1";

function viewport() {
  const visual = window.visualViewport;
  return {
    x: visual?.offsetLeft ?? 0,
    y: visual?.offsetTop ?? 0,
    width: visual?.width ?? window.innerWidth,
    height: visual?.height ?? window.innerHeight,
  };
}

/** Keep layout writes local to the chrome while the pointer moves. Native fields and the draft stay mounted. */
export function useEditorPosition() {
  const dock = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dockBounds = useRef<Pick<
    DOMRect,
    "left" | "right" | "top" | "bottom"
  > | null>(null);
  const position = useRef<EditorPosition>(defaultEditorPosition);
  const drag = useRef<{
    pointerId: number;
    start: Point;
    origin: Point;
    pending?: EditorPosition;
  } | null>(null);
  const suppressClick = useRef(false);

  function dockSize() {
    return {
      width: dock.current?.offsetWidth ?? 0,
      height: dock.current?.offsetHeight ?? 0,
    };
  }

  function paint(value: EditorPosition) {
    const toolbar = dock.current;
    const stack = panel.current;
    if (!toolbar || !stack) return;
    const view = viewport();
    const horizontalInset = view.width < 640 ? 24 : 40;
    toolbar.style.setProperty(
      "--pve-dock-max-width",
      `${Math.max(1, view.width - horizontalInset)}px`,
    );
    const size = dockSize();
    const layout = panelPlacement(value, view, size, {
      width: stack.offsetWidth,
      height: stack.offsetHeight,
    });
    dockBounds.current = {
      left: layout.dock.x,
      top: layout.dock.y,
      right: layout.dock.x + size.width,
      bottom: layout.dock.y + size.height,
    };
    toolbar.style.setProperty("--pve-dock-x", `${layout.dock.x}px`);
    toolbar.style.setProperty("--pve-dock-y", `${layout.dock.y}px`);
    toolbar.dataset.veDock = value.edge ?? "floating";
    toolbar.dataset.saveSide = layout.feedback;
    stack.style.setProperty("--pve-panel-x", `${layout.panel.x}px`);
    stack.style.setProperty("--pve-panel-y", `${layout.panel.y}px`);
    stack.style.setProperty("--pve-panel-max-width", `${layout.maxWidth}px`);
    stack.style.setProperty("--pve-panel-max-height", `${layout.maxHeight}px`);
    stack.dataset.vePanelSide = layout.side;
    stack.dataset.resizeX = layout.resizeX;
    stack.dataset.resizeY = layout.resizeY;
  }

  function commit(value: EditorPosition) {
    position.current = value;
    paint(value);
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* Storage is optional. */
    }
  }

  useLayoutEffect(() => {
    try {
      position.current = readEditorPosition(localStorage.getItem(storageKey));
    } catch {
      /* Use the default. */
    }
    const update = () => paint(drag.current?.pending ?? position.current);
    update();
    const observer = new ResizeObserver(update);
    if (dock.current) observer.observe(dock.current);
    if (panel.current) observer.observe(panel.current);
    const visual = window.visualViewport;
    window.addEventListener("resize", update);
    visual?.addEventListener("resize", update);
    visual?.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      visual?.removeEventListener("resize", update);
      visual?.removeEventListener("scroll", update);
    };
  }, []);

  function offset(
    current: NonNullable<typeof drag.current>,
    x: number,
    y: number,
  ) {
    return {
      x: current.origin.x + x - current.start.x,
      y: current.origin.y + y - current.start.y,
    };
  }

  function stop(event: PointerEvent<HTMLButtonElement>, cancel = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (current.pending) {
      if (cancel) paint(position.current);
      else
        commit(
          positionAt(
            offset(current, event.clientX, event.clientY),
            viewport(),
            dockSize(),
            { x: event.clientX, y: event.clientY },
          ),
        );
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return {
    dock,
    dockBounds,
    panel,
    place: (edge: EditorEdge) =>
      commit({ edge, x: edge === "left" ? 0 : 1, y: edge === "top" ? 0 : 1 }),
    handle: {
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (event.button !== 0 || !event.isPrimary) return;
        suppressClick.current = false;
        drag.current = {
          pointerId: event.pointerId,
          start: { x: event.clientX, y: event.clientY },
          origin: dockPoint(position.current, viewport(), dockSize()),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (
          !current.pending &&
          Math.hypot(
            event.clientX - current.start.x,
            event.clientY - current.start.y,
          ) < 5
        )
          return;
        suppressClick.current = true;
        current.pending = positionAt(
          offset(current, event.clientX, event.clientY),
          viewport(),
          dockSize(),
        );
        paint(current.pending);
        return true;
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => stop(event),
      onPointerCancel: (event: PointerEvent<HTMLButtonElement>) =>
        stop(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) =>
        stop(event, true),
      onClick(event: MouseEvent<HTMLButtonElement>) {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = true;
          const { pointerId } = drag.current;
          drag.current = null;
          paint(position.current);
          if (event.currentTarget.hasPointerCapture(pointerId))
            event.currentTarget.releasePointerCapture(pointerId);
          return;
        }
        if (["Enter", " ", "ArrowDown"].includes(event.key))
          suppressClick.current = false;
        if (!event.altKey) return;
        const direction = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }[event.key];
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        const view = viewport(),
          size = dockSize();
        const at = dockPoint(position.current, view, size);
        const step = event.shiftKey ? 48 : 16;
        commit(
          positionAt(
            { x: at.x + direction[0]! * step, y: at.y + direction[1]! * step },
            view,
            size,
          ),
        );
      },
    },
  };
}
