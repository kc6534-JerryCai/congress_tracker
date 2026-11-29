import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  CloseIcon, CollapseIcon, ExpandIcon, HistoryIcon, PlusIcon, QuillIcon, SendIcon, StopIcon, TrashIcon,
} from "../components/Icons.jsx";
import { loginFor } from "../tracking.js";
import Card from "./Cards.jsx";
import Markdown from "./Markdown.jsx";
import { useQuill } from "./QuillContext.jsx";

const SUGGESTIONS = [
  { label: "Find bills about a topic", prefill: "Find bills about " },
  { label: "Explain this bill", send: "Explain this bill.", needsBill: true, prefill: "Explain " },
  { label: "Compare bill versions", send: "What changed from the previous version?", needsBill: true, prefill: "Compare " },
  { label: "Review my tracked updates", send: "What changed in my tracked bills?" },
];

export default function Quill() {
  const quill = useQuill();
  if (!quill) return null;
  return quill.open ? <Panel /> : (
    <button type="button" className="quill-fab" onClick={() => quill.setOpen(true)} aria-label="Ask Quill">
      <QuillIcon width={18} height={18} />
      <span>Ask Quill</span>
    </button>
  );
}

function Panel() {
  const q = useQuill();
  const location = useLocation();
  const [draft, setDraft] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const nearBottom = useRef(true);
  const mode = q.status?.mode;
  const unavailable = mode === "unconfigured" || mode === "error";

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && q.setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q]);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // Follow the reply only while the reader is at the bottom; scrolling up stops the auto-scroll.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [q.convo.display]);

  const onScroll = () => {
    const el = scrollRef.current;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  function submit(text) {
    if (!text.trim() || q.busy || unavailable) return;
    nearBottom.current = true;
    q.send(text);
    setDraft("");
  }

  function suggestion(s) {
    if (s.send && (!s.needsBill || q.onBillPage)) return submit(s.send);
    setDraft(s.prefill);
    inputRef.current?.focus();
  }

  const empty = q.convo.display.length === 0;

  return (
    <aside className={`quill-panel${q.wide ? " wide" : ""}`} aria-label="Quill assistant">
      <header className="quill-head">
        <div className="quill-brand">
          <QuillIcon width={18} height={18} />
          <div>
            <strong>Ask Quill</strong>
            <span className="muted small">Your guide to Congress.</span>
          </div>
        </div>
        <div className="quill-head-actions">
          <IconButton label="New conversation" onClick={() => { q.newConversation(); setShowHistory(false); }}><PlusIcon width={18} height={18} /></IconButton>
          <IconButton label="History" active={showHistory} onClick={() => { setShowHistory((v) => !v); if (!showHistory) q.refreshSaved(); }}>
            <HistoryIcon width={18} height={18} />
          </IconButton>
          <IconButton label={q.wide ? "Narrow panel" : "Widen panel"} onClick={() => q.setWide(!q.wide)} className="quill-widen">
            {q.wide ? <CollapseIcon width={18} height={18} /> : <ExpandIcon width={18} height={18} />}
          </IconButton>
          <IconButton label="Close" onClick={() => q.setOpen(false)}><CloseIcon width={18} height={18} /></IconButton>
        </div>
      </header>

      {mode === "dev-mock" && (
        <div className="quill-banner">Development mock: replies are scripted, not from a real model. Tools and data are real.</div>
      )}

      {showHistory ? (
        <HistoryList onPick={() => setShowHistory(false)} location={location} />
      ) : (
        <div className="quill-body" ref={scrollRef} onScroll={onScroll}>
          {empty ? (
            <div className="quill-empty">
              <h2>Hi, I’m Quill.</h2>
              <p className="muted">I can help you explore legislation and keep track of what matters.</p>
              {unavailable && <p className="quill-unavailable">{q.status.message || "Quill isn't available right now."}</p>}
              <div className="quill-suggestions">
                {SUGGESTIONS.map((s) => (
                  <button type="button" key={s.label} onClick={() => suggestion(s)} disabled={unavailable || q.busy}>{s.label}</button>
                ))}
              </div>
            </div>
          ) : (
            q.convo.display.map((m) => (m.role === "user" ? <UserMessage key={m.id} m={m} /> : <AssistantMessage key={m.id} m={m} />))
          )}
        </div>
      )}

      <footer className="quill-foot">
        {q.saveError && <p className="error small">{q.saveError}</p>}
        {q.pageLabel && (
          <div className="quill-context">
            <span>Viewing: {q.pageLabel}</span>
            <button type="button" aria-label="Don't send the current page" onClick={q.dismissContext}><CloseIcon width={12} height={12} /></button>
          </div>
        )}
        <form className="quill-input" onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
          <textarea
            ref={inputRef}
            rows={2}
            value={draft}
            maxLength={4000}
            placeholder="Ask about bills, members, or your tracking…"
            disabled={unavailable}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); }
            }}
          />
          {q.busy ? (
            <button type="button" className="quill-send" onClick={q.stop} aria-label="Stop generating"><StopIcon width={16} height={16} /></button>
          ) : (
            <button type="submit" className="quill-send" disabled={!draft.trim() || unavailable} aria-label="Send"><SendIcon width={16} height={16} /></button>
          )}
        </form>
        {!q.signedIn && (
          <p className="muted small quill-signin">
            <Link to={loginFor(location.pathname + location.search)}>Log in</Link> to use your tracking and save conversations.
          </p>
        )}
      </footer>
    </aside>
  );
}

function IconButton({ label, onClick, children, active, className = "" }) {
  return (
    <button type="button" className={`quill-icon-btn${active ? " active" : ""} ${className}`} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function UserMessage({ m }) {
  return (
    <div className="quill-msg user">
      {m.context && <div className="quill-msg-context muted small">On {m.context}</div>}
      <div className="quill-bubble">{m.text}</div>
    </div>
  );
}

function AssistantMessage({ m }) {
  const streaming = m.state === "streaming";
  const current = m.steps[m.steps.length - 1];
  const failedSteps = m.steps.filter((s) => s.failed && !s.minor);
  const detours = m.steps.filter((s) => s.failed && s.minor);
  return (
    <div className="quill-msg assistant">
      {m.parts.map((p, i) => {
        if (p.kind === "text") return <Markdown key={i} text={p.text} />;
        if (p.kind === "card") return <Card key={p.id} part={p} />;
        if (p.kind === "notice") return <p key={i} className="quill-notice small">{p.text}</p>;
        return null;
      })}
      {streaming && (
        <p className="quill-step small"><span className="quill-dot" />{current && !current.failed ? current.text : "Thinking…"}</p>
      )}
      {failedSteps.length > 0 && (
        <ul className="quill-failed small">
          {failedSteps.map((s, i) => <li key={i}>A step failed{s.subject ? ` (${s.subject})` : ""}: {s.text}</li>)}
        </ul>
      )}
      {!streaming && detours.length > 0 && (
        <p className="muted small quill-detours">
          {detours.length === 1 ? "One lookup" : `${detours.length} lookups`} found nothing along the way
          {": "}{detours.map((s) => (s.subject ? `${s.subject} (${s.text})` : s.text)).join("; ")}
        </p>
      )}
      {m.state === "stopped" && <p className="quill-notice small">Stopped. Changes already shown as done were made and were not undone.</p>}
      {m.state === "error" && <p className="error small">{m.error || "Something went wrong."} Changes already shown as done were made.</p>}
    </div>
  );
}

function HistoryList({ onPick }) {
  const q = useQuill();
  if (!q.signedIn) {
    return <div className="quill-body"><p className="muted">Log in to keep your conversations. Conversations while logged out last until you close the tab.</p></div>;
  }
  return (
    <div className="quill-body">
      <h3 className="quill-history-title">Recent conversations</h3>
      {q.saved.loading && <p className="muted small">Loading…</p>}
      {q.saved.error && <p className="error small">{q.saved.error}</p>}
      {!q.saved.loading && !q.saved.list.length && !q.saved.error && <p className="muted small">No saved conversations yet.</p>}
      <ul className="quill-history">
        {q.saved.list.map((c) => (
          <li key={c.id}>
            <button type="button" className="quill-history-item" onClick={async () => { await q.openSaved(c.id); onPick(); }}>
              <span>{c.title || "Untitled"}</span>
              {c.updatedAt && <span className="muted small">{c.updatedAt.toLocaleDateString()}</span>}
            </button>
            <button type="button" className="quill-icon-btn" aria-label="Delete conversation" onClick={() => q.deleteSaved(c.id)}>
              <TrashIcon width={15} height={15} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
