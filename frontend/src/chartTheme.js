// Shared look for the Recharts charts: one navy hue (the site accent), quiet axes and grid.
import { BILL_STATUSES } from "./api.js";

export const CHART_INK = "#1f4e8c";

// Statuses are stages of one process, so they get one hue, light (early) -> dark (law).
const STATUS_RAMP = ["#9fb3cf", "#7f9bc2", "#6083b3", "#4469a0", "#2d528a", "#1f4372", "#132c50"];
export const STATUS_COLORS = Object.fromEntries(BILL_STATUSES.map((s, i) => [s, STATUS_RAMP[i]]));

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
  cursor: { fill: "rgba(31, 78, 140, 0.06)", stroke: "#c9d0d8" },
  contentStyle: { borderRadius: 0, border: "1px solid #e1e5ea", fontSize: 13, padding: "6px 10px" },
  labelStyle: { color: "#1c2430", fontWeight: 600, marginBottom: 2 },
  itemStyle: { color: "#1c2430", padding: 0 },
};
