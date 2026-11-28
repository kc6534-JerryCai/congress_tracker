import { useMemo } from "react";
import { addDoc, collection, deleteDoc, query, serverTimestamp, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { useTrackingSnapshot } from "./tracking.js";

export const MAX_COMMENT_LENGTH = 2000; // Must match firestore.rules.

/**
 * Live comments for one bill, newest first. `billId` looks like "119-hr-1234".
 * Sorting happens here rather than with orderBy() so Firestore needs no composite index.
 */
export function useBillComments(billId) {
  const source = useMemo(
    () => (db && billId ? query(collection(db, "comments"), where("billId", "==", billId)) : null),
    [billId]
  );
  const { snapshot, loading, error } = useTrackingSnapshot(source);

  const comments = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.docs
      .map((d) => {
        // A just-posted comment has no server time yet; "estimate" uses the local clock until it does.
        const data = d.data({ serverTimestamps: "estimate" });
        return { id: d.id, ref: d.ref, ...data, createdAt: data.createdAt?.toDate() ?? new Date() };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snapshot]);

  return { comments, loading, error, available: Boolean(db) };
}

export function postComment(user, billId, text) {
  return addDoc(collection(db, "comments"), {
    billId,
    uid: user.uid,
    displayName: user.displayName || "Anonymous",
    text,
    createdAt: serverTimestamp(),
  });
}

export const deleteComment = (comment) => deleteDoc(comment.ref);

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const STEPS = [
  ["year", 365 * 24 * 3600], ["month", 30 * 24 * 3600], ["week", 7 * 24 * 3600],
  ["day", 24 * 3600], ["hour", 3600], ["minute", 60],
];

/** "just now", "5 minutes ago", "yesterday", "3 weeks ago"… */
export function timeAgo(date, now = new Date()) {
  const seconds = (date - now) / 1000;
  for (const [unit, size] of STEPS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return "just now";
}
