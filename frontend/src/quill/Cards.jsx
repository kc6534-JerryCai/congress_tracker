import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatDate } from "../api.js";
import { isSafePath } from "./client.js";
import { useQuill } from "./QuillContext.jsx";

const statusClass = (s) => `status-pill status-${String(s).toLowerCase().replace(/\s+/g, "-")}`;

const OUTCOME = {
  followed: "Followed",
  already_following: "Already following",
  unfollowed: "Unfollowed",
  was_not_following: "Wasn't following",
  failed: "Failed",
};

function BillsCard({ card }) {
  const navigate = useNavigate();
  const show = card.show_in_bills;
  return (
    <div className="quill-card">
      <div className="quill-card-head">
        <strong>{card.title}</strong>
        {show && isSafePath(show.path) && (
          <button type="button" className="quill-link-btn" onClick={() => navigate(show.path)}
            title={show.exact_filters ? "Apply these filters to the Bills list" : "The list's filters can't express this search, so it shows exactly these results"}>
            Show in Bills
          </button>
        )}
      </div>
      <ol className="quill-bills">
        {card.items.map((b) => (
          <li key={b.bill_id}>
            <span className="quill-n">{b.n}</span>
            <div>
              <Link to={b.path} className="quill-bill-label">{b.label}</Link>{" "}
              <span className={statusClass(b.status)}>{b.status}</span>
              <div className="quill-bill-title">{b.title}</div>
              <div className="muted small">
                Updated {formatDate(b.update_date, "short")}
                {b.latest_action?.date && <> · Latest action {formatDate(b.latest_action.date, "short")}</>}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {show && !show.exact_filters && (
        <p className="muted small quill-card-foot">Show in Bills opens exactly these results; the list's filters can't express every condition of this search.</p>
      )}
    </div>
  );
}

function ActionCard({ part }) {
  const { undoCard } = useQuill();
  const navigate = useNavigate();
  const [state, setState] = useState({ pending: false, error: null });
  const { card } = part;
  const allFailed = card.items.every((i) => !i.ok);
  const someFailed = card.items.some((i) => !i.ok);

  async function undo() {
    setState({ pending: true, error: null });
    try {
      await undoCard(part);
    } catch (e) {
      setState({ pending: false, error: e.message });
    }
  }

  return (
    <div className={`quill-card quill-action${allFailed ? " failed" : ""}`}>
      <div className="quill-card-head">
        <strong>
          {card.isUndo ? "Undone" : allFailed ? "Tracking not updated" : someFailed ? "Tracking partly updated" : "Tracking updated"}
        </strong>
      </div>
      <ul className="quill-outcomes">
        {card.items.map((i) => (
          <li key={i.bill_id} className={i.ok ? "" : "error"}>
            {i.path ? <Link to={i.path}>{i.label}</Link> : i.label}: {OUTCOME[i.outcome] || i.outcome}
            {i.error && <span className="small"> — {i.error}</span>}
          </li>
        ))}
      </ul>
      <div className="quill-card-actions">
        <button type="button" className="quill-btn" onClick={() => navigate("/tracking?tab=bills")}>View tracking</button>
        {card.undo && !card.resolved && (
          <button type="button" className="quill-btn" onClick={undo} disabled={state.pending}>
            {state.pending ? "Undoing…" : "Undo"}
          </button>
        )}
        {card.resolved && <span className="muted small">Undo applied below.</span>}
      </div>
      {state.error && <p className="error small">Undo failed: {state.error}</p>}
    </div>
  );
}

function ConfirmCard({ part }) {
  const { confirmCard, cancelCard } = useQuill();
  const [state, setState] = useState({ pending: false, error: null });
  const { card } = part;
  const verb = card.op === "follow" ? "Follow" : "Unfollow";

  async function confirm() {
    setState({ pending: true, error: null });
    try {
      await confirmCard(part);
    } catch (e) {
      setState({ pending: false, error: e.message });
    }
  }

  return (
    <div className="quill-card quill-confirm">
      <div className="quill-card-head">
        <strong>{verb} {card.items.length} bill{card.items.length === 1 ? "" : "s"}?</strong>
      </div>
      <ul className="quill-outcomes">
        {card.items.map((i) => <li key={i.bill_id}><Link to={i.path}>{i.label}</Link></li>)}
      </ul>
      {card.resolved ? (
        <p className="muted small">{card.resolved === "done" ? "Confirmed." : "Cancelled. Nothing changed."}</p>
      ) : (
        <div className="quill-card-actions">
          <button type="button" className="quill-btn primary" onClick={confirm} disabled={state.pending}>
            {state.pending ? "Working…" : `Confirm ${verb.toLowerCase()}`}
          </button>
          <button type="button" className="quill-btn" onClick={() => cancelCard(part)} disabled={state.pending}>Cancel</button>
        </div>
      )}
      {state.error && <p className="error small">{state.error}</p>}
    </div>
  );
}

export default function Card({ part }) {
  if (part.card.kind === "bills") return <BillsCard card={part.card} />;
  if (part.card.kind === "action") return <ActionCard part={part} />;
  if (part.card.kind === "confirm") return <ConfirmCard part={part} />;
  return null;
}
