import { API_BASE } from "../api.js";

async function headers(user) {
  const h = { "Content-Type": "application/json" };
  if (user) h.Authorization = `Bearer ${await user.getIdToken()}`;
  return h;
}

async function errorText(res) {
  const body = await res.json().catch(() => ({}));
  return body.detail || `Request failed (${res.status})`;
}

export async function quillStatus() {
  const res = await fetch(`${API_BASE}/api/quill/status`);
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

/**
 * Send one message and stream the reply. `onEvent` gets each server event
 * ({type: "text"|"status"|"card"|"navigate"|"notice"|"tool_error"|"error"|"done", ...}).
 * Abort with `signal` (Stop): the server cancels the remaining model calls and tools.
 */
export async function streamChat({ user, body, signal, onEvent }) {
  const res = await fetch(`${API_BASE}/api/quill/chat`, {
    method: "POST",
    headers: await headers(user),
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(await errorText(res));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (line) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

export async function confirmAction(user, token) {
  const res = await fetch(`${API_BASE}/api/quill/confirm`, {
    method: "POST", headers: await headers(user), body: JSON.stringify({ token }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

export async function undoAction(user, op, billIds) {
  const res = await fetch(`${API_BASE}/api/quill/undo`, {
    method: "POST", headers: await headers(user), body: JSON.stringify({ op, bill_ids: billIds }),
  });
  if (!res.ok) throw new Error(await errorText(res));
  return res.json();
}

/** Site paths Quill may open. Anything else is ignored. */
const SAFE_PATH = /^\/(bills(\/\d{2,3}\/[a-z]+\/\d{1,5})?|members(\/[A-Z]\d{6})?|tracking|stats)?(\?[A-Za-z0-9_\-=&%.,+]*)?$/;
export const isSafePath = (path) => typeof path === "string" && SAFE_PATH.test(path);

const SAFE_EXTERNAL = /^https:\/\/(www\.)?(congress\.gov|govinfo\.gov|clerk\.house\.gov|senate\.gov)\//;
export const isSafeExternal = (url) => typeof url === "string" && SAFE_EXTERNAL.test(url);
