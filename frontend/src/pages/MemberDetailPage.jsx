import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BILL_TYPES, billLabel, formatDate, useApi } from "../api.js";
import FollowButton from "../components/FollowButton.jsx";

const STATUS_COLORS = {
  Introduced: "#64748b",
  "In Committee": "#2b5ca6",
  "Passed House": "#0284c7",
  "Passed Senate": "#7c3aed",
  "Passed Both": "#0d9488",
  "To President": "#d97706",
  "Became Law": "#16a34a",
};

function BillCardList({ bills, emptyMessage }) {
  if (!bills || bills.length === 0) {
    return <p className="muted">{emptyMessage}</p>;
  }
  return (
    <ul className="card-list">
      {bills.map((b) => (
        <li key={`${b.congress}${b.type}${b.number}`} className="card">
          <Link to={`/bills/${b.congress}/${b.type}/${b.number}`} className="card-link">
            <div className="card-head">
              <div className="card-badges">
                <span className="badge">{billLabel(b)}</span>
                {b.status && (
                  <span className={`status-pill status-${b.status.toLowerCase().replace(/\s+/g, "-")}`}>
                    {b.status}
                  </span>
                )}
              </div>
              <span className="muted small">
                {b.congress}th · Introduced {b.introducedDate || "—"}
              </span>
            </div>
            <h3>{b.title}</h3>
            {b.latestAction?.text && (
              <p className="muted small">
                {b.latestAction.actionDate ? `${b.latestAction.actionDate}: ` : ""}
                {b.latestAction.text}
              </p>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function VotesSection({ bioguideId }) {
  const { data, error, loading } = useApi(`/members/${bioguideId}/votes`, { limit: 15 });

  if (loading) return <p className="muted">Loading voting records…</p>;
  if (error) return <p className="error">{error.message}</p>;
  if (!data?.supported) {
    return (
      <div className="chart-card">
        <p className="muted">{data?.note || "Voting records are not available for this chamber via Congress.gov API v3."}</p>
        <p className="small muted">
          Senate roll-call votes are published on{" "}
          <a href="https://www.senate.gov/legislative/votes_new.htm" target="_blank" rel="noreferrer">
            senate.gov ↗
          </a>
          .
        </p>
      </div>
    );
  }
  if (!data.votes?.length) {
    return <p className="muted">{data.note || "No recent House roll-call votes found."}</p>;
  }

  return (
    <>
      <p className="muted small">
        Showing {data.votes.length} recent House roll-call votes ({data.congress}th Congress, Session {data.session}).
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Roll #</th>
              <th>Date</th>
              <th>Question</th>
              <th>Bill</th>
              <th>Position</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {data.votes.map((v) => {
              const posClass = (v.position || "").toLowerCase().replace(/\s+/g, "-");
              return (
                <tr key={`${v.session}-${v.rollNumber}`}>
                  <td className="nowrap">#{v.rollNumber}</td>
                  <td className="nowrap muted">{formatDate(v.date, "short") || v.date || "—"}</td>
                  <td>{v.question}</td>
                  <td className="nowrap">
                    {BILL_TYPES[v.legislationType] && v.legislationNumber ? (
                      <Link to={`/bills/${v.congress}/${v.legislationType}/${v.legislationNumber}`}>
                        {billLabel({ type: v.legislationType, number: v.legislationNumber })}
                      </Link>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="nowrap">
                    <span className={`vote-pill vote-${posClass}`}>{v.position}</span>
                  </td>
                  <td className="muted small">{v.result || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function MemberDetailPage() {
  const { bioguideId } = useParams();
  const { data: m, error, loading } = useApi(`/members/${bioguideId}`);
  const { data: statsData } = useApi(`/members/${bioguideId}/stats`);
  const [tab, setTab] = useState("sponsored");

  if (loading) return <p className="muted">Loading…</p>;
  if (error) return <p className="error">{error.message}</p>;

  const current = m.terms[m.terms.length - 1];
  const chartData = Object.entries(statsData?.sponsoredByStatus || {}).map(([status, count]) => ({
    status,
    count,
  }));

  return (
    <>
      <Link to="/members" className="back">← Back to members</Link>
      <div className="profile">
        {m.imageUrl && <img src={m.imageUrl} alt={m.name} />}
        <div>
          <h1>{m.name}</h1>
          <p>
            {m.party} · {m.state}
            {m.district ? `, District ${m.district}` : ""}
            {current ? ` · ${current.chamber}` : ""}
          </p>
          {m.website && (
            <a href={m.website} target="_blank" rel="noreferrer">Official website ↗</a>
          )}
          <div className="follow-action">
            <FollowButton
              id={`member-${m.bioguideId}`}
              follow={{
                kind: "member",
                bioguideId: m.bioguideId,
                label: m.name || m.bioguideId,
                title: m.name || "",
                ...m.trackingActivity,
              }}
            />
          </div>
        </div>
      </div>

      <dl className="facts">
        <div><dt>Sponsored</dt><dd>{m.sponsoredCount}</dd></div>
        <div><dt>Cosponsored</dt><dd>{m.cosponsoredCount}</dd></div>
        <div><dt>Born</dt><dd>{m.birthYear || "—"}</dd></div>
        <div><dt>Terms</dt><dd>{m.terms.length}</dd></div>
      </dl>

      {chartData.length > 0 && (
        <section className="chart-card">
          <h2>Sponsored bills by status</h2>
          <p className="muted small">
            Status breakdown across up to 250 recently sponsored bills, classified from each bill&apos;s latest action.
          </p>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e1e5ea" />
                <XAxis dataKey="status" tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                <Tooltip />
                <Bar dataKey="count" name="Bills" radius={[4, 4, 0, 0]}>
                  {chartData.map((entry) => (
                    <Cell key={entry.status} fill={STATUS_COLORS[entry.status] || "#1f4e8c"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <div className="tabs member-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "sponsored"}
          className={`tab${tab === "sponsored" ? " active" : ""}`}
          onClick={() => setTab("sponsored")}
        >
          Sponsored bills <span className="tab-count">{m.sponsoredBills?.length || 0}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "cosponsored"}
          className={`tab${tab === "cosponsored" ? " active" : ""}`}
          onClick={() => setTab("cosponsored")}
        >
          Cosponsored bills <span className="tab-count">{m.cosponsoredBills?.length || 0}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "votes"}
          className={`tab${tab === "votes" ? " active" : ""}`}
          onClick={() => setTab("votes")}
        >
          Voting records
        </button>
      </div>

      <section className="tab-panel" role="tabpanel">
        {tab === "sponsored" && (
          <BillCardList bills={m.sponsoredBills} emptyMessage="No sponsored bills." />
        )}
        {tab === "cosponsored" && (
          <BillCardList bills={m.cosponsoredBills} emptyMessage="No cosponsored bills." />
        )}
        {tab === "votes" && <VotesSection bioguideId={bioguideId} />}
      </section>
    </>
  );
}
