import { useMemo } from "react";
import {
  addDoc, collection, deleteDoc, doc, increment, query, serverTimestamp, setDoc, where, writeBatch,
} from "firebase/firestore";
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

/** `replyTo` is the comment being answered, or null. */
export function postComment(user, billId, text, replyTo = null) {
  return addDoc(collection(db, "comments"), {
    billId,
    uid: user.uid,
    displayName: (user.displayName || "Anonymous").slice(0, 100),
    text,
    likeCount: 0,
    createdAt: serverTimestamp(),
    ...(replyTo && { replyToId: replyTo.id, replyToName: (replyTo.displayName || "Anonymous").slice(0, 100) }),
  });
}

export const deleteComment = (comment) => deleteDoc(comment.ref);

/** Whether `uid` has liked `comment`, live. Null source while logged out. */
export function useLiked(comment, uid) {
  const source = useMemo(() => (uid ? doc(comment.ref, "likes", uid) : null), [comment.ref, uid]);
  const { snapshot } = useTrackingSnapshot(source);
  return Boolean(snapshot?.exists());
}

/** Like or unlike. The like document and the count change commit together (firestore.rules checks both). */
export function toggleLike(comment, uid, liked) {
  const batch = writeBatch(db);
  const likeRef = doc(comment.ref, "likes", uid);
  if (liked) {
    batch.delete(likeRef);
    batch.update(comment.ref, { likeCount: increment(-1) });
  } else {
    batch.set(likeRef, { createdAt: serverTimestamp() });
    batch.update(comment.ref, { likeCount: increment(1) });
  }
  return batch.commit();
}

/** One report per user per comment; a second attempt is refused by the rules. */
export function reportComment(comment, uid) {
  return setDoc(doc(db, "reports", `${uid}_${comment.id}`), {
    commentId: comment.id,
    billId: comment.billId,
    uid,
    createdAt: serverTimestamp(),
  });
}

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
