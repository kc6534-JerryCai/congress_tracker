import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BILL_TYPES } from "../api.js";
import { useAuth } from "../auth/AuthContext.jsx";
import { confirmAction, isSafePath, quillStatus, streamChat, undoAction } from "./client.js";
import { listConversations, loadConversation, removeConversation, saveConversation } from "./store.js";

const QuillContext = createContext(null);
export const useQuill = () => useContext(QuillContext);

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
const emptyConvo = () => ({ id: newId(), title: "", display: [], history: [], events: [], created: false });

/** Structured facts about the current page; never the DOM. */
function pageContextFrom(location, details) {
  const parts = location.pathname.split("/").filter(Boolean);
  const params = new URLSearchParams(location.search);
  if (parts[0] === "bills" && parts.length === 4) {
    const [, congress, type, number] = parts;
    const ctx = { page: "bill", bill_id: `${congress}-${type}-${number}`, tab: params.get("tab") || undefined };
    if (params.get("version") !== null) ctx.text_version_index = Number(params.get("version"));
    return { ctx, label: `${BILL_TYPES[type] || type.toUpperCase()} ${number}` };
  }
  if (parts[0] === "bills") {
    const filters = {};
    for (const k of ["q", "type", "status", "fromDateTime", "toDateTime", "ids"]) if (params.get(k)) filters[k] = params.get(k);
    const n = Object.keys(filters).length;
    return { ctx: { page: "bills", filters }, label: n ? "Bills list (filtered)" : "Bills list" };
  }
  if (parts[0] === "members" && parts[1]) {
    const name = details.memberId === parts[1] ? details.memberName : undefined;
    return { ctx: { page: "member", member_id: parts[1], member_name: name }, label: name || `Member ${parts[1]}` };
  }
  if (parts[0] === "members") return { ctx: { page: "members" }, label: "Members" };
  if (parts[0] === "tracking") return { ctx: { page: "tracking" }, label: "Your tracking" };
  if (parts[0] === "stats") return { ctx: { page: "stats" }, label: "Stats" };
  if (!parts.length) return { ctx: { page: "home" }, label: null };
  return { ctx: { page: "other" }, label: null };
}

export function QuillProvider({ children }) {
  const { user } = useAuth();
  const uid = user?.uid || null;
  const location = useLocation();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [status, setStatus] = useState(null);
  const [convo, setConvo] = useState(emptyConvo);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState({ list: [], error: null, loading: false });
  const [saveError, setSaveError] = useState(null);
  const [details, setDetails] = useState({});
  const [dismissedFor, setDismissedFor] = useState(null);
  const abortRef = useRef(null);
  const convoRef = useRef(convo);
  convoRef.current = convo;

  const page = useMemo(() => pageContextFrom(location, details), [location, details]);
  const pageKey = location.pathname + location.search;
  const contextActive = page.label && dismissedFor !== pageKey;

  // A different account (or signing out) must never see the previous user's conversation.
  useEffect(() => {
    abortRef.current?.abort();
    setConvo(emptyConvo());
    setSaved({ list: [], error: null, loading: false });
    setSaveError(null);
    setBusy(false);
  }, [uid]);

  useEffect(() => {
    if (open && !status) quillStatus().then(setStatus, (e) => setStatus({ mode: "error", message: e.message }));
  }, [open, status]);

  const persist = useCallback(async (next) => {
    if (!uid || !next.display.length) return;
    try {
      await saveConversation(uid, next);
      setSaveError(null);
      if (!next.created) setConvo((c) => (c.id === next.id ? { ...c, created: true } : c));
    } catch {
      setSaveError("This conversation couldn't be saved.");
    }
  }, [uid]);

  const update = (fn) => setConvo((c) => fn(c));
  const patchLast = (fn) =>
    update((c) => ({ ...c, display: c.display.map((m, i) => (i === c.display.length - 1 ? fn(m) : m)) }));
  const addPart = (part) => patchLast((m) => ({ ...m, parts: [...m.parts, part] }));

  const send = useCallback(async (text) => {
    const message = text.trim();
    if (!message || busy) return;
    const start = convoRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    const userMsg = { id: newId(), role: "user", text: message, context: contextActive ? page.label : null };
    const reply = { id: newId(), role: "assistant", parts: [], steps: [], state: "streaming" };
    update((c) => ({ ...c, title: c.title || message.slice(0, 80), display: [...c.display, userMsg, reply], events: [] }));

    let finalHistory = null;
    let errorMessage = null;
    let streamedText = "";
    const doneActions = [];
    try {
      await streamChat({
        user,
        signal: controller.signal,
        body: {
          message,
          history: start.history,
          page_context: contextActive ? page.ctx : null,
          app_events: start.events,
        },
        onEvent: (e) => {
          if (e.type === "text") {
            streamedText += e.delta;
            patchLast((m) => {
              const parts = [...m.parts];
              const last = parts[parts.length - 1];
              if (last?.kind === "text") parts[parts.length - 1] = { ...last, text: last.text + e.delta };
              else parts.push({ kind: "text", text: e.delta });
              return { ...m, parts };
            });
          } else if (e.type === "status") {
            patchLast((m) => ({ ...m, steps: [...m.steps, { text: e.text }] }));
          } else if (e.type === "tool_error") {
            // Lookups that found nothing or had a bad argument are the model's own detours, not failures
            // of the site; real failures (database, network, timeouts) stay prominent.
            const minor = ["not_found", "invalid_bill_id", "invalid_argument", "invalid_date", "no_text", "no_plain_text"].includes(e.code);
            patchLast((m) => ({
              ...m,
              steps: [...m.steps, { text: e.detail || "A step failed", subject: e.subject, failed: true, minor }],
            }));
          } else if (e.type === "card") {
            if (e.card.kind === "action") doneActions.push(e.card);
            addPart({ kind: "card", card: e.card, id: newId() });
          } else if (e.type === "navigate") {
            if (isSafePath(e.path)) navigate(e.path);
          } else if (e.type === "notice") {
            addPart({ kind: "notice", text: e.text });
          } else if (e.type === "error") {
            errorMessage = e.message;
          } else if (e.type === "done") {
            finalHistory = e.history;
          }
        },
      });
    } catch (err) {
      errorMessage = controller.signal.aborted ? null : err.message;
    }
    if (abortRef.current === controller) abortRef.current = null;
    // If the account changed meanwhile, the uid effect already reset the conversation and the
    // `c.id !== start.id` check below discards this reply.

    const stopped = controller.signal.aborted;
    const state = finalHistory ? "done" : stopped ? "stopped" : "error";
    // Without a finished history, keep the exchange as plain text and tell the model next time
    // which changes already happened (stopping never undoes a completed write).
    const history = finalHistory || [
      ...start.history,
      { role: "user", content: [{ type: "text", text: message }] },
      { role: "assistant", content: [{ type: "text", text: streamedText.trim() || (stopped ? "(stopped by the user)" : "(failed)") }] },
    ];
    const events = finalHistory ? [] : doneActions.map((card) =>
      `Before the reply ${stopped ? "was stopped" : "failed"}, this change was completed: ${describe(card)}`);

    let next;
    setConvo((c) => {
      if (c.id !== start.id) return c;
      const display = c.display.map((m, i) =>
        i === c.display.length - 1 ? { ...m, state, error: errorMessage } : m);
      next = { ...c, display, history, events: [...c.events, ...events] };
      return next;
    });
    setBusy(false);
    setTimeout(() => next && persist(next), 0);
  }, [busy, uid, user, page, contextActive, navigate, persist]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const newConversation = useCallback(() => {
    abortRef.current?.abort();
    setConvo(emptyConvo());
  }, []);

  const refreshSaved = useCallback(async () => {
    if (!uid) return;
    setSaved((s) => ({ ...s, loading: true }));
    try {
      setSaved({ list: await listConversations(uid), error: null, loading: false });
    } catch {
      setSaved({ list: [], error: "Couldn't load saved conversations.", loading: false });
    }
  }, [uid]);

  const openSaved = useCallback(async (id) => {
    if (!uid) return;
    abortRef.current?.abort();
    const loaded = await loadConversation(uid, id);
    if (loaded) setConvo({ ...loaded, events: [], created: true });
  }, [uid]);

  const deleteSaved = useCallback(async (id) => {
    if (!uid) return;
    await removeConversation(uid, id);
    setSaved((s) => ({ ...s, list: s.list.filter((c) => c.id !== id) }));
    if (convoRef.current.id === id) setConvo(emptyConvo());
  }, [uid]);

  /** Replace a card (by part id) after the user acts on it, and note what happened for the model. */
  const resolveCard = useCallback((partId, newCard, event) => {
    let next;
    setConvo((c) => {
      const display = c.display.map((m) => m.role !== "assistant" ? m : {
        ...m,
        parts: m.parts.flatMap((p) => p.id !== partId ? [p] : [
          { ...p, card: { ...p.card, resolved: newCard ? "done" : "cancelled" } },
          ...(newCard ? [{ kind: "card", card: newCard, id: newId() }] : []),
        ]),
      });
      next = { ...c, display, events: [...c.events, event] };
      return next;
    });
    setTimeout(() => next && persist(next), 0);
  }, [persist]);

  const confirmCard = useCallback(async (part) => {
    const { card } = await confirmAction(user, part.card.token);
    resolveCard(part.id, card, `The user confirmed the ${part.card.op} request. Result: ${describe(card)}`);
  }, [user, resolveCard]);

  const cancelCard = useCallback((part) => {
    resolveCard(part.id, null, `The user declined to ${part.card.op} ${part.card.items.map((i) => i.label).join(", ")}. Nothing changed.`);
  }, [resolveCard]);

  const undoCard = useCallback(async (part) => {
    const { op, bill_ids: ids } = part.card.undo;
    const { card } = await undoAction(user, op, ids);
    resolveCard(part.id, { ...card, isUndo: true }, `The user pressed Undo. Result: ${describe(card)}`);
  }, [user, resolveCard]);

  const value = {
    open, setOpen, wide, setWide, status, convo, busy, send, stop, newConversation,
    saved, refreshSaved, openSaved, deleteSaved, saveError, signedIn: Boolean(uid),
    pageLabel: contextActive ? page.label : null, dismissContext: () => setDismissedFor(pageKey),
    onBillPage: page.ctx.page === "bill" && contextActive,
    confirmCard, cancelCard, undoCard, setDetails,
  };
  return <QuillContext.Provider value={value}>{children}</QuillContext.Provider>;
}

function describe(card) {
  return (card.items || []).map((i) => `${i.label}: ${String(i.outcome).replaceAll("_", " ")}${i.error ? ` (${i.error})` : ""}`).join("; ");
}

/** Pages call this to give Quill details the URL doesn't carry (e.g. a member's name). */
export function useQuillPageDetails(details) {
  const quill = useQuill();
  const key = JSON.stringify(details);
  useEffect(() => {
    quill?.setDetails(details);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
