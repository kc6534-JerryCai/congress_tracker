import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useApi } from "../api.js";

const STATUS_COLORS = {
  Introduced: "#64748b",
  "In Committee": "#2b5ca6",
  "Passed House": "#0284c7",
  "Passed Senate": "#7c3aed",
  "Passed Both": "#0d9488",
  "To President": "#d97706",
  "Became Law": "#16a34a",
};

export default function StatsPage() {
  const { data, error, loading } = useApi("/stats/bills");

  if (loading) return <p className="muted">Loading legislative statistics…</p>;
  if (error) return <p className="error">{error.message}</p>;

  const monthData = Object.entries(data.byMonth || {}).map(([month, count]) => ({ month, count }));
  const statusData = Object.entries(data.byStatus || {}).map(([status, count]) => ({ status, count }));
  const policyData = Object.entries(data.byPolicyArea || {}).map(([area, count]) => ({ area, count }));
  const typeData = Object.entries(data.byType || {}).map(([type, count]) => ({ type, count }));

  return (
    <>
      <h1>Legislative Statistics</h1>
      <p className="muted">
        Overview of the {data.total?.toLocaleString() || 0} most recently updated bills in the 119th Congress.
      </p>

      <dl className="facts">
        <div>
          <dt>Bills analyzed</dt>
          <dd>{data.total?.toLocaleString() || 0}</dd>
        </div>
        <div>
          <dt>Months spanned</dt>
          <dd>{monthData.length}</dd>
        </div>
        <div>
          <dt>Policy areas sampled</dt>
          <dd>{policyData.length}</dd>
        </div>
        <div>
          <dt>Bill types</dt>
          <dd>{typeData.length}</dd>
        </div>
      </dl>

      <div className="charts-grid">
        <section className="chart-card chart-wide">
          <h2>New bills introduced per month</h2>
          <p className="muted small">Grouped by introduction date across the sampled bills.</p>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={monthData} margin={{ top: 10, right: 20, left: 0, bottom: 8 }}>
                <defs>
                  <linearGradient id="billMonthFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1f4e8c" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#1f4e8c" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e1e5ea" />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="count"
                  name="Bills"
                  stroke="#1f4e8c"
                  strokeWidth={2}
                  fill="url(#billMonthFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="chart-card">
          <h2>Bills by legislative status</h2>
          <p className="muted small">Classified from each bill&apos;s latest action text.</p>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={statusData} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e1e5ea" />
                <XAxis dataKey="status" tick={{ fontSize: 11, fill: "#5d6b7c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                <Tooltip />
                <Bar dataKey="count" name="Bills" radius={[4, 4, 0, 0]}>
                  {statusData.map((entry) => (
                    <Cell key={entry.status} fill={STATUS_COLORS[entry.status] || "#1f4e8c"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="chart-card">
          <h2>Bills by policy area</h2>
          <p className="muted small">Top policy areas from the 40 most recently updated bills.</p>
          {policyData.length === 0 ? (
            <p className="muted small">No policy area data available yet.</p>
          ) : (
            <div className="chart-box">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart
                  data={policyData}
                  layout="vertical"
                  margin={{ top: 8, right: 20, left: 16, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e1e5ea" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: "#5d6b7c" }} />
                  <YAxis
                    type="category"
                    dataKey="area"
                    width={150}
                    tick={{ fontSize: 11, fill: "#5d6b7c" }}
                  />
                  <Tooltip />
                  <Bar dataKey="count" name="Bills" fill="#2b5ca6" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
