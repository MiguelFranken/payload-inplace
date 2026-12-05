"use client";

import { useId, useState } from "react";
import { Move } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@payload-inplace/ui/primitives/menu/menu";
import { useEditorMessages } from "@payload-inplace/ui/localization/EditorMessages";
import type { useEditorPosition } from "./controllers/use-editor-position";

/** A click offers docking controls. Only pointer motion past the drag threshold moves the editor. */
export function EditorPositionHandle({
  position,
}: {
  position: Pick<ReturnType<typeof useEditorPosition>, "handle" | "place">;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { t } = useEditorMessages();
  const choices = [
    ["top", "dockEditorTop"],
    ["right", "dockEditorRight"],
    ["bottom", "dockEditorBottom"],
    ["left", "dockEditorLeft"],
  ] as const;
  return (
    <DropdownMenu
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        if (next && details.event.type === "mousedown") details.cancel();
        else setOpen(next);
      }}
      triggerId={id}
    >
      <DropdownMenuTrigger
        {...position.handle}
        id={id}
        aria-label={t("moveEditor")}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
        className="pve:touch-none pve:cursor-grab pve:active:cursor-grabbing"
        onMouseDown={(event) => event.preventBaseUIHandler()}
        onPointerMove={(event) => {
          if (position.handle.onPointerMove(event) && open) setOpen(false);
        }}
        onClick={(event) => {
          event.preventBaseUIHandler();
          position.handle.onClick(event);
          if (!event.defaultPrevented) setOpen((current) => !current);
        }}
      >
        <Move size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {choices.map(([edge, label]) => (
          <DropdownMenuItem key={edge} onClick={() => position.place(edge)}>
            {t(label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
