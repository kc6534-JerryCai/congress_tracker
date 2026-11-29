import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BILL_STATUSES, BILL_TYPES, useApi } from "../api.js";
import BillTile from "../components/BillTile.jsx";

const PAGE_SIZE = 24;

export default function BillsPage() {
  const [params] = useSearchParams();
  return params.get("ids") ? <FixedBills ids={params.get("ids")} /> : <FilteredBills />;
}

/** An exact set of bills (e.g. a Quill search whose conditions the filters below can't express). */
function FixedBills({ ids }) {
  const [, setParams] = useSearchParams();
  const { data, error, loading } = useApi("/bills/batch", { ids });
  const asked = ids.split(",").filter(Boolean).length;
  return (
    <>
      <h1>Recent Bills</h1>
      <div className="fixed-set-banner">
        <span>Showing a specific set of {asked} bill{asked === 1 ? "" : "s"} from a Quill search.</span>
        <button type="button" className="btn-secondary" onClick={() => setParams({})}>Back to all bills</button>
      </div>
      {error && <p className="error">{error.message}</p>}
      {loading && <p className="muted">Loading…</p>}
      {data && !loading && (
        <>
          {data.missing > 0 && <p className="muted small">{data.missing} of these couldn't be loaded from Congress.gov.</p>}
          <ul className="bill-grid">
            {data.bills.map((b) => (
              <li key={`${b.type}${b.number}`}>
                <BillTile bill={b} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function FilteredBills() {
  // Keep filters in the URL so the back button and shared links work.
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const type = params.get("type") || "";
  const status = params.get("status") || "";
  const fromDateTime = params.get("fromDateTime") || "";
  const toDateTime = params.get("toDateTime") || "";
  const page = Number(params.get("page") || 0);
  const [draft, setDraft] = useState(q);

  const { data, error, loading } = useApi("/bills", {
    q,
    type,
    status,
    fromDateTime,
    toDateTime,
    offset: page * PAGE_SIZE,
    limit: PAGE_SIZE,
  });

  const update = (changes) => {
    const next = { q, type, status, fromDateTime, toDateTime, page: 0, ...changes };
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)));
  };

  const hasFilters = Boolean(q || type || status || fromDateTime || toDateTime);
  const totalPages = data ? Math.ceil(data.count / PAGE_SIZE) : 0;

  return (
    <>
      <h1>Recent Bills</h1>
      <p className="muted">119th Congress, sorted by most recently updated.</p>

      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          update({ q: draft.trim() });
        }}
      >
        <input
          type="search"
          placeholder="Search bill titles…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <select value={type} onChange={(e) => update({ type: e.target.value })} aria-label="Bill type">
          <option value="">All types</option>
          {Object.entries(BILL_TYPES).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <select value={status} onChange={(e) => update({ status: e.target.value })} aria-label="Bill status">
          <option value="">All statuses</option>
          {BILL_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <label className="filter-date">
          <span className="muted small">Updated from</span>
          <input
            type="date"
            value={fromDateTime}
            max={toDateTime || undefined}
            onChange={(e) => update({ fromDateTime: e.target.value })}
          />
        </label>
        <label className="filter-date">
          <span className="muted small">to</span>
          <input
            type="date"
            value={toDateTime}
            min={fromDateTime || undefined}
            onChange={(e) => update({ toDateTime: e.target.value })}
          />
        </label>
        <button type="submit">Search</button>
        {hasFilters && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setDraft("");
              setParams({});
            }}
          >
            Clear
          </button>
        )}
      </form>

      {data?.note && <p className="muted small">{data.note}</p>}
      {error && <p className="error">{error.message}</p>}
      {loading && <p className="muted">Loading…</p>}

      {data && !loading && (
        <>
          <p className="muted small">{data.count.toLocaleString()} results</p>
          <ul className="bill-grid">
            {data.bills.map((b) => (
              <li key={`${b.type}${b.number}`}>
                <BillTile bill={b} />
              </li>
            ))}
          </ul>
          {data.bills.length === 0 && <p className="muted">No bills match.</p>}

          {totalPages > 1 && (
            <div className="pager">
              <button disabled={page === 0} onClick={() => update({ page: page - 1 })}>← Prev</button>
              <span className="muted small">Page {page + 1} of {totalPages.toLocaleString()}</span>
              <button disabled={page + 1 >= totalPages} onClick={() => update({ page: page + 1 })}>Next →</button>
            </div>
          )}
        </>
      )}
    </>
  );
}
