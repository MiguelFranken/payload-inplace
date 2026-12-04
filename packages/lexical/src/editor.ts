import {
  createEditor,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $createParagraphNode,
  $createRangeSelectionFromDom,
  $setSelection,
  BEFORE_INPUT_COMMAND,
  FORMAT_TEXT_COMMAND,
  COMMAND_PRIORITY_HIGH,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type TextFormatType,
  type LexicalEditor,
  type EditorThemeClasses,
} from "@payloadcms/richtext-lexical/lexical";
import {
  registerRichText,
  HeadingNode,
  QuoteNode,
  $createHeadingNode,
  $createQuoteNode,
} from "@payloadcms/richtext-lexical/lexical/rich-text";
import {
  ListNode,
  ListItemNode,
  registerList,
  INSERT_UNORDERED_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  REMOVE_LIST_COMMAND,
} from "@payloadcms/richtext-lexical/lexical/list";
import { registerHistory, createEmptyHistoryState } from "@lexical/history";
import { mergeRegister } from "@payloadcms/richtext-lexical/lexical/utils";
import { $setBlocksType } from "@payloadcms/richtext-lexical/lexical/selection";
import {
  safeLink,
  isRichDocument,
  unknownNodeTypes,
  opaqueNode,
  PayloadLinkNode,
  rememberMetadata,
  serializeLosslessly,
  type RichNode,
  type RichDocument,
} from "./document";

export type RichFormat =
  | TextFormatType
  | "paragraph"
  | "h2"
  | "h3"
  | "quote"
  | "bullet"
  | "number"
  | "unlink";

/** Adopt the clicked caret without scrolling either the page or a host scroll container. */
export function focusRichEditor(
  editor: LexicalEditor,
  point?: { x: number; y: number },
): void {
  const root = editor.getRootElement();
  if (!root || !editor.isEditable()) return;
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  root.focus({ preventScroll: true });
  let placed = false;
  if (point && selection) {
    const caret = doc.caretPositionFromPoint?.(point.x, point.y);
    const range = caret ? null : doc.caretRangeFromPoint?.(point.x, point.y);
    const node = caret?.offsetNode ?? range?.startContainer;
    if (node && root.contains(node)) {
      selection.collapse(node, caret?.offset ?? range?.startOffset ?? 0);
      placed = true;
    }
  }
  editor.update(
    () => {
      const caret = placed
        ? $createRangeSelectionFromDom(selection, editor)
        : null;
      if (caret) $setSelection(caret);
      else if (point) $getRoot().selectStart();
      else $getRoot().selectEnd();
    },
    { discrete: true, tag: ["initialize", SKIP_SCROLL_INTO_VIEW_TAG] },
  );
}

function attachRichRoot(
  editor: LexicalEditor,
  element: HTMLElement,
  editable: boolean,
): void {
  const style = element.style;
  const view = element.ownerDocument.defaultView;
  const authored = ["white-space", "word-break"].map((name) => ({
    name,
    value: style.getPropertyValue(name),
    priority: style.getPropertyPriority(name),
  }));
  const wrapping = ["line-break", "overflow-wrap"].map((name) => ({
    name,
    value: view?.getComputedStyle(element).getPropertyValue(name),
  }));

  element.contentEditable = String(editable);
  editor.setRootElement(element);
  // Lexical sets inline wrapping defaults. Restore the host's CSS cascade.
  for (const { name, value, priority } of authored)
    style.setProperty(name, value, priority);

  // WebKit also applies wrapping defaults to editable elements. Keep inherited
  // rules responsive by inheriting them again when that matches the source.
  const computed = view?.getComputedStyle(element);
  const parent = element.parentElement;
  for (const { name, value } of wrapping) {
    if (!value || value === computed?.getPropertyValue(name)) continue;
    const inherited =
      parent && view?.getComputedStyle(parent).getPropertyValue(name);
    style.setProperty(name, value === inherited ? "inherit" : value);
  }
}

/** Mount a lazily loaded, non-React Lexical surface. Native Form owns the value and persistence.
 * No server acknowledgement is applied to a focused editor; dispose before changing field ownership.
 */
export function mountRichEditor({
  element,
  value,
  onChange,
  onError,
  onSelectionChange,
  features,
  theme,
  unsupportedNodeLabel,
  renderOpaque,
  preserveOpaque,
  autofocus = true,
  disabled = false,
}: {
  /** Omit for deterministic headless serialization/command tests. */
  element?: HTMLElement;
  value: unknown;
  onChange: (value: RichDocument) => void;
  onError: (error: Error) => void;
  /** Selection-only notifications drive toolbar marks without emitting a native Form write. */
  onSelectionChange?: (formats: readonly RichFormat[]) => void;
  disabled?: boolean;
  features?: readonly string[];
  /** Renderer presentation classes; no computed font sizes are frozen into editor state. */
  theme?: EditorThemeClasses;
  /** Presentation-only label for immutable custom/upload islands; never serialized. */
  unsupportedNodeLabel?: (type: string) => string;
  /** An optional read-only copy of an already-rendered, host-owned node. */
  renderOpaque?: (node: RichNode) => HTMLElement | undefined;
  /** IDs of rendered islands that must survive a text-only edit. */
  preserveOpaque?: ReadonlySet<string>;
  /** Hosts may defer focus to their own click/caret placement; headless state tests disable DOM focus. */
  autofocus?: boolean;
}) {
  const document: RichDocument = isRichDocument(value)
    ? value
    : {
        root: {
          type: "root",
          version: 1,
          children: [
            {
              type: "paragraph",
              version: 1,
              children: [],
              direction: null,
              format: "",
              indent: 0,
            },
          ],
          direction: null,
          format: "",
          indent: 0,
        },
      };
  const editor = createEditor({
    namespace: "payload-inplace-inline",
    editable: !disabled,
    nodes: [
      HeadingNode,
      QuoteNode,
      ListNode,
      ListItemNode,
      PayloadLinkNode,
      ...unknownNodeTypes(document).map((type) =>
        opaqueNode(
          type,
          unsupportedNodeLabel ? () => unsupportedNodeLabel(type) : undefined,
          renderOpaque,
        ),
      ),
    ],
    theme: {
      ...theme,
      text: {
        bold: theme?.text?.bold ?? "pvi:font-bold",
        italic: theme?.text?.italic ?? "pvi:italic",
        underline: theme?.text?.underline || "pvi:underline",
        strikethrough: "pvi:line-through",
        code: theme?.text?.code ?? "pvi:font-mono",
      },
      link: theme?.link || "pvi:underline",
      list: { ul: "pvi:list-disc", ol: "pvi:list-decimal", ...theme?.list },
    },
    onError,
  });
  const metadata = new Map<string, RichNode>();
  const state = editor.parseEditorState(JSON.stringify(document));
  state.read(() => rememberMetadata($getRoot(), document.root, metadata));
  editor.setEditorState(state);
  if (element) attachRichRoot(editor, element, !disabled);
  const disposePlugins = mergeRegister(
    editor.registerCommand(
      BEFORE_INPUT_COMMAND,
      (event) => {
        // With collapsing storefront CSS, Chromium places the caret before a newly
        // typed trailing space. Preserve it in the edited paragraph before input.
        if (
          event.inputType === "insertText" &&
          event.data === " " &&
          editor.isEditable()
        ) {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            const node = editor.getElementByKey(selection.anchor.key);
            const block = node?.closest<HTMLElement>(
              "p,li,h1,h2,h3,h4,h5,h6,blockquote",
            );
            if (block && element?.contains(block))
              block.style.setProperty("white-space-collapse", "preserve");
          }
        }
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      FORMAT_TEXT_COMMAND,
      (format) => features !== undefined && !features.includes(format),
      COMMAND_PRIORITY_HIGH,
    ),
    registerRichText(editor),
    registerList(editor),
    registerHistory(editor, createEmptyHistoryState(), 300),
  );
  if (autofocus) focusRichEditor(editor);
  editor.update(() => {}, { discrete: true, tag: "initialize" });
  let previous = editor
    .getEditorState()
    .read(() => JSON.stringify(serializeLosslessly($getRoot(), metadata)));
  let accepted = editor.getEditorState();
  const dispose = mergeRegister(
    disposePlugins,
    editor.registerUpdateListener(
      ({ editorState, dirtyElements, dirtyLeaves, tags }) => {
        const formats = editorState.read(() => {
          const selection = $getSelection();
          return $isRangeSelection(selection)
            ? (["bold", "italic", "underline"] as const).filter((format) =>
                selection.hasFormat(format),
              )
            : null;
        });
        if (formats) onSelectionChange?.(formats);
        if (
          (!dirtyElements.size && !dirtyLeaves.size) ||
          editor.isComposing() ||
          tags.has("initialize")
        )
          return;
        const root = editorState.read(
          () =>
            serializeLosslessly($getRoot(), metadata) as RichDocument["root"],
        );
        if (preserveOpaque?.size) {
          const ids = new Set<string>();
          const collect = (node: RichNode) => {
            const fields = node.fields as { id?: unknown } | undefined;
            if (node.type === "block" && typeof fields?.id === "string")
              ids.add(fields.id);
            node.children?.forEach(collect);
          };
          collect(root);
          if ([...preserveOpaque].some((id) => !ids.has(id))) {
            editor.setEditorState(accepted, { tag: "initialize" });
            return;
          }
        }
        const serialized = JSON.stringify(root);
        if (serialized === previous) return;
        accepted = editorState;
        previous = serialized;
        onChange({ root });
      },
    ),
  );
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    if ($isRangeSelection(selection))
      onSelectionChange?.(
        (["bold", "italic", "underline"] as const).filter((format) =>
          selection.hasFormat(format),
        ),
      );
  });
  return {
    editor,
    format: (format: RichFormat) => formatRichText(editor, format),
    link: (url: string) => {
      const safe = safeLink(url);
      if (
        !editor.isEditable() ||
        !safe ||
        (features && !features.includes("link"))
      )
        return false;
      let applied = false;
      editor.update(
        () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection) || selection.isCollapsed()) return;
          const nodes = selection.extract();
          if (!nodes.length) return;
          const existing = nodes[0].getParent();
          if (existing instanceof PayloadLinkNode) {
            const writable = existing.getWritable();
            applied = true;
            writable.__raw = {
              ...writable.__raw,
              fields: {
                ...(writable.__raw.fields as Record<string, unknown>),
                linkType: "custom",
                url: safe,
              },
            };
            return;
          }
          // Only contiguous inline siblings can be wrapped; multi-block links remain native settings.
          if (
            !nodes.every(
              (node) =>
                node.getParent() === existing &&
                (node.isInline() || node.getType() === "text"),
            )
          )
            return;
          const link = new PayloadLinkNode({
            type: "link",
            version: 3,
            id: crypto.randomUUID(),
            fields: { linkType: "custom", url: safe, newTab: false },
          });
          nodes[0].insertBefore(link);
          link.append(...nodes);
          link.selectEnd();
          applied = true;
        },
        { discrete: true },
      );
      return applied;
    },
    dispose: () => {
      dispose();
      editor.setRootElement(null);
    },
  };
}

/** Formatting updates the existing Lexical transaction and its local text history. */
export function formatRichText(editor: LexicalEditor, format: RichFormat) {
  if (!editor.isEditable()) return;
  if (format === "bullet" || format === "number") {
    editor.dispatchCommand(
      format === "bullet"
        ? INSERT_UNORDERED_LIST_COMMAND
        : INSERT_ORDERED_LIST_COMMAND,
      undefined,
    );
    return;
  }
  if (["paragraph", "h2", "h3", "quote"].includes(format)) {
    editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
    editor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection))
        $setBlocksType(selection, () =>
          format === "quote"
            ? $createQuoteNode()
            : format === "paragraph"
              ? $createParagraphNode()
              : $createHeadingNode(format as "h2" | "h3"),
        );
    });
    return;
  }
  if (format === "unlink") {
    editor.update(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection))
        for (const node of selection.getNodes()) {
          const parent = node.getParent();
          if (parent instanceof PayloadLinkNode) {
            parent.getChildren().forEach((child) => parent.insertBefore(child));
            parent.remove();
          }
        }
    });
    return;
  }
  editor.dispatchCommand(FORMAT_TEXT_COMMAND, format as TextFormatType);
}
