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
import { CHART_INK, STATUS_COLORS, axisProps, gridProps, statusSeries, tooltipProps } from "../chartTheme.js";

export default function StatsPage() {
  const { data, error, loading } = useApi("/stats/bills");

  if (loading) return <p className="muted">Loading legislative statistics…</p>;
  if (error) return <p className="error">{error.message}</p>;

  const monthData = Object.entries(data.byMonth || {}).map(([month, count]) => ({ month, count }));
  const statusData = statusSeries(data.byStatus);
  const policyData = Object.entries(data.byPolicyArea || {}).map(([area, count]) => ({ area, count }));
  const typeData = Object.entries(data.byType || {}).map(([type, count]) => ({ type, count }));

  return (
    <>
      <h1>Legislative Statistics</h1>
      <p className="muted">
        Overview of the {data.total?.toLocaleString() || 0} most recently updated bills in the 119th Congress.
      </p>

      <dl className="facts facts-square">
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
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="month" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} axisLine={false} width={36} />
                <Tooltip {...tooltipProps} cursor={{ stroke: "#c9d0d8" }} />
                <Area
                  type="linear"
                  dataKey="count"
                  name="Bills"
                  stroke={CHART_INK}
                  strokeWidth={2}
                  fill={CHART_INK}
                  fillOpacity={0.08}
                  activeDot={{ r: 4, fill: CHART_INK, stroke: "#fff", strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="chart-card">
          <h2>Bills by legislative status</h2>
          <p className="muted small">Classified from each bill&apos;s latest action text, in process order.</p>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={statusData} margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="status" {...axisProps} interval={0} />
                <YAxis allowDecimals={false} {...axisProps} axisLine={false} width={36} />
                <Tooltip {...tooltipProps} />
                <Bar dataKey="count" name="Bills" maxBarSize={56}>
                  {statusData.map((entry) => (
                    <Cell key={entry.status} fill={STATUS_COLORS[entry.status] || CHART_INK} />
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
              <ResponsiveContainer width="100%" height={Math.max(220, policyData.length * 30 + 30)}>
                <BarChart
                  data={policyData}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 8, bottom: 8 }}
                >
                  <CartesianGrid {...gridProps} vertical horizontal={false} />
                  <XAxis type="number" allowDecimals={false} {...axisProps} />
                  <YAxis type="category" dataKey="area" width={190} {...axisProps} axisLine={false} />
                  <Tooltip {...tooltipProps} />
                  <Bar dataKey="count" name="Bills" fill={CHART_INK} barSize={16} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
