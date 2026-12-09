import type { ReviewAction } from "../hooks/useReviewAction";
import type { ReviewDecisions, ReviewRefusal, TrackedChange } from "@scrivr/plugins";
import { cx } from "../utils/classNames";
import { shortName } from "../utils/authorName";
import { getChangeMeta } from "../utils/changeMeta";

export interface ReviewRefusalNoticeProps {
  /** The review action whose refusal to show — the one the clicked surface used. */
  action: ReviewAction;
  className?: string | undefined;
  itemClassName?: string | undefined;
}

// The text is the host's text colour, so the background has to come from the
// host too: an amber tint of its own surface reads in a light theme and a dark one.
const wrap: React.CSSProperties = {
  marginTop: 8,
  padding: "8px 10px",
  borderRadius: 6,
  // Longhands: happy-dom drops a border shorthand holding color-mix, so a test
  // could no longer read the colour.
  borderWidth: 1,
  borderStyle: "solid",
  borderColor:
    "var(--scrivr-react-notice-border, color-mix(in srgb, #f59e0b 45%, var(--scrivr-react-border, #e2e8f0)))",
  background:
    "var(--scrivr-react-notice-surface, color-mix(in srgb, #f59e0b 10%, var(--scrivr-react-surface, #ffffff)))",
  color: "var(--scrivr-react-text, #111827)",
  fontSize: 12,
  lineHeight: 1.45,
};

const actions: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 8,
  marginTop: 8,
};

const button: React.CSSProperties = {
  font: "inherit",
  padding: "3px 8px",
  borderRadius: 4,
  border: "1px solid var(--scrivr-react-border, #e2e8f0)",
  background: "var(--scrivr-react-surface, #ffffff)",
  color: "inherit",
  cursor: "pointer",
};

const listStyle: React.CSSProperties = { margin: "8px 0 0", paddingLeft: 18 };

const explanation: Record<Exclude<ReviewRefusal["reason"], "dependent-changes">, string> = {
  "not-permitted": "You do not have permission to accept or reject changes in this document.",
  "read-only": "This document is read-only, so its changes cannot be accepted or rejected.",
  "missing-changes": "This change is no longer pending — it may already have been reviewed.",
  "contradictory-decisions":
    "Some of these changes are parts of one change, so they cannot be accepted and rejected separately.",
  "invalid-result":
    "This decision could not be completed, so nothing was changed. Try again, and report it if it keeps happening.",
};

/** How to name the compound decision: one direction, or a resolution of both. */
const imperative = ({ accepted, rejected }: ReviewDecisions) =>
  !rejected.length ? "Accept" : !accepted.length ? "Reject" : "Resolve";

const consequence = ({ accepted, rejected }: ReviewDecisions) =>
  !rejected.length
    ? "Accepting it would also accept them."
    : !accepted.length
      ? "Rejecting it would also remove them."
      : "Resolving it would also decide them.";

const author = (change: TrackedChange) => shortName(change.dataTracked.authorID);

function DependentList({ dependents }: { dependents: TrackedChange[] }) {
  return (
    <ul style={listStyle}>
      {dependents.map(change => (
        <li key={change.id}>
          {author(change)} — {getChangeMeta(change).label}
        </li>
      ))}
    </ul>
  );
}

function NoticeButton({
  className,
  onClick,
  children,
}: {
  className: string | undefined;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" className={cx("scrivr-menu-item", className)} style={button} onClick={onClick}>
      {children}
    </button>
  );
}

function NoticeFrame({
  className,
  alert = false,
  children,
}: {
  className: string | undefined;
  alert?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={className} style={wrap} role={alert ? "alert" : "status"} data-part="notice">
      {children}
    </div>
  );
}

/**
 * Why a review click did not complete, shown on the surface that was clicked.
 *
 * Each reason gets its own words, and only dependent work is offered a remedy —
 * it is the only one deciding more can resolve.
 */
export function ReviewRefusalNotice({
  action,
  className,
  itemClassName,
}: ReviewRefusalNoticeProps) {
  const held = action.refusal;
  if (!held) return null;
  const { why, compound, dependents, stage, grew } = held;

  if (why.reason !== "dependent-changes") {
    return (
      <NoticeFrame className={className} alert={why.reason === "invalid-result"}>
        {explanation[why.reason]}
        <div style={actions}>
          <NoticeButton className={itemClassName} onClick={action.dismiss}>Dismiss</NoticeButton>
        </div>
      </NoticeFrame>
    );
  }

  const authors = [...new Set(dependents.map(author))];
  const whose =
    authors.length === 1 ? `${authors[0]}'s pending changes` : "other pending changes";
  const count = `${dependents.length} dependent change${dependents.length === 1 ? "" : "s"}`;

  if (stage === "confirm") {
    return (
      <NoticeFrame className={className}>
        {grew
          ? `More work now depends on this. ${imperative(compound)} all of the following?`
          : `${imperative(compound)} this and ${count}?`}
        <DependentList dependents={dependents} />
        <div style={actions}>
          <NoticeButton className={itemClassName} onClick={action.confirm}>
            {imperative(compound)} all {compound.accepted.length + compound.rejected.length}
          </NoticeButton>
          <NoticeButton className={itemClassName} onClick={action.dismiss}>Cancel</NoticeButton>
        </div>
      </NoticeFrame>
    );
  }

  return (
    <NoticeFrame className={className}>
      This contains {whose}.{" "}
      {consequence(compound)}
      {stage === "listed" && <DependentList dependents={dependents} />}
      <div style={actions}>
        {stage === "explain" && (
          <NoticeButton className={itemClassName} onClick={action.listDependents}>Review dependent changes</NoticeButton>
        )}
        <NoticeButton className={itemClassName} onClick={action.requestConfirm}>
          {imperative(compound)} this and {count}…
        </NoticeButton>
        <NoticeButton className={itemClassName} onClick={action.dismiss}>Cancel</NoticeButton>
      </div>
    </NoticeFrame>
  );
}
