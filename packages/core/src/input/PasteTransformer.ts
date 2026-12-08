import {
  DOMParser as PMDOMParser,
  Fragment,
  Slice,
} from "prosemirror-model";
import type { NodeType, Schema, Node } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { MarkdownParser } from "prosemirror-markdown";
import type MarkdownIt from "markdown-it";
import { createMarkdownIt } from "../model/parseMarkdown";
import type {
  MarkdownParserTokenSpec,
  PasteFileHandler,
  PasteFileSpec,
  PasteTransform,
  PasteHtmlTransform,
} from "../extensions/types";
import { insertText } from "../model/commands";
import { recloneDocumentIds } from "../model/assignBlockIds";
import { SLICE_DATA_ATTR } from "./ClipboardSerializer";
import { safeImageUrl } from "../model/safeUrl";
import { cssLengthToPx } from "../model/cssValues";
import { WORD_AUTOSPACING } from "../model/paragraphSpacing";

/** Markdown detection heuristic */
// Require intentional block-level structure — mid-sentence asterisks are NOT markdown.
const MARKDOWN_PATTERN = /^(#{1,6} |[*-] |\d+\. |`{3}|---)/m;

// A "two spaces, newline" break with no line break node declared reads as a space.
const IGNORE_TOKENS: Record<string, MarkdownParserTokenSpec> = {
  hardbreak: { ignore: true },
};

/**
 * Inline and block markdown-it rules, by the token they emit. A rule whose
 * token no extension declares is turned off, so its syntax pastes as the text
 * it was rather than failing the whole paste.
 */
const RULE_TOKENS: Record<string, string> = {
  blockquote: "blockquote",
  link: "link",
  autolink: "link",
  image: "image",
  backticks: "code_inline",
};

export interface PasteOptions {
  /** Paste the clipboard's text form only, discarding all formatting. */
  preferPlain?: boolean;
}

export interface PasteTransformerOptions {
  /**
   * Turn a pasted image file into the `src` the document will store. Defaults
   * to an inline `data:` URL, which needs no infrastructure but grows the
   * document by the size of the image; apps with somewhere to put bytes supply
   * an uploader that returns a URL instead.
   *
   * Returning null (or throwing) drops the image rather than inserting a broken
   * one. The result still passes the URL gate before it is stored.
   */
  uploadImage?: (file: File) => Promise<string | null>;

  /**
   * Extension-contributed rewrites, applied to every parsed slice before it is
   * inserted. Collected by `ExtensionManager.buildPasteTransforms()`.
   */
  pasteTransforms?: PasteTransform[];

  /**
   * Extension-contributed rewrites, applied to pasted markup before it is
   * parsed. Collected by `ExtensionManager.buildPasteHtmlTransforms()`.
   */
  pasteHtmlTransforms?: PasteHtmlTransform[];

  /**
   * The pasted files each node type takes, declared by the extension that
   * owns it (`addPasteFiles`). Collected by `ExtensionManager.buildPasteFiles()`.
   */
  pasteFiles?: readonly PasteFileHandler[];
}

/** A pasted file and the node type that takes it. */
interface TakenFile {
  file: File;
  type: NodeType;
  spec: PasteFileSpec;
}

/** A synchronous reservation followed by asynchronous image resolution. */
export interface PendingImagePaste {
  /** Inserts stable placeholders at the user's paste selection immediately. */
  insert: Transaction;
  /** Replaces those placeholders with uploaded images, or removes failed ones. */
  resolve: (getState: () => EditorState) => Promise<Transaction | null>;
  /** Removes unresolved placeholders and prevents a later resolution. */
  cancel: (state: EditorState) => Transaction | null;
}

/**
 * Widest a pasted image is allowed to start out. Roughly the content column of
 * an A4 page at 96dpi — a full-screen screenshot pasted at its natural 2560px
 * would otherwise land many times wider than the page it sits on.
 */
const MAX_PASTED_IMAGE_WIDTH = 600;

/** The `image` node's schema defaults, used when an image cannot be measured. */
const DEFAULT_IMAGE_BOX = { width: 200, height: 200 } as const;

/**
 * The box a pasted image is inserted at: its natural size, scaled down
 * proportionally when it is wider than the page can hold.
 */
export function fitPastedImage(
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { ...DEFAULT_IMAGE_BOX };
  }
  if (naturalWidth <= MAX_PASTED_IMAGE_WIDTH) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const scale = MAX_PASTED_IMAGE_WIDTH / naturalWidth;
  return {
    width: MAX_PASTED_IMAGE_WIDTH,
    height: Math.round(naturalHeight * scale),
  };
}

/**
 * PasteTransformer — converts clipboard content into a ProseMirror Transaction.
 *
 * Priority:
 *   1. text/html  → ProseMirror DOMParser (handles bold, headings, lists, etc.)
 *   2. text/plain → prosemirror-markdown MarkdownParser, over the tokens extensions declare
 *   3. text/plain → plain text insertion, when the markdown holds a token no extension declares
 */
export class PasteTransformer {
  private readonly md: InstanceType<typeof MarkdownIt>;

  constructor(
    private readonly schema: Schema,
    private readonly markdownParserTokens: Record<
      string,
      MarkdownParserTokenSpec
    > = {},
    private readonly options: PasteTransformerOptions = {},
  ) {
    this.md = createMarkdownIt();
    this.md.disable(
      Object.entries(RULE_TOKENS).flatMap(([rule, token]) => (token in markdownParserTokens ? [] : [rule])),
    );
  }

  transform(
    clipboardData: DataTransfer,
    state: EditorState,
    opts: PasteOptions = {},
  ): Transaction | null {
    const html = clipboardData.getData("text/html").trim();
    const plain = clipboardData.getData("text/plain");

    // "Paste without formatting" takes the text exactly as-is: no HTML, and no
    // markdown inference either, since that is formatting the user opted out of.
    if (opts.preferPlain) {
      return plain ? this.fromPlainText(state, plain) : null;
    }

    // An image copied from a file manager arrives as bytes plus a text/plain
    // file path. The bytes are the content the user meant; inserting the path
    // as well would paste the image twice, once as a URL string.
    if (!html && this.takenFiles(clipboardData).length > 0) return null;

    if (html) {
      try {
        return this.fromHtml(html, state);
      } catch {
        // Fall through to plain text on any parse failure
      }
    }

    if (plain) {
      if (this.looksLikeMarkdown(plain)) {
        try {
          return this.fromMarkdown(plain, state);
        } catch {
          // Fall through to plain text
        }
      }

      //User tansaction to allow undo/redo
      return this.fromPlainText(state, plain);
    }

    return null;
  }

  /** Image files */

  /**
   * Insert images the clipboard carries as raw bytes — a screenshot, or a file
   * dragged in from the desktop. Async because the bytes have to be read (or
   * uploaded) before a `src` exists, so the caller dispatches on resolve;
   * `getState` is read then, not now, so a state that moved on in the meantime
   * is still the one edited.
   *
   * Returns null when there is nothing to insert, including when the clipboard
   * also carries HTML: a web-page image copy puts both an `<img>` and its bytes
   * on the clipboard, and the markup is the better source — it keeps the
   * original URL instead of inlining a second copy of the image.
   */
  prepareImagePaste(
    clipboardData: DataTransfer,
    state: EditorState,
  ): PendingImagePaste | null {
    if (clipboardData.getData("text/html").trim()) return null;

    const taken = this.takenFiles(clipboardData);
    if (taken.length === 0) return null;

    const reservations = taken.map(({ type, spec }) => {
      const id = crypto.randomUUID();
      return { id, spec, node: type.create(spec.pending(id)) };
    });
    const insert = state.tr.replaceSelection(
      new Slice(Fragment.from(reservations.map(({ node }) => node)), 0, 0),
    );

    let cancelled = false;
    return {
      insert,
      resolve: async (getState) => {
        if (cancelled) return null;
        const resolved = await this.resolveImageFiles(taken.map(({ file }) => file));
        if (cancelled) return null;
        return resolveReservations(getState(), reservations.map((r, index) => ({ ...r, file: resolved[index] ?? null })));
      },
      cancel: (currentState) => {
        cancelled = true;
        return resolveReservations(currentState, reservations.map((r) => ({ ...r, file: null })));
      },
    };
  }

  /**
   * Resolve an image paste without placeholders. Kept as a low-level helper for
   * headless callers that can guarantee the supplied state has not moved.
   */
  async transformFiles(
    clipboardData: DataTransfer,
    getState: () => EditorState,
  ): Promise<Transaction | null> {
    if (clipboardData.getData("text/html").trim()) return null;
    const taken = this.takenFiles(clipboardData);
    if (taken.length === 0) return null;
    const resolved = await this.resolveImageFiles(taken.map(({ file }) => file));

    const nodes: Node[] = [];
    resolved.forEach((file, index) => {
      const owner = taken[index];
      if (file && owner) nodes.push(owner.type.create(owner.spec.resolved(file)));
    });
    if (nodes.length === 0) return null;

    return getState().tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0));
  }

  /** Each pasted file a node type takes, with that type; a file none takes is left out. */
  private takenFiles(clipboardData: DataTransfer): TakenFile[] {
    return clipboardFiles(clipboardData).flatMap((file) => {
      for (const { node, spec } of this.options.pasteFiles ?? []) {
        const type = this.schema.nodes[node];
        if (type && spec.accepts(file)) return [{ file, type, spec }];
      }
      return [];
    });
  }

  private async resolveImageFiles(
    files: readonly File[],
  ): Promise<Array<{ src: string; width: number; height: number } | null>> {
    const upload = this.options.uploadImage ?? readAsDataUrl;
    const sources = await Promise.all(
      files.map((file) =>
        Promise.resolve()
          .then(() => upload(file))
          .catch(() => null),
      ),
    );

    return Promise.all(
      sources.map(async (source) => {
        // App-supplied URLs cross the same ingestion gate as every other image.
        const src = safeImageUrl(source);
        return src === null ? null : { src, ...(await measureImage(src)) };
      }),
    );
  }

  /** Plain text */

  /**
   * Insert text verbatim. Line breaks become block breaks, matching
   * Word/Docs — a run of text pasted into a document is a run of the schema's
   * default blocks (paragraphs), not one holding newline characters the canvas
   * cannot render.
   * The slice stays open at both ends so the outer lines merge with the text
   * already around the cursor.
   */
  private fromPlainText(state: EditorState, text: string): Transaction | null {
    const block = defaultTextblock(this.schema);
    if (!block || !/\r?\n/.test(text)) return insertText(state, text);

    const blocks = text
      .split(/\r?\n/)
      .map((line) => block.create(null, line ? this.schema.text(line) : null));
    return state.tr.replaceSelection(
      this.applyPasteTransforms(new Slice(Fragment.from(blocks), 1, 1)),
    );
  }

  /** HTML */

  private fromHtml(html: string, state: EditorState): Transaction {
    const div = document.createElement("div");
    div.innerHTML = html;
    const recorded = readSliceData(div);
    cleanPastedHtml(div);
    for (const transform of this.options.pasteHtmlTransforms ?? []) transform(div);

    // Use parse() (not parseSlice) so we get a complete document; openness is
    // decided below. parseSlice guesses openStart:1 for all block-level content,
    // which merges the first block into the cursor paragraph and discards that
    // block's attrs (e.g. align:"center").
    // Whitespace in our own slice is document content — "big " copied with its
    // trailing space must paste back with it. Foreign HTML gets the usual
    // collapsing, where that space is only markup formatting.
    const parsed = PMDOMParser.fromSchema(this.schema).parse(div, {
      preserveWhitespace: recorded !== null,
    });
    // Clipboard paste is a clone boundary. Persistent structural IDs identify
    // the source nodes and must never be duplicated into the destination doc.
    const doc = recloneDocumentIds(parsed).doc;

    // Collect only block-level nodes. parse() may produce inline nodes (e.g.
    // hardBreak) at the document level from Google Docs' trailing <br> tags.
    const blockNodes: Node[] = [];
    doc.content.forEach((n) => {
      if (n.isBlock) blockNodes.push(n);
    });
    const fragment = Fragment.from(
      blockNodes.length ? blockNodes : doc.content,
    );

    const slice = this.applyPasteTransforms(buildSlice(fragment, recorded));

    // When pasting into an empty paragraph, replace the whole paragraph so we
    // don't leave a stray empty paragraph before the inserted blocks. Openness
    // is irrelevant here — there is no surrounding text to merge with.
    const { $from } = state.selection;
    if ($from.depth >= 1 && $from.parent.content.size === 0) {
      const blockFrom = $from.before($from.depth);
      const blockTo = $from.after($from.depth);
      return state.tr.replaceWith(blockFrom, blockTo, slice.content);
    }

    return state.tr.replaceSelection(slice);
  }

  /**
   * Run extension-contributed transforms over a parsed slice.
   *
   * Every clipboard flavour funnels through here, so a transform sees the
   * content once regardless of whether it arrived as HTML, markdown or plain
   * text. This is the seam that ProseMirror's `transformPasted` view prop would
   * occupy in a DOM editor — Scrivr has no `EditorView`, so plugin props never
   * run.
   *
   * Pasted image files do not pass through here: they arrive as bytes and
   * become new nodes, not as document content carried over from somewhere else.
   */
  private applyPasteTransforms(slice: Slice): Slice {
    let out = slice;
    for (const transform of this.options.pasteTransforms ?? []) out = transform(out);
    return out;
  }

  /** Markdown */

  private looksLikeMarkdown(text: string): boolean {
    return MARKDOWN_PATTERN.test(text);
  }

  /** Throws on a token no extension declares; the caller pastes plain text instead. */
  private fromMarkdown(text: string, state: EditorState): Transaction {
    const tokens = { ...IGNORE_TOKENS, ...this.markdownParserTokens };
    const doc = new MarkdownParser(this.schema, this.md, tokens).parse(text);
    return state.tr.replaceSelection(
      this.applyPasteTransforms(new Slice(doc.content, 0, 0)),
    );
  }
}

/** Image files */

/**
 * Swap each placeholder for the node its file resolved to, through the spec
 * that made it, or remove it when the file did not resolve.
 */
function resolveReservations(
  state: EditorState,
  reservations: readonly { id: string; spec: PasteFileSpec; file: { src: string; width: number; height: number } | null }[],
): Transaction | null {
  const byId = new Map(reservations.map((reservation) => [reservation.id, reservation]));
  const matches: Array<{ pos: number; node: Node; spec: PasteFileSpec; file: { src: string; width: number; height: number } | null }> = [];
  state.doc.descendants((node, pos) => {
    for (const { spec } of reservations) {
      const id = spec.pendingIdOf(node);
      const reservation = id === null ? undefined : byId.get(id);
      if (reservation) {
        matches.push({ pos, node, spec: reservation.spec, file: reservation.file });
        return;
      }
    }
  });
  if (matches.length === 0) return null;

  const tr = state.tr;
  for (const { pos, node, spec, file } of matches.sort((a, b) => b.pos - a.pos)) {
    if (file) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...spec.resolved(file) });
    else tr.delete(pos, pos + node.nodeSize);
  }
  tr.setMeta("addToHistory", false);
  return tr;
}

/** Files on the clipboard, in order. Reading `files` can throw once the event's DataTransfer is detached. */
function clipboardFiles(clipboardData: DataTransfer): File[] {
  try {
    return Array.from(clipboardData.files ?? []);
  } catch {
    return [];
  }
}

/** Default `uploadImage` — embed the bytes in the document as a data URL. */
function readAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * How long to wait for a pasted image to decode before inserting it unmeasured.
 * Generous for the case that actually occurs here — an inline `data:` URL, or a
 * URL the app's uploader just wrote — both of which decode near-instantly.
 */
const MEASURE_TIMEOUT_MS = 500;

/**
 * Natural dimensions of an image, scaled to fit the page. Best-effort: when the
 * image can't be decoded — no `Image` constructor, a load error, or a decode
 * that never settles — the schema's default box is used and the user resizes by
 * hand. Measuring must never be what stops the paste from landing.
 */
function measureImage(src: string): Promise<{ width: number; height: number }> {
  const ImageCtor = globalThis.Image;
  if (typeof ImageCtor !== "function") {
    return Promise.resolve({ ...DEFAULT_IMAGE_BOX });
  }
  return new Promise((resolve) => {
    let settled = false;
    const settle = (box: { width: number; height: number }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(box);
    };
    const timer = setTimeout(
      () => settle({ ...DEFAULT_IMAGE_BOX }),
      MEASURE_TIMEOUT_MS,
    );

    const img = new ImageCtor();
    img.onload = () => settle(fitPastedImage(img.naturalWidth, img.naturalHeight));
    img.onerror = () => settle({ ...DEFAULT_IMAGE_BOX });
    img.src = src;
  });
}

/** Slice openness */

/** Open depths recorded by our own serializer on the copied HTML. */
interface RecordedOpenness {
  openStart: number;
  openEnd: number;
}

function readSliceData(root: HTMLElement): RecordedOpenness | null {
  const el = root.querySelector(`[${SLICE_DATA_ATTR}]`);
  const raw = el?.getAttribute(SLICE_DATA_ATTR);
  if (!raw) return null;
  const [start, end] = raw.split(" ");
  const openStart = Number(start);
  const openEnd = Number(end);
  if (!Number.isInteger(openStart) || !Number.isInteger(openEnd)) return null;
  return { openStart, openEnd };
}

/**
 * Decide how open the pasted slice is at each end — i.e. whether its outer
 * blocks merge into the block under the cursor or stand as blocks of their own.
 *
 * A slice copied out of an editor carries its real open depths, so it round-trips
 * exactly. Foreign HTML carries no such record, and the markup alone is ambiguous:
 * `<p>text</p>` is what both a whole paragraph and a fragment of one look like.
 * There, a block merges only when it is a plain paragraph with default attrs —
 * nothing is lost by folding it into the cursor's block, and Word/Docs likewise
 * paste such text inline. Anything with its own identity (a heading, a list, an
 * aligned paragraph) stays a separate block so its attrs survive.
 */
function buildSlice(
  fragment: Fragment,
  recorded: RecordedOpenness | null,
): Slice {
  if (fragment.childCount === 0) return Slice.empty;

  const openStart = recorded
    ? recorded.openStart
    : mergesIntoNeighbour(fragment.firstChild)
      ? 1
      : 0;
  const openEnd = recorded
    ? recorded.openEnd
    : mergesIntoNeighbour(fragment.lastChild)
      ? 1
      : 0;

  // Clamped at both ends: the recorded depths come off the clipboard, so a
  // hostile page can serve any number. Too deep would exceed the fragment;
  // negative is not a slice at all.
  return new Slice(
    fragment,
    clampOpen(openStart, openDepth(fragment, "start")),
    clampOpen(openEnd, openDepth(fragment, "end")),
  );
}

/** The block a document holds by default, when it holds text: a paragraph, in every built-in schema. */
function defaultTextblock(schema: Schema): NodeType | null {
  const type = schema.topNodeType.contentMatch.defaultType;
  return type?.isTextblock ? type : null;
}

/**
 * A default-attr default block has no identity of its own to preserve.
 * Compared against a freshly-created one: `sameMarkup` ignores content and,
 * given the same marks, reduces to "are all attrs still their defaults?".
 */
function mergesIntoNeighbour(node: Node | null | undefined): boolean {
  if (!node || node.type !== defaultTextblock(node.type.schema)) return false;
  return node.sameMarkup(node.type.create(null, null, node.marks));
}

function clampOpen(depth: number, max: number): number {
  return Math.max(0, Math.min(depth, max));
}

/** How deep the first/last child chain goes — the ceiling on a valid open depth. */
function openDepth(fragment: Fragment, end: "start" | "end"): number {
  let depth = 0;
  let node = end === "start" ? fragment.firstChild : fragment.lastChild;
  while (node && !node.isText && !node.isLeaf) {
    depth++;
    node = end === "start" ? node.firstChild : node.lastChild;
  }
  return depth;
}

/** Word lists */

/**
 * Word and Outlook emit no `<ul>`/`<ol>`. A list is a run of sibling `<p>`s,
 * each tagged `mso-list:lN levelM lfoK`, whose bullet or number is literal text
 * inside a span Word marks `mso-list:Ignore` — its own signal that consumers
 * should drop the glyph and infer real list structure. Pasted untranslated,
 * a Word list becomes a stack of paragraphs each starting with a stray "·".
 */
const WORD_LIST_STYLE = /mso-list:\s*(l\d+)\s+level(\d+)\s+(lfo\d+)/i;
const WORD_LIST_MARKER = /mso-list:\s*ignore/i;
/** A marker is a number or letter followed by a separator: "1.", "a)", "iv.". Bare "·" or "o" is a bullet. */
const ORDERED_MARKER = /^\s*[0-9a-z]+[.)]/i;

interface WordListItem {
  element: HTMLElement;
  listId: string;
  level: number;
  overrideId: string;
  ordered: boolean;
}

/**
 * Word's spacing, measured from the HTML Word writes: a percentage
 * line-height is its multiple of a single line, a bare length is "at least",
 * `mso-line-height-rule:exactly` makes it exact, and `mso-margin-*-alt:auto`
 * is its HTML autospacing. Spelled as Scrivr's `data-line-spacing` and plain
 * margins, so the paragraph reads them as Word meant them.
 */
function convertWordSpacing(root: HTMLElement): void {
  if (!root.querySelector('[class^="Mso"], [style*="mso-"]')) return;
  root.querySelectorAll("p, h1, h2, h3, h4, h5, h6").forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    const declared = el.getAttribute("style") ?? "";
    const percent = /^\s*(\d*\.?\d+)%\s*$/.exec(el.style.lineHeight);
    const length = cssLengthToPx(el.style.lineHeight);
    const rule = /mso-line-height-rule:\s*exactly/i.test(declared) ? "exact" : "atLeast";
    if (percent) el.setAttribute("data-line-spacing", `auto ${Number(percent[1]) / 100}`);
    else if (length !== null) el.setAttribute("data-line-spacing", `${rule} ${length}`);
    // In points, which CSS keeps exactly where 18.67px would be rounded.
    if (/mso-margin-top-alt:\s*auto/i.test(declared)) el.style.marginTop = `${WORD_AUTOSPACING * 0.75}pt`;
    if (/mso-margin-bottom-alt:\s*auto/i.test(declared)) el.style.marginBottom = `${WORD_AUTOSPACING * 0.75}pt`;
  });
}

function convertWordLists(root: HTMLElement): void {
  const doc = root.ownerDocument;
  if (!doc) return;

  // Each run starts at a list paragraph whose previous sibling is not one.
  const starts = Array.from(root.querySelectorAll("p")).filter(
    (p) => isWordListItem(p) && !isWordListItem(p.previousElementSibling),
  );

  for (const start of starts) {
    const items: WordListItem[] = [];
    let element: Element | null = start;
    while (isWordListItem(element)) {
      items.push(readWordListItem(element));
      element = element.nextElementSibling;
    }
    for (const run of splitWordListRuns(items)) {
      start.parentNode?.insertBefore(buildWordList(run, doc), start);
    }
    for (const item of items) item.element.remove();
  }
}

function isWordListItem(el: Element | null): el is HTMLElement {
  return (
    el !== null &&
    el.tagName === "P" &&
    WORD_LIST_STYLE.test(el.getAttribute("style") ?? "")
  );
}

/** Read an item's depth and kind, and strip the literal marker glyph from its content. */
function readWordListItem(element: HTMLElement): WordListItem {
  const match = WORD_LIST_STYLE.exec(element.getAttribute("style") ?? "");
  const listId = match?.[1]?.toLowerCase() ?? "l0";
  const level = Number(match?.[2] ?? 1);
  const overrideId = match?.[3]?.toLowerCase() ?? "lfo0";

  let ordered = false;
  for (const span of Array.from(element.querySelectorAll("span"))) {
    if (!WORD_LIST_MARKER.test(span.getAttribute("style") ?? "")) continue;
    ordered = ORDERED_MARKER.test(span.textContent ?? "");
    span.remove();
  }

  return { element, listId, level, overrideId, ordered };
}

/**
 * Consecutive Word paragraphs are not necessarily one list. Word identifies a
 * logical list with both its abstract-list and override ids; a same-level
 * marker-kind change is also a new sibling list, not a continuation whose
 * first marker gets to decide the type for every following item.
 */
function splitWordListRuns(items: readonly WordListItem[]): WordListItem[][] {
  const runs: WordListItem[][] = [];
  for (const item of items) {
    const run = runs[runs.length - 1];
    const previous = run?.[run.length - 1];
    const continues =
      previous !== undefined &&
      previous.listId === item.listId &&
      previous.overrideId === item.overrideId &&
      !(previous.level === item.level && previous.ordered !== item.ordered);
    if (continues) run!.push(item);
    else runs.push([item]);
  }
  return runs;
}

/** Build nested `<ul>`/`<ol>` from a flat run of levelled items. */
function buildWordList(items: WordListItem[], doc: Document): HTMLElement {
  const first = items[0]!;
  const outer = doc.createElement(first.ordered ? "ol" : "ul");
  const stack: Array<{ level: number; list: HTMLElement }> = [
    { level: first.level, list: outer },
  ];

  for (const item of items) {
    while (stack.length > 1 && item.level < stack[stack.length - 1]!.level) {
      stack.pop();
    }
    let top = stack[stack.length - 1]!;

    if (item.level > top.level) {
      // A deeper item belongs inside the item above it, which is where HTML
      // (and our listItem's leading block, then any blocks) puts a sublist.
      const nested = doc.createElement(item.ordered ? "ol" : "ul");
      (top.list.lastElementChild ?? top.list).appendChild(nested);
      top = { level: item.level, list: nested };
      stack.push(top);
    }

    const li = doc.createElement("li");
    while (item.element.firstChild) li.appendChild(item.element.firstChild);
    top.list.appendChild(li);
  }

  return outer;
}

/** HTML cleanup */

/** Elements that carry text rather than structure — see the strip rule below. */
const INLINE_TAGS = new Set([
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "strike",
  "font",
  "a",
  "small",
  "big",
  "sub",
  "sup",
  "code",
  "mark",
]);

/**
 * Normalise pasted HTML before handing it to the ProseMirror DOMParser.
 *
 * Each step below says what it is undoing and which source emits it; the list
 * is not repeated here, because a partial enumeration ages into a false one.
 */
export function cleanPastedHtml(root: HTMLElement): void {
  // Strip non-content elements — Google Docs includes a <style> block with
  // generated CSS classes (.c0 { font-size:11pt; … }) that don't map to our schema.
  root.querySelectorAll("style, meta, link").forEach((el) => el.remove());

  // Word's spacing is in Word's own sense of CSS; spelled as Scrivr's before
  // anything reads it as CSS, and before the lists below rebuild its paragraphs.
  convertWordSpacing(root);

  // Word's lists are paragraphs pretending to be list items — rebuild them as
  // real <ul>/<ol>. Before the CSS stripping below, which would discard the
  // `mso-list` styles they are read from.
  convertWordLists(root);

  // Unwrap Google Docs' outer bold wrapper — <b id="docs-internal-guid-…"
  // style="font-weight:normal"> has no semantic meaning; it's just a container.
  root.querySelectorAll('b[id^="docs-internal-guid"]').forEach((el) => {
    el.replaceWith(...Array.from(el.childNodes));
  });

  // Strip empty paragraphs immediately adjacent to <hr> elements.
  // Google Docs wraps every <hr> with <p><span></span></p> spacers — after
  // pasting these become editable empty paragraphs cluttering the document.
  root.querySelectorAll("hr").forEach((hr) => {
    const prev = hr.previousElementSibling;
    const next = hr.nextElementSibling;
    if (prev?.tagName === "P" && (prev.textContent ?? "").trim() === "")
      prev.remove();
    if (next?.tagName === "P" && (next.textContent ?? "").trim() === "")
      next.remove();
  });

  // Strip CSS properties that are always default/noise — they create spurious
  // marks (color, fontSize, etc.) that pollute the parsed document.
  root.querySelectorAll("[style]").forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    const s = el.style;
    // Only on the text-carrying elements this rule was written for. A block's
    // background is its own — a table cell's fill is document content — while
    // the one a pasted `<span>` drags along is an artefact of its old page.
    if (INLINE_TAGS.has(el.tagName.toLowerCase())) s.removeProperty("background-color");
    s.removeProperty("font-variant");
    s.removeProperty("white-space"); // pre/pre-wrap from Google Docs
    if (s.textDecoration === "none") s.removeProperty("text-decoration");
    if (s.verticalAlign === "baseline") s.removeProperty("vertical-align");
    if (s.color === "rgb(0, 0, 0)" || s.color === "#000000")
      s.removeProperty("color");
  });

  // Replace non-breaking spaces with regular spaces in all text nodes.
  // Google Docs uses \u00A0 between words which causes word-joining to break.
  const walkTextNodes = (node: ChildNode): void => {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      node.textContent = (node.textContent ?? "").replace(/\u00a0/g, " ");
    } else {
      node.childNodes.forEach(walkTextNodes);
    }
  };
  walkTextNodes(root);
}
