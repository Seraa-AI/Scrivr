/**
 * YBinding — custom Y.js ↔ ProseMirror sync binding.
 *
 * Follows the same pattern as y-codemirror: observers wired together with a
 * mutex to prevent sync loops. Uses y-prosemirror's conversion utilities
 * (which internally call updateYFragment for proper tree-diffing) but
 * bypasses ProsemirrorBinding entirely — no EditorView shim required.
 *
 *   typeObserver    Y.XmlFragment       → PM content   (remote content arrives)
 *   attrsObserver   Y.Map("prose_doc_attrs") → PM attrs  (remote attrs arrive)
 *   targetObserver  PM doc + attrs      → Y.js          (local edits depart)
 *
 * Doc-level attributes (e.g. headerFooter policy) sync through a sibling
 * Y.Map keyed by attr name; values are wrapped in a `DocAttrEnvelope` so
 * future schema upgrades have a place to add metadata without breaking the
 * wire format. Yjs is authoritative for conflict resolution — the envelope's
 * `localSeq` is a local dedup hint only.
 *
 * Only attrs declared via `Extension.addDocAttrs()` (read from
 * `editor.getDocAttrNames()`) cross the wire. Foreign or undeclared keys in
 * the Y.Map are silently ignored — protects against schema drift between
 * peers loading different extension sets.
 *
 * Undo/redo is handled by Y.UndoManager, which scopes both the content
 * fragment and the attrs map under LOCAL_ORIGIN so a header policy change
 * is undoable like any other document edit. An attribute declared `bookkeeping`
 * is written under its own origin, so no undo takes it back.
 */
import * as Y from "yjs";
import { yXmlFragmentToProseMirrorRootNode, prosemirrorToYXmlFragment } from "y-prosemirror";
import type { Node } from "@scrivr/core/pm";
import { TextSelection } from "@scrivr/core/pm";
import { COLLAB_SYNC_META, isBookkeepingAttr, type IBaseEditor } from "@scrivr/core";
import { OWN_UNDO_META } from "./syncMeta";

/**
 * Name of the map holding doc attrs, beside the content fragment in the same
 * `Y.Doc`. Named because it is a wire contract: the live binding, a host seeding
 * a room from stored content, and a host reading one back must all agree on it.
 */
export const DOC_ATTRS_MAP_NAME = "prose_doc_attrs";

/**
 * Wire format for a single doc-level attribute in `Y.Map("prose_doc_attrs")`.
 *
 * `localSeq` is a per-key counter incremented by the local peer on every
 * write. It is NOT a conflict resolver — Yjs has already decided which
 * concurrent write wins. The counter exists purely so future tooling can
 * detect "this is the same write we just made" without a structural compare.
 * Today's PM→Y dedup uses `lastWrittenValue` (structural equality); the
 * envelope shape is forward-compatibility for richer dedup if we need it.
 */
export interface DocAttrEnvelope<T = unknown> {
  localSeq: number;
  value: T;
}

/** A doc attr to write to the map. */
type ChangedAttr = { key: string; value: unknown };

// ── Inline mutex (from lib0/mutex — avoids an unlisted direct dep) ────────────

/**
 * A mutex that runs `f` only when no other call is in progress.
 * If already locked, `f` is silently dropped (same semantics as lib0/mutex).
 */
type MuxFn = (f: () => void) => void;

function createMutex(): MuxFn {
  let locked = false;
  return (f) => {
    if (!locked) {
      locked = true;
      try { f(); } finally { locked = false; }
    }
  };
}

// ── YBinding ──────────────────────────────────────────────────────────────────

/**
 * Sentinel origin used for local PM→Y.js transactions.
 * The UndoManager tracks only this origin so remote changes are never undone.
 */
const LOCAL_ORIGIN = "y-binding-local";

/** Origin of bookkeeping attributes' writes, which the UndoManager doesn't track. */
const BOOKKEEPING_ORIGIN = "y-binding-bookkeeping";

export class YBinding {
  private readonly mux: MuxFn = createMutex();

  /**
   * The last PM doc we pushed to Y.js (or received from Y.js).
   * Used to skip no-op targetObserver calls (doc reference unchanged).
   */
  private prevDoc: Node | null = null;

  /**
   * Structural snapshot of the last value we wrote to (or read from) the
   * attrs Y.Map for each whitelisted attr. Compared via JSON.stringify
   * during PM→Y dedup so we don't echo a remote change back across the wire.
   *
   * v1 limitation: JSON.stringify is order-sensitive. Acceptable for the
   * flat policy POJOs in scope today; swap for a canonical serializer if
   * a future attr stores objects whose key order varies across peers.
   */
  private readonly lastWrittenValue: Record<string, unknown> = {};

  /**
   * Per-attr local sequence counter. Incremented on each PM→Y write of that
   * key so the envelope stamps a unique localSeq per write.
   */
  private readonly seq: Record<string, number> = {};

  /**
   * Gate for the PM→Y.js direction.
   *
   * False until markSynced() is called (i.e. until the provider has finished
   * sending the stored document to this client). Without this gate,
   * targetObserver fires on the very first dispatch and pushes the editor's
   * default empty paragraph to Y.js — overwriting the server's saved content
   * before it has arrived.
   */
  private synced = false;

  /**
   * Y.js-aware undo manager. Tracks LOCAL_ORIGIN transactions on both the
   * content fragment AND the attrs map, so undo reverses content edits and
   * doc-attr policy changes alike.
   */
  readonly undoManager: Y.UndoManager;

  private unbindEditor: (() => void) | null = null;

  constructor(
    private readonly editor: IBaseEditor,
    private readonly ydoc: Y.Doc,
    private readonly type: Y.XmlFragment,
    private readonly attrsMap: Y.Map<DocAttrEnvelope>,
  ) {
    this.undoManager = new Y.UndoManager([type, attrsMap], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
  }

  // ── Y.js → PM ───────────────────────────────────────────────────────────────

  /**
   * Called by Y.js whenever the XmlFragment changes (local or remote).
   * Converts the current Y.js tree to a PM doc and replaces the editor state.
   */
  private readonly typeObserver = (_events: unknown, transaction: Y.Transaction): void => {
    const ownUndo = transaction.origin === this.undoManager;
    this.mux(() => {
      // Guard: an empty fragment can't produce a schema-valid doc (doc requires block+)
      if (this.type.length === 0) return;

      const state = this.editor.getState();

      let newDoc: Node;
      try {
        newDoc = yXmlFragmentToProseMirrorRootNode(this.type, state.schema);
      } catch {
        // Malformed Y.js tree (e.g. during incremental server sync) — skip
        return;
      }

      let tr = state.tr.replaceWith(0, state.doc.content.size, newDoc.content);

      // Clamp selection to the new doc bounds
      const maxPos = tr.doc.content.size;
      const { anchor, head } = state.selection;
      tr = tr.setSelection(
        TextSelection.create(
          tr.doc,
          Math.min(anchor, maxPos),
          Math.min(head, maxPos),
        ),
      );

      // Mark this as a remote collab apply so UniqueId doesn't re-stamp ids the
      // author already assigned (which would diverge across clients).
      tr = tr.setMeta(COLLAB_SYNC_META, true);
      if (ownUndo) tr = tr.setMeta(OWN_UNDO_META, true);

      // A sealed editor refuses it; remembering it anyway would let the next
      // local transaction write this editor's older copy back over the room.
      if (this.editor.applyTransaction(tr)) this.prevDoc = tr.doc;
    });
    // What this editor noted on its own undo: `targetObserver` was locked out as it did.
    if (ownUndo && this.synced) this.mux(() => this.writeBookkeeping());
  };

  /**
   * Called by Y.js whenever the attrs Y.Map changes (local or remote).
   * Routes each whitelisted, structurally-changed envelope into a
   * `tr.setDocAttribute` on the PM state.
   *
   * Defensive layering — drops anything that doesn't fit the contract so a
   * malformed peer write can't crash the editor:
   *   1. Whitelist: keys not in `editor.getDocAttrNames()` are ignored.
   *   2. Envelope shape: bare values or missing `value` field are ignored.
   *   3. Structural equality: skip when the PM attr already matches.
   */
  private readonly attrsObserver = (): void => {
    this.mux(() => {
      this.applyAttrsFromMap();
    });
  };

  private applyAttrsFromMap(): void {
    const state = this.editor.getState();
    const docSpecAttrs = state.schema.nodes["doc"]?.spec.attrs ?? {};

    // Accumulate every attr change onto one transaction so each step reads
    // from the prior step's tr.doc.attrs, not a stale snapshot. Dispatching
    // inside the loop would feed the next iteration's comparison stale
    // attrs and risk re-applying values that the previous step already set.
    let tr = state.tr;
    let touched = false;
    const received: Record<string, unknown> = {};

    for (const key of this.editor.getDocAttrNames()) {
      const envelope = this.attrsMap.get(key);

      // Key absent in Y.Map → reset PM to the schema default. This is the
      // delete-side of the wire: an undo that removed the key on peer A
      // must clear the attr on peer B too.
      if (envelope === undefined) {
        const defaultValue = docSpecAttrs[key]?.default ?? null;
        if (!structuralEqual(tr.doc.attrs[key], defaultValue)) {
          tr = tr.setDocAttribute(key, defaultValue);
          touched = true;
        }
        received[key] = defaultValue;
        continue;
      }

      // Defensive: malformed envelope from an old peer or hand-written write.
      if (!isDocAttrEnvelope(envelope)) continue;

      if (!structuralEqual(tr.doc.attrs[key], envelope.value)) {
        tr = tr.setDocAttribute(key, envelope.value);
        touched = true;
      }
      received[key] = envelope.value;
    }

    // A collaborator's change, so a read-only viewer still receives it.
    if (touched && !this.editor.applyTransaction(tr.setMeta(COLLAB_SYNC_META, true))) return;
    // Known now, so the next targetObserver pass doesn't echo them back to the
    // Y.Map under our own LOCAL_ORIGIN — but only once this editor holds them.
    Object.assign(this.lastWrittenValue, received);
  }

  // ── PM → Y.js ───────────────────────────────────────────────────────────────

  /**
   * Called by the editor after every state change.
   * Syncs both doc content (Y.XmlFragment) and doc attrs (attrs Y.Map) in a
   * single LOCAL_ORIGIN transact so peers receive them as one update;
   * bookkeeping attrs go just before it.
   * prosemirrorToYXmlFragment internally uses updateYFragment which computes
   * the minimal set of Y.js operations — it is CRDT-correct, not a full replace.
   */
  private readonly targetObserver = (): void => {
    // Block until the provider has synced the stored document.
    // Without this, the first dispatch pushes the editor's default empty
    // paragraph to Y.js before the server's content arrives.
    if (!this.synced) return;

    this.mux(() => {
      const currentDoc = this.editor.getState().doc;
      // `.eq()` walks the PM node tree comparing structure + attrs + marks,
      // so a transaction that produces a structurally identical doc (e.g. a
      // selection-only edit or a no-op replace) doesn't fire prosemirrorToY.
      const contentChanged = !this.prevDoc || !this.prevDoc.eq(currentDoc);
      this.writeBookkeeping();
      const attrsToWrite = this.collectChangedAttrs(currentDoc);

      if (!contentChanged && attrsToWrite.length === 0) return;
      this.prevDoc = currentDoc;

      this.ydoc.transact(() => {
        if (contentChanged) {
          prosemirrorToYXmlFragment(currentDoc, this.type);
        }
        this.writeAttrs(attrsToWrite, LOCAL_ORIGIN);
      }, LOCAL_ORIGIN);
    });
  };

  private writeBookkeeping(): void {
    const { doc, schema } = this.editor.getState();
    this.writeAttrs(this.collectChangedAttrs(doc).filter(({ key }) => isBookkeepingAttr(schema, key)), BOOKKEEPING_ORIGIN);
  }

  private writeAttrs(attrs: readonly ChangedAttr[], origin: string): void {
    if (attrs.length === 0) return;
    this.ydoc.transact(() => {
      for (const { key, value } of attrs) {
        const localSeq = (this.seq[key] ?? 0) + 1;
        this.seq[key] = localSeq;
        this.lastWrittenValue[key] = value;
        this.attrsMap.set(key, { localSeq, value });
      }
    }, origin);
  }

  /**
   * Walk the whitelist and pick out attrs whose PM value differs structurally
   * from `lastWrittenValue`. The whitelist comes from `addDocAttrs()` so
   * private fields and foreign extension state never leave the local editor.
   */
  private collectChangedAttrs(doc: Node): ChangedAttr[] {
    const out: ChangedAttr[] = [];
    for (const key of this.editor.getDocAttrNames()) {
      const value = doc.attrs[key];
      if (structuralEqual(value, this.lastWrittenValue[key])) continue;
      out.push({ key, value });
    }
    return out;
  }

  /**
   * Called by Collaboration.onEditorReady once the HocusPocus provider fires
   * its onSynced event. Seeds the dedup tables — attrs absent from the Y.Map
   * included — and then enables the PM→Y.js direction, so a late-joining peer
   * doesn't immediately push its local defaults over the room's policy. An
   * empty room is a new document instead: its author's attributes seed it.
   */
  markSynced(): void {
    // A room with nothing in it is a document being created: the attributes
    // its author's editor gave it — the page it is set on — are the room's
    // first. A viewer authors nothing, so it takes the room as it is.
    if (this.attrsMap.size === 0 && this.type.length === 0 && !this.editor.readOnly) {
      this.seedRoomAttrs();
      return;
    }
    // synced is still false here — applyAttrsFromMap() can dispatch
    // transactions safely; targetObserver early-returns on !synced so we
    // won't bounce anything back to the wire. applyAttrsFromMap seeds
    // lastWrittenValue for every whitelist key (including absent ones,
    // which it reads from the schema default), so the first PM->Y pass
    // doesn't emit a wasted default envelope on every fresh peer.
    this.mux(() => {
      this.applyAttrsFromMap();
    });
    this.prevDoc = this.editor.getState().doc;
    this.synced = true;
  }

  /** Write this editor's attributes into an empty room; each still at its default stays unwritten. */
  private seedRoomAttrs(): void {
    const docSpecAttrs = this.editor.getState().schema.nodes["doc"]?.spec.attrs ?? {};
    for (const key of this.editor.getDocAttrNames()) {
      this.lastWrittenValue[key] = docSpecAttrs[key]?.default ?? null;
    }
    this.prevDoc = this.editor.getState().doc;
    this.synced = true;
    this.targetObserver();
    // Nobody made it, so nobody undoes it.
    this.undoManager.clear();
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  bind(): void {
    this.type.observeDeep(this.typeObserver);
    this.attrsMap.observe(this.attrsObserver);
    this.unbindEditor = this.editor.subscribe(this.targetObserver);
  }

  destroy(): void {
    this.type.unobserveDeep(this.typeObserver);
    this.attrsMap.unobserve(this.attrsObserver);
    this.unbindEditor?.();
    this.unbindEditor = null;
    this.undoManager.destroy();
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Is this a value the wire contract recognises?
 *
 * One owner, like `DOC_ATTRS_MAP_NAME`: the live sync and a host reading a room
 * out must agree, or a value the sync refuses to apply gets persisted by the
 * reader as authoritative and resurrected on every load.
 */
export function isDocAttrEnvelope(value: unknown): value is DocAttrEnvelope {
  if (value === null || typeof value !== "object") return false;
  if (!("value" in value) || !("localSeq" in value)) return false;
  // localSeq must be a real number. NaN, Infinity, undefined, or a string
  // would have leaked through the looser check and confused future dedup
  // schemes that inspect the counter.
  const seq = value.localSeq;
  return typeof seq === "number" && Number.isFinite(seq);
}

/**
 * Structural equality for doc-attr POJOs. Wraps JSON.stringify so the dedup
 * paths read clearly — see the `lastWrittenValue` field comment for the
 * known limitation.
 *
 * Returns false on serialization failure (cyclic refs, BigInt, etc.). That
 * conservatively forces a re-write rather than crashing the binding — a peer
 * that puts something unserializable into an attr is already misusing the
 * declared schema, and a wasted write is cheaper than a thrown error inside
 * an observer callback.
 */
function structuralEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
