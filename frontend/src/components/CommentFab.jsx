import { CommentIcon } from "./Icons.jsx";

/** Round button pinned to the bottom-left corner that opens the Comments tab. */
export default function CommentFab({ count, onClick }) {
  const label = count === 1 ? "1 comment" : `${count} comments`;
  return (
    <button type="button" className="comment-fab" onClick={onClick} aria-label={`Comments: ${label}`} title={label}>
      <CommentIcon width={24} height={24} />
      {count > 0 && <span className="comment-fab-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}
