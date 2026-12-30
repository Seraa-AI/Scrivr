/**
 * Marks a sync transaction as this editor's own undo or redo. Yjs undoes in
 * the shared document, so it comes back as a collaborator's edit would.
 */
export const OWN_UNDO_META = "scrivr:ownUndo";
