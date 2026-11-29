// Shared look for the Recharts charts: light blue, soft gradients, quiet axes and grid.
import { BILL_STATUSES } from "./api.js";

export const BLUE = {
  line: "#3b8fd9", // strokes and dots
  top: "#5aaaf0", // bar gradient, strong end
  bottom: "#b3d9fa", // bar gradient, soft end
};

/** A vertical (or horizontal) light-blue gradient to put inside a chart's <defs>. */
export function BlueGradient({ id, horizontal = false }) {
  return (
    <linearGradient id={id} x1="0" y1={horizontal ? "0" : "1"} x2={horizontal ? "1" : "0"} y2="0">
      <stop offset="0%" stopColor={BLUE.bottom} />
      <stop offset="100%" stopColor={BLUE.top} />
    </linearGradient>
  );
}

/** { status: count } -> [{ status, count }] in process order. */
export function statusSeries(byStatus = {}) {
  return BILL_STATUSES.filter((s) => byStatus[s]).map((status) => ({ status, count: byStatus[status] }));
}

export const axisProps = {
  tick: { fontSize: 12, fill: "#5d6b7c" },
  tickLine: false,
  axisLine: { stroke: "#c9d0d8" },
};

export const gridProps = { stroke: "#eceff2", vertical: false };

export const tooltipProps = {
  cursor: { fill: "rgba(59, 143, 217, 0.07)", stroke: "#c9d0d8" },
  contentStyle: { borderRadius: 0, border: "1px solid #e1e5ea", fontSize: 13, padding: "6px 10px" },
  labelStyle: { color: "#1c2430", fontWeight: 600, marginBottom: 2 },
  itemStyle: { color: "#1c2430", padding: 0 },
};
