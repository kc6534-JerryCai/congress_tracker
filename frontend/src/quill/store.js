import {
  collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc,
} from "firebase/firestore";
import { db } from "../firebase.js";

// users/{uid}/quillConversations/{id}: one saved conversation, readable only by its owner
// (see firestore.rules). `display` is what the panel shows; `history` is what the model needs.
// Both are JSON strings so arbitrary nesting never trips Firestore's array rules.
const MAX_DOC_CHARS = 850_000;

const conversations = (uid) => collection(db, "users", uid, "quillConversations");

export async function listConversations(uid) {
  const snap = await getDocs(query(conversations(uid), orderBy("updatedAt", "desc"), limit(30)));
  return snap.docs.map((d) => ({ id: d.id, title: d.data().title, updatedAt: d.data().updatedAt?.toDate?.() }));
}

export async function loadConversation(uid, id) {
  const snap = await getDoc(doc(conversations(uid), id));
  if (!snap.exists()) return null;
  const data = snap.data();
  return { id, title: data.title, display: JSON.parse(data.display || "[]"), history: JSON.parse(data.history || "[]") };
}

/** Drop the oldest messages until the document fits Firestore's size limit. */
function fit(display, history) {
  let d = display;
  let h = history;
  while (JSON.stringify(d).length + JSON.stringify(h).length > MAX_DOC_CHARS && (d.length > 2 || h.length > 2)) {
    if (d.length > 2) d = d.slice(2);
    // Cut history at a user message that starts a turn, so tool calls stay paired.
    const next = h.findIndex((m, i) => i > 0 && m.role === "user" && m.content.some((b) => b.type === "text"));
    h = next > 0 ? h.slice(next) : h.slice(-2);
  }
  return { display: d, history: h };
}

export async function saveConversation(uid, convo) {
  const { display, history } = fit(convo.display, convo.history);
  await setDoc(doc(conversations(uid), convo.id), {
    title: (convo.title || "New conversation").slice(0, 120),
    display: JSON.stringify(display),
    history: JSON.stringify(history),
    updatedAt: serverTimestamp(),
    ...(convo.created ? {} : { createdAt: serverTimestamp() }),
  }, { merge: true });
}

export const removeConversation = (uid, id) => deleteDoc(doc(conversations(uid), id));
