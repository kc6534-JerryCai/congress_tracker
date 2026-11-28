import { useMemo } from "react";
import { orderBy, query, updateDoc } from "firebase/firestore";
import { Link, useSearchParams } from "react-router-dom";
import { formatDate } from "../api.js";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  followLink, followsCollection, loginFor, notificationsCollection, useTrackingSnapshot,
} from "../tracking.js";

const shortDateTime = (date) =>
  date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * One notification. The whole card opens the bill or member; opening an unread one marks it
 * read, which removes the colored border. `fallbackSubject` covers notifications written
 * before the worker stored `subject`.
 */
function Notification({ item, fallbackSubject }) {
  const { label, message, link, read, createdAt } = item.data();
  const subject = item.data().subject || fallbackSubject;
  const unread = read === false;

  function onOpen() {
    // In-app navigation keeps the page alive, so this write finishes in the background.
    // The rules only let the owner flip `read`; a failure just leaves it unread.
    if (unread) updateDoc(item.ref, { read: true }).catch(() => {});
  }

  return (
    <li>
      <Link to={link || "/tracking"} className={`card notification ${unread ? "unread" : "read"}`} onClick={onOpen}>
        <div className="notification-head">
          {unread && <span className="sr-only">Unread: </span>}
          <span className="notification-label">{label}</span>
          {subject && <span className="notification-subject">{subject}</span>}
          {createdAt && (
            <time className="notification-time" dateTime={createdAt.toDate().toISOString()}>
              {shortDateTime(createdAt.toDate())}
            </time>
          )}
        </div>
        <p className="notification-message">{message}</p>
      </Link>
    </li>
  );
}

function FollowList({ follows, empty }) {
  if (!follows.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="card-list tracking-list">
      {follows.map((item) => {
        const follow = item.data();
        const link = followLink(follow);
        const date = follow.lastSeenActionDate || follow.lastSeenUpdateDate;
        const body = (
          <>
            <div className="notification-head">
              <span className="notification-label">{follow.label || item.id}</span>
              {follow.kind === "bill" && follow.title && <span className="notification-subject">{follow.title}</span>}
            </div>
            <p className="notification-message">
              {date && <><time dateTime={date.slice(0, 10)}>{formatDate(date, "short")}</time> · </>}
              {follow.lastSeenAction || "No recent activity available."}
            </p>
          </>
        );
        return (
          <li key={item.id}>
            {link ? <Link to={link} className="card notification">{body}</Link> : <div className="card notification">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

const TABS = ["notifications", "bills", "members"];

function TrackingContent({ uid }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab")) ? params.get("tab") : "notifications";

  const follows = useMemo(() => followsCollection(uid), [uid]);
  const notifications = useMemo(() => query(notificationsCollection(uid), orderBy("createdAt", "desc")), [uid]);
  const followState = useTrackingSnapshot(follows);
  const notificationState = useTrackingSnapshot(notifications);
  const docs = followState.snapshot?.docs || [];
  const alerts = notificationState.snapshot?.docs || [];
  const bills = docs.filter((item) => item.data().kind === "bill");
  const members = docs.filter((item) => item.data().kind === "member");
  const unread = alerts.filter((item) => item.data().read === false).length;
  // Bill follows store the bill title; use it for notifications that predate `subject`.
  const billTitles = Object.fromEntries(bills.map((d) => [d.id, d.data().title]));

  const tabs = [
    ["notifications", "Notifications", unread, unread ? `${unread} unread` : null],
    ["bills", "Followed bills", bills.length],
    ["members", "Followed members", members.length],
  ];

  let panel;
  if (tab === "notifications") {
    panel = notificationState.loading ? <p className="muted">Loading notifications…</p>
      : notificationState.error ? <p className="error" role="alert">Couldn't load notifications.</p>
      : alerts.length ? (
        <ul className="card-list tracking-list">
          {alerts.map((item) => (
            <Notification item={item} key={item.id} fallbackSubject={billTitles[item.data().followId]} />
          ))}
        </ul>
      ) : <p className="muted">No notifications yet. Updates to what you follow will show up here.</p>;
  } else {
    panel = followState.loading ? <p className="muted">Loading follows…</p>
      : followState.error ? <p className="error" role="alert">Couldn't load follows.</p>
      : tab === "bills"
        ? <FollowList follows={bills} empty={<>You can follow bills from their <Link to="/bills">detail pages</Link>.</>} />
        : <FollowList follows={members} empty={<>You can follow members from their <Link to="/members">profiles</Link>.</>} />;
  }

  return (
    <>
      <div className="tabs tracking-tabs" role="tablist">
        {tabs.map(([key, label, count, countLabel]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`tab${tab === key ? " active" : ""}`}
            onClick={() => setParams(key === "notifications" ? {} : { tab: key }, { replace: true })}
          >
            {label}{" "}
            <span className={`tab-count${key === "notifications" && count ? " tab-count-unread" : ""}`} title={countLabel || undefined}>
              {count}
            </span>
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel">{panel}</div>
    </>
  );
}

export default function TrackingPage() {
  const { user, loading, configured } = useAuth();
  return (
    <>
      <h1 className="sr-only">Tracking</h1>
      {loading ? <p className="muted">Loading…</p>
        : user ? <TrackingContent key={user.uid} uid={user.uid} />
        : <p className="muted tracking-signed-out">
            {configured
              ? <><Link to={loginFor("/tracking")}>Log in</Link> to follow bills and members and see their updates.</>
              : "Tracking is unavailable until Firebase is configured."}
          </p>}
    </>
  );
}
