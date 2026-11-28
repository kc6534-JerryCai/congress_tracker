import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.jsx";
import { MAX_COMMENT_LENGTH, deleteComment, postComment, timeAgo } from "../comments.js";
import { loginFor } from "../tracking.js";

function CommentForm({ billId }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (loading) return null;
  if (!user) {
    return (
      <p className="comment-login">
        <Link to={loginFor(`${location.pathname}?tab=comments`)}>Log in</Link> to join the discussion.
      </p>
    );
  }

  const trimmed = text.trim();
  async function onSubmit(e) {
    e.preventDefault();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await postComment(user, billId, trimmed);
      setText("");
    } catch {
      setError("Couldn't post your comment. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="comment-form" onSubmit={onSubmit}>
      <textarea
        id="comment-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Share your view on this bill…"
        maxLength={MAX_COMMENT_LENGTH}
        rows={3}
        aria-label="Write a comment"
      />
      <div className="comment-form-foot">
        <span className="muted small">
          Posting as <strong>{user.displayName || "Anonymous"}</strong> · {text.length}/{MAX_COMMENT_LENGTH}
        </span>
        <button type="submit" disabled={busy || !trimmed}>{busy ? "Posting…" : "Post"}</button>
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
    </form>
  );
}

function Comment({ comment, mine }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function onDelete() {
    if (!window.confirm("Delete this comment?")) return;
    setBusy(true);
    setError(false);
    try {
      await deleteComment(comment);
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  return (
    <li className="comment">
      <div className="comment-head">
        <strong>{comment.displayName || "Anonymous"}</strong>
        {mine && <span className="comment-you">You</span>}
        <time className="muted small" dateTime={comment.createdAt.toISOString()} title={comment.createdAt.toLocaleString()}>
          {timeAgo(comment.createdAt)}
        </time>
        {mine && (
          <button type="button" className="link-btn comment-delete" onClick={onDelete} disabled={busy}>
            Delete
          </button>
        )}
      </div>
      <p className="comment-text">{comment.text}</p>
      {error && <p className="error small" role="alert">Couldn't delete this comment.</p>}
    </li>
  );
}

/** The bill page's Comments tab. `state` comes from useBillComments in the page. */
export default function CommentsPanel({ billId, state }) {
  const { user } = useAuth();
  const { comments, loading, error, available } = state;

  if (!available) return <p className="muted">Comments are unavailable until Firebase is configured.</p>;

  return (
    <section className="comments" aria-label="Comments">
      <CommentForm billId={billId} />
      {loading ? <p className="muted">Loading comments…</p>
        : error ? <p className="error" role="alert">Couldn't load comments.</p>
        : comments.length ? (
          <ul className="comment-list">
            {comments.map((c) => <Comment key={c.id} comment={c} mine={c.uid === user?.uid} />)}
          </ul>
        ) : <p className="muted">No comments yet. Be the first to share your view.</p>}
    </section>
  );
}
