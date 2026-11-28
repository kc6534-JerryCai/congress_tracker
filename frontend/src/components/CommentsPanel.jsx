import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  MAX_COMMENT_LENGTH, deleteComment, postComment, reportComment, timeAgo, toggleLike, useLiked,
} from "../comments.js";
import { loginFor } from "../tracking.js";
import Avatar from "./Avatar.jsx";
import { CommentIcon, MoreIcon, ThumbsUpIcon } from "./Icons.jsx";

/** Floating, frosted composer pinned to the bottom of the screen while the Comments tab is open. */
function Composer({ billId, replyTo, onCancelReply, inputRef }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (loading) return null;
  if (!user) {
    return (
      <div className="comment-composer">
        <Link className="composer-login" to={loginFor(`${location.pathname}?tab=comments`)}>
          Log in to join the discussion
        </Link>
      </div>
    );
  }

  const trimmed = text.trim();
  const expanded = focused || Boolean(text) || Boolean(replyTo);

  async function onSubmit(e) {
    e.preventDefault();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await postComment(user, billId, trimmed, replyTo);
      setText("");
      onCancelReply();
      inputRef.current?.blur();
    } catch {
      setError("Couldn't post your comment. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`comment-composer${expanded ? " expanded" : ""}`} onSubmit={onSubmit}>
      {replyTo && (
        <div className="composer-reply">
          Replying to <strong>{replyTo.displayName || "Anonymous"}</strong>
          <button type="button" className="composer-reply-cancel" onClick={onCancelReply} aria-label="Cancel reply">×</button>
        </div>
      )}
      <div className="composer-row">
        <textarea
          id="comment-input"
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={replyTo ? `Reply to ${replyTo.displayName || "Anonymous"}…` : "Share your view on this bill…"}
          maxLength={MAX_COMMENT_LENGTH}
          rows={expanded ? 3 : 1}
          aria-label="Write a comment"
        />
        <button type="submit" disabled={busy || !trimmed}>{busy ? "Posting…" : "Post"}</button>
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
    </form>
  );
}

/** The ⋯ menu: Delete for your own comment, Report for anyone else's. */
function MoreMenu({ comment, mine, uid }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.type === "keydown" ? e.key === "Escape" : !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  async function onDelete() {
    setOpen(false);
    if (!window.confirm("Delete this comment?")) return;
    setBusy(true);
    try {
      await deleteComment(comment);
    } catch {
      setNotice("Couldn't delete this comment.");
      setBusy(false);
    }
  }

  async function onReport() {
    setOpen(false);
    if (!uid) return navigate(loginFor(`${location.pathname}?tab=comments`));
    if (!window.confirm("Report this comment to the moderators?")) return;
    try {
      await reportComment(comment, uid);
      setNotice("Reported. Thanks for letting us know.");
    } catch (err) {
      setNotice(err?.code === "permission-denied" ? "You've already reported this comment." : "Couldn't send the report.");
    }
  }

  return (
    <div className="comment-more" ref={ref}>
      <button
        type="button"
        className="comment-action"
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
      >
        <MoreIcon width={18} height={18} />
      </button>
      {open && (
        <div className="comment-menu" role="menu">
          {mine ? (
            <button type="button" role="menuitem" className="danger comment-delete" onClick={onDelete}>Delete</button>
          ) : (
            <button type="button" role="menuitem" className="comment-report" onClick={onReport}>Report</button>
          )}
        </div>
      )}
      {notice && <span className="comment-notice muted small" role="status">{notice}</span>}
    </div>
  );
}

function Comment({ comment, uid, onReply }) {
  const mine = Boolean(uid) && comment.uid === uid;
  const liked = useLiked(comment, uid);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const likes = comment.likeCount || 0;
  const needLogin = () => navigate(loginFor(`${location.pathname}?tab=comments`));

  async function onLike() {
    if (!uid) return needLogin();
    setBusy(true);
    try {
      await toggleLike(comment, uid, liked);
    } catch {
      // The live listener keeps showing the true state; nothing to undo.
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="comment">
      <span className="comment-avatar"><Avatar seed={comment.uid || comment.displayName} /></span>
      <div className="comment-body">
        <div className="comment-head">
          <span className="comment-name">{comment.displayName || "Anonymous"}</span>
          {mine && <span className="comment-you">You</span>}
        </div>
        {comment.replyToName && (
          <p className="comment-replying muted small">Reply to <strong>@{comment.replyToName}</strong></p>
        )}
        <p className="comment-text">{comment.text}</p>
        <div className="comment-meta">
          <time className="muted small" dateTime={comment.createdAt.toISOString()} title={comment.createdAt.toLocaleString()}>
            {timeAgo(comment.createdAt)}
          </time>
          <div className="comment-actions">
            <button
              type="button"
              className={`comment-action comment-like${liked ? " liked" : ""}`}
              onClick={onLike}
              disabled={busy}
              aria-pressed={liked}
              aria-label={liked ? `Unlike (${likes})` : `Like (${likes})`}
            >
              <ThumbsUpIcon width={18} height={18} />
              {likes > 0 && <span>{likes}</span>}
            </button>
            <button
              type="button"
              className="comment-action comment-reply"
              onClick={() => (uid ? onReply(comment) : needLogin())}
              aria-label="Reply"
            >
              <CommentIcon width={18} height={18} />
            </button>
            <MoreMenu comment={comment} mine={mine} uid={uid} />
          </div>
        </div>
      </div>
    </li>
  );
}

/** The bill page's Comments tab. `state` comes from useBillComments in the page. */
export default function CommentsPanel({ billId, state }) {
  const { user } = useAuth();
  const { comments, loading, error, available } = state;
  const [replyTo, setReplyTo] = useState(null);
  const inputRef = useRef(null);

  if (!available) return <p className="muted">Comments are unavailable until Firebase is configured.</p>;

  function startReply(comment) {
    setReplyTo(comment);
    inputRef.current?.focus();
  }

  return (
    <section className="comments" aria-label="Comments">
      <h2 className="comments-title">
        All comments <span className="comments-count">{comments.length}</span>
      </h2>
      {loading ? <p className="muted">Loading comments…</p>
        : error ? <p className="error" role="alert">Couldn't load comments.</p>
        : comments.length ? (
          <ul className="comment-list">
            {comments.map((c) => <Comment key={c.id} comment={c} uid={user?.uid} onReply={startReply} />)}
          </ul>
        ) : <p className="muted">No comments yet. Be the first to share your view.</p>}
      <Composer billId={billId} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} inputRef={inputRef} />
    </section>
  );
}
