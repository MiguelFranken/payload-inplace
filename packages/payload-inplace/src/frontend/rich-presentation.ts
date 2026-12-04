import {
  $getNearestNodeFromDOMNode,
  type LexicalEditor,
  type EditorThemeClasses,
} from "@payloadcms/richtext-lexical/lexical";
import type { RichNode } from "@payload-inplace/lexical/document";

/** Reuse the host's actual rendered block by persisted node ID; its clone has no editor targets. */
export function richNodeProjections(source: HTMLElement) {
  const nodes = new Map<string, HTMLElement | null>();
  for (const element of source.querySelectorAll<HTMLElement>(
    "[data-ve-rich-node]",
  )) {
    if (element.parentElement?.closest("[data-ve-rich-node]")) continue;
    const id = element.dataset.veRichNode!;
    nodes.set(id, nodes.has(id) ? null : element);
  }
  const render = (node: RichNode) => {
    const fields = node.fields as { id?: unknown } | undefined;
    const original =
      typeof fields?.id === "string" ? nodes.get(fields.id) : null;
    if (!original) return;
    const clone = original.cloneNode(true) as HTMLElement;
    for (const element of [clone, ...clone.querySelectorAll("*")]) {
      element.removeAttribute("id");
      for (const attribute of element.getAttributeNames()) {
        if (attribute.startsWith("data-ve-"))
          element.removeAttribute(attribute);
      }
    }
    return clone;
  };
  return {
    render,
    ids: new Set([...nodes].flatMap(([id, element]) => (element ? [id] : []))),
  };
}

/** Keep renderer-owned wrapper classes in normal flow. Mount Lexical at the
 * innermost single-child presentation wrapper instead of discarding typography,
 * spacing and descendant selectors between the binding and its rich nodes.
 * Semantic classes remain CSS driven, so responsive rules continue to apply.
 */
export function createRichSurface(original: HTMLElement): {
  surface: HTMLElement;
  editor: HTMLElement;
  theme: EditorThemeClasses;
  source: HTMLElement;
} {
  const surface = original.cloneNode(false) as HTMLElement;
  surface.removeAttribute("id");
  let source = original,
    editor = surface;
  while (
    source.childElementCount === 1 &&
    [...source.childNodes].every(
      (node) => node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim(),
    )
  ) {
    const child = source.firstElementChild;
    if (
      !(child instanceof HTMLElement) ||
      child.hasAttribute("data-ve-rich-node") ||
      !["DIV", "SECTION", "ARTICLE"].includes(child.tagName)
    )
      break;
    const clone = child.cloneNode(false) as HTMLElement;
    clone.removeAttribute("id");
    editor.append(clone);
    source = child;
    editor = clone;
  }
  const classes = (selector: string) => {
    const nodes = [...source.querySelectorAll<HTMLElement>(selector)];
    return nodes.length
      ? [...nodes[0].classList]
          .filter((name) =>
            nodes.every((node) => node.classList.contains(name)),
          )
          .join(" ")
      : "";
  };
  return {
    surface,
    editor,
    source,
    theme: {
      paragraph: classes("p"),
      heading: Object.fromEntries(
        ["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => [tag, classes(tag)]),
      ),
      quote: classes("blockquote"),
      link: classes("a"),
      list: { ul: classes("ul"), ol: classes("ol"), listitem: classes("li") },
      text: {
        bold: classes("strong,b"),
        italic: classes("em,i"),
        underline: classes("u"),
        code: classes("code"),
      },
    },
  };
}

/** Restore per-node renderer classes by Lexical identity, not a mutable paragraph
 * index. New nodes inherit only common semantic classes; changing a node's type
 * never carries paragraph-specific classes into a heading or list.
 */
export function preserveRichClasses(
  editor: LexicalEditor,
  source: HTMLElement,
): () => void {
  const root = editor.getRootElement();
  const classes = new Map<string, { tag: string; names: string[] }>();
  if (root)
    editor.read(() => {
      for (const tag of [
        "p",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "blockquote",
        "ul",
        "ol",
        "li",
        "a",
      ]) {
        const rendered = [...source.querySelectorAll<HTMLElement>(tag)];
        root.querySelectorAll<HTMLElement>(tag).forEach((element, index) => {
          const node = $getNearestNodeFromDOMNode(element);
          if (node && rendered[index])
            classes.set(node.getKey(), {
              tag: element.tagName,
              names: [...rendered[index].classList],
            });
        });
      }
    });
  const apply = () => {
    for (const [key, presentation] of classes) {
      const element = editor.getElementByKey(key);
      if (element?.tagName === presentation.tag && presentation.names.length)
        element.classList.add(...presentation.names);
    }
  };
  apply();
  return editor.registerUpdateListener(apply);
}
