import type { ToolbarItemSpec, ToolbarState } from "@scrivr/core";

/** The command half of a spec — the only names a toolbar button can dispatch. */
type ToolbarCommand = ToolbarItemSpec["command"];
import type { Editor, FontFamilyOption } from "@scrivr/react";
import { DEFAULT_FONT_FAMILY } from "@scrivr/react";
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Heading1,
  Heading2,
  Heading3,
  Pilcrow,
  List,
  ListOrdered,
  Code,
  Minus,
  Image as ImageIcon,
  Link as LinkIcon,
  Link2Off,
  RemoveFormatting,
  FileUp,
  FileCode,
  type LucideIcon,
} from "lucide-react";

interface ToolbarProps {
  editor: Editor | null;
  items: ToolbarItemSpec[];
  /** The marks and block at the caret, as each item's `isActive` reads them. */
  state: ToolbarState;
  /** Document-level default font family — shown when no explicit family is set on the selection. */
  defaultFontFamily?: string;
  /** Document-level default font size in px — shown when no fontSize mark is active. */
  defaultFontSize?: number;
}

// Map from command name → Lucide icon
const ICON_MAP: Record<string, LucideIcon> = {
  toggleBold: Bold,
  toggleItalic: Italic,
  toggleUnderline: Underline,
  toggleStrikethrough: Strikethrough,
  setAlignLeft: AlignLeft,
  setAlignCenter: AlignCenter,
  setAlignRight: AlignRight,
  setAlignJustify: AlignJustify,
  setParagraph: Pilcrow,
  toggleBulletList: List,
  toggleOrderedList: ListOrdered,
  toggleCodeBlock: Code,
  insertHorizontalRule: Minus,
  insertImage: ImageIcon,
  setLink: LinkIcon,
  unsetLink: Link2Off,
  clearFormatting: RemoveFormatting,
  importDocxFromFile: FileUp,
  importHtmlFromFile: FileCode,
};

/** Every heading level runs `setHeading`, so its icon is chosen by the item's label. */
const HEADING_ICONS: Record<string, LucideIcon> = { H1: Heading1, H2: Heading2, H3: Heading3 };

/**
 * The line spacing presets as one dropdown, as Word and Google Docs show
 * them. A paragraph set to none of them shows a blank box.
 */
function LineSpacingSelect({
  items,
  state,
  onCommand,
}: {
  items: ToolbarItemSpec[];
  state: ToolbarProps["state"];
  onCommand: (cmd: ToolbarCommand, args?: unknown[]) => void;
}) {
  const value = items.find((item) => item.isActive(state))?.label ?? "";
  return (
    <select
      className="h-[28px] w-[56px] px-1.5 border rounded-md text-xs cursor-pointer outline-none appearance-none"
      style={{
        background: "var(--app-surface)",
        borderColor: "var(--app-border)",
        color: "var(--app-text)",
      }}
      value={value}
      onChange={(e) => {
        const item = items.find((i) => i.label === e.target.value);
        if (item) onCommand(item.command, item.args);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      title="Line spacing"
    >
      {value === "" && <option value="" />}
      {items.map((item) => (
        <option key={item.label} value={item.label}>
          {item.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Toolbar — data-driven from extension ToolbarItemSpecs.
 *
 * Three special groups render as <select> dropdowns:
 *   "size"        — font size picker
 *   "family"      — font family picker
 *   "lineSpacing" — line spacing presets
 *
 * The "color" group renders colored circle swatches.
 * All other items render their Lucide icon (or text label as fallback).
 */
export function Toolbar({
  editor,
  items,
  state,
  defaultFontFamily = DEFAULT_FONT_FAMILY,
  defaultFontSize = 14,
}: ToolbarProps) {
  const onCommand = (cmd: ToolbarCommand, args?: unknown[]) => {
    editor?.runCommand(cmd, args);
  };
  const groupOrder: string[] = [];
  const groupMap = new Map<string, ToolbarItemSpec[]>();
  for (const item of items) {
    const g = item.group ?? "misc";
    if (!groupMap.has(g)) {
      groupMap.set(g, []);
      groupOrder.push(g);
    }
    groupMap.get(g)!.push(item);
  }

  return (
    <div
      className="flex items-center flex-nowrap md:flex-wrap gap-0.5 px-2.5 py-1 min-h-[40px] flex-1"
      style={{ background: "var(--app-surface)" }}
    >
      {groupOrder.map((group, gi) => (
        <div key={group} className="flex items-center gap-0.5">
          {gi > 0 && (
            <div className="w-px h-[18px] mx-1.5 shrink-0" style={{ background: "var(--app-border)" }} />
          )}

          {group === "size" ? (
            <SizeSelect
              items={groupMap.get(group)!}
              editor={editor}
              defaultFontSize={defaultFontSize}
              onCommand={onCommand}
            />
          ) : group === "lineSpacing" ? (
            <LineSpacingSelect items={groupMap.get(group)!} state={state} onCommand={onCommand} />
          ) : group === "family" ? (
            <FamilySelect
              editor={editor}
              items={groupMap.get(group)!}
              defaultFontFamily={defaultFontFamily}
              onCommand={onCommand}
            />
          ) : (
            groupMap.get(group)!.map((item) => {
              const active = item.isActive(state);
              return (
                <ToolbarButton
                  key={`${item.command}:${JSON.stringify(item.args)}`}
                  item={item}
                  active={active}
                  onCommand={onCommand}
                />
              );
            })
          )}
        </div>
      ))}
    </div>
  );
}

// ── Toolbar button ─────────────────────────────────────────────────────────────

function ToolbarButton({
  item,
  active,
  onCommand,
}: {
  item: ToolbarItemSpec;
  active: boolean;
  onCommand: (cmd: ToolbarCommand, args?: unknown[]) => void;
}) {
  return (
    <button
      className="inline-flex items-center justify-center min-w-[28px] h-[28px] px-1.5 rounded-md border text-sm cursor-pointer select-none transition-colors duration-100"
      style={
        active
          ? {
              background: "var(--app-accent-soft-bg)",
              borderColor: "var(--app-accent-soft-border)",
              color: "var(--app-accent-soft-fg)",
            }
          : {
              background: "transparent",
              borderColor: "transparent",
              color: "var(--app-text-muted)",
            }
      }
      onMouseDown={(e) => {
        e.preventDefault();
        onCommand(item.command, item.args);
      }}
      onMouseEnter={(e) => {
        if (active) return;
        e.currentTarget.style.background = "var(--app-surface-hover)";
        e.currentTarget.style.color = "var(--app-text)";
      }}
      onMouseLeave={(e) => {
        if (active) return;
        e.currentTarget.style.background = "transparent";
        e.currentTarget.style.color = "var(--app-text-muted)";
      }}
      title={item.title}
      aria-pressed={active}
    >
      <ButtonLabel item={item} />
    </button>
  );
}

function ButtonLabel({ item }: { item: ToolbarItemSpec }) {
  // Color swatch: render a small colored circle
  if (item.group === "color") {
    const color = (item.labelStyle?.color as string) ?? "#000";
    return (
      <span
        className="w-3.5 h-3.5 rounded-full block border border-black/10"
        style={{ background: color }}
      />
    );
  }

  // Lucide icon if we have a mapping
  const Icon = item.command === "setHeading" ? HEADING_ICONS[item.label] : ICON_MAP[item.command];
  if (Icon) return <Icon size={14} strokeWidth={2} />;

  // Fallback to text label
  return (
    <span
      className="leading-none pointer-events-none text-xs font-medium"
      style={item.labelStyle}
    >
      {item.label}
    </span>
  );
}

// ── Size dropdown ──────────────────────────────────────────────────────────────

function SizeSelect({
  items,
  editor,
  defaultFontSize,
  onCommand,
}: {
  items: ToolbarItemSpec[];
  editor: Editor | null;
  defaultFontSize: number;
  onCommand: (cmd: ToolbarCommand, args?: unknown[]) => void;
}) {
  // The editor resolves this — mark, then block style — so the control shows the
  // size the text is actually drawn at rather than a default for every unmarked
  // run. `null` means the selection spans more than one size: the box goes blank
  // rather than naming one of them, which is what Word and Docs do and what
  // stops a reader confirming a value that would resize the rest.
  const activeSize = editor ? editor.getActiveFontSize() : defaultFontSize;
  const value = activeSize === null ? "" : String(activeSize);
  const presetValues = new Set(items.map((i) => String(i.args?.[0])));
  const hasCustomSize = value !== "" && !presetValues.has(value);

  return (
    <select
      className="h-[28px] w-[60px] px-1.5 border rounded-md text-xs cursor-pointer outline-none appearance-none"
      style={{
        background: "var(--app-surface)",
        borderColor: "var(--app-border)",
        color: "var(--app-text)",
      }}
      value={value}
      onChange={(e) => {
        const item = items.find((i) => String(i.args?.[0]) === e.target.value);
        if (item) onCommand(item.command, item.args);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      title="Font size"
    >
      {activeSize === null && <option value="" />}
      {/* An imported size can be a fraction of a pixel: 11pt is 14.67px. */}
      {hasCustomSize && <option value={value}>{Number(Number(value).toFixed(2))}</option>}
      {items.map((item) => (
        <option key={String(item.args?.[0])} value={String(item.args?.[0])}>
          {item.label}
        </option>
      ))}
    </select>
  );
}

// ── Family dropdown ────────────────────────────────────────────────────────────


/**
 * What a family can actually do, for the hover text.
 *
 * The list is families, not faces — bold and italic have their own buttons —
 * but knowing a family has no real bold before setting a heading in it is the
 * difference between a designed weight and a thickened stand-in.
 */
function describeFamily(option: FontFamilyOption | undefined): string {
  if (!option) return "";
  if (!option.portable) {
    return "Only on this device. An exported file will be set in another face.";
  }
  // Each combination is its own face. Asking "has a bold?" and "has an
  // italic?" separately calls a family complete when it holds both and not
  // the one that is both.
  const holds = (bold: boolean, italic: boolean) =>
    option.faces.some(
      (face) => face.weight >= 600 === bold && (face.style === "italic") === italic,
    );
  const missing = [
    ...(holds(true, false) ? [] : ["bold"]),
    ...(holds(false, true) ? [] : ["italic"]),
    ...(holds(true, true) ? [] : ["bold italic"]),
  ];
  if (missing.length === 0) return "Regular, bold, italic and bold italic available";
  // "a or b or c" reads as a stutter; the last item takes the conjunction.
  const named =
    missing.length === 1
      ? missing[0]
      : `${missing.slice(0, -1).join(", ")} or ${missing[missing.length - 1]}`;
  return `No ${named} face — drawn from the nearest one`;
}

function FamilySelect({
  editor,
  items,
  defaultFontFamily,
  onCommand,
}: {
  editor: Editor | null;
  items: ToolbarItemSpec[];
  defaultFontFamily: string;
  onCommand: (cmd: ToolbarCommand, args?: unknown[]) => void;
}) {
  // The editor owns the inline-mark → block-attr → document-default precedence
  // and knows what each resolves to, so the control reads it rather than
  // reconstructing it and drifting from the page it describes.
  const active = editor?.getActiveFontFamily();
  // A selection drawn in more than one family has no single answer, so the box
  // shows none — the same reason the size box blanks. Naming one of them would
  // invite the reader to confirm it and restyle the rest.
  const value = active?.mixed ? "" : active?.requested ?? defaultFontFamily.split(",")[0]!.trim();
  const offered = value !== "" && items.some((i) => i.args?.[0] === value);

  return (
    <select
      className="h-[28px] w-[150px] px-1.5 border rounded-md text-xs cursor-pointer outline-none appearance-none"
      style={{
        // Only style the label in the family when it is one we actually render.
        // A missing family falls back to whatever the browser picks, which
        // makes an unavailable font look like a present one.
        ...(offered ? { fontFamily: value } : {}),
        background: "var(--app-surface)",
        borderColor: "var(--app-border)",
        color: "var(--app-text)",
      }}
      value={value}
      onChange={(e) => {
        const item = items.find((i) => i.args?.[0] === e.target.value);
        if (item) onCommand(item.command, item.args);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      title="Font family"
    >
      {/* The document's own family, when this editor does not hold it. The
          arrow is this app's choice of how to show it; the engine only says
          that the two differ and what the second one is. */}
      {value === "" && <option value="" />}
      {value !== "" && !offered && (
        <option value={value}>
          {active?.substituted ? `${value} → ${active.resolved}` : value}
        </option>
      )}
      {items.map((item) => {
        const family = String(item.args?.[0] ?? "");
        const option = editor?.fontFamilies.find((o) => o.family === family);
        return (
          <option key={family} value={family} title={describeFamily(option)}>
            {option && !option.portable ? `${family} (this device only)` : family}
          </option>
        );
      })}
    </select>
  );
}
