"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Target } from "feather-icons-react";
import { Modal } from "react-bootstrap";
import { getDeliveryRateMonthly, getDeliveryRateReport } from "@/services/analyticsService";
import { AnalyticsCsvButton, AnalyticsLoadingState, AnalyticsMetricCard, AnalyticsSection } from "./AnalyticsReportUI";
import { downloadReportCsv, formatReportNumber, readAnalyticsValue as read } from "@/utils/analyticsReportUtils";
import styles from "./DCARReport.module.scss";

/**
 * OPS KPI · Delivery Rate tab.
 *
 * The page's date filter picks the time columns (there is no separate date control here):
 *  - Range within one month: Today · Week · Month as of the end date,
 *    dbo.spOpsDeliveryRate via /api/Analytics/GetDeliveryRateReport
 *  - Range across months: one column per month in the range (the latest 12),
 *    dbo.spOpsDeliveryRateMonthly via /api/Analytics/GetDeliveryRateMonthly
 * Rows are DC totals (Level "DC"), staff mapped to a DC (Level "STAFF", credited
 * with that DC's figures), riders at a DC (Level "RIDER"), and:
 *  - VENDOR:  one row per vendor per destination DC (ItemCode/ItemName = DC, ItemGroup = region)
 *  - AGENT:   one row per sales agent per vendor they brought in (Item = vendor)
 *  - MANAGER: one row per sales manager per sales agent (Item = agent)
 * Every period counts what happened in that period: orders received / assigned /
 * created in it, and orders delivered in it. The delivery rate (Delivered ÷ All
 * orders) is calculated here.
 *
 * Lists: DC Operators, Riders, Package
 * Handlers, Vendors, Sales Agents, Sales Managers and All users. Clicking a person
 * opens a card with their figures (and a monthly chart), broken down by DC, region,
 * vendor or agent.
 */

const PERIOD_COLUMNS = [["Today", "Today"], ["Week", "This week"], ["Month", "This month"]];
const RANGE_KEY = "Range"; // monthly mode: the whole selected range
const MAX_MONTHS = 12;      // months shown at once; a longer date range keeps the latest 12
// The list dropdown. `kind` is "dc" for DC staff and riders, or vendor / agent / manager.
// `optional` lists are only offered when they have rows (no sales agent data is returned today).
const VIEWS = [
  { key: "users", label: "All users", noun: "User", search: "user or DC", match: () => true },
  { key: "operators", label: "DC Operators", noun: "DC operator", search: "DC operator or DC", match: (p) => p.kind === "dc" && p.isDCOperator },
  { key: "riders", label: "Riders", noun: "Rider", search: "rider or DC", match: (p) => p.kind === "dc" && p.isRider },
  { key: "handlers", label: "Package Handlers", noun: "Package handler", search: "package handler or DC", match: (p) => p.kind === "dc" && p.isPackageHandler },
  { key: "vendors", label: "Vendors", noun: "Vendor", search: "vendor, DC or region", match: (p) => p.kind === "vendor" },
  { key: "agents", label: "Sales Agents", noun: "Sales agent", search: "sales agent or vendor", match: (p) => p.kind === "agent", optional: true },
  { key: "managers", label: "Sales Managers", noun: "Sales manager", search: "sales manager or agent", match: (p) => p.kind === "manager", optional: true },
];
// Lists where no two rows share an order, so their total is the plain sum of the rows.
const SUMMED_VIEWS = new Set(["riders", "vendors", "agents", "managers"]);
const VIEW_NOTES = {
  operators: "DC operators are credited with the figures of every DC they are mapped to; their row adds those DCs together. All orders: orders received at the DC.",
  riders: "All orders: orders put on the rider's manifest.",
  handlers: "Package handlers are credited with the figures of the DC they are mapped to, so everyone at one DC shows the same figures. All orders: orders received at the DC.",
  vendors: "All orders: orders the vendor created, counted at their destination DC.",
  agents: "All orders: orders created by the vendors the sales agent brought in.",
  managers: "All orders: orders created by the vendors of the sales manager's agents.",
  users: "Each row uses its role's measure. DC staff: orders received at their DCs. Riders: orders on their manifest. Vendors, sales agents and sales managers: orders created.",
};
const BUSINESS_LEVELS = { VENDOR: "vendor", AGENT: "agent", MANAGER: "manager" };
const BUSINESS_ROLES = { vendor: "Vendor", agent: "Sales Agent", manager: "Sales Manager" };
const SMALL_MIN_ORDERS = 5; // in a vendor's card, DCs with fewer orders share one "small" line
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** What a person's row is made of: their DCs (DC staff, riders) or their breakdown items. */
const partsOf = (person) => (person.kind === "dc" ? person.dcs : person.parts);
const partCountLabel = (person) => {
  if (person.kind === "vendor") return plural(person.parts.length, "DC");
  if (person.kind === "agent") return plural(person.parts.length, "vendor");
  if (person.kind === "manager") return plural(person.parts.length, "agent");
  return person.mappedDCCount > person.dcs.length
    ? `${person.dcs.length} of ${person.mappedDCCount} mapped DCs in this filter`
    : plural(person.dcs.length, "DC");
};

const toCount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
const isTrue = (value) => value === true || value === 1 || String(value).toLowerCase() === "true" || value === "1";
const rateOf = (delivered, all) => (all > 0 ? (delivered / all) * 100 : null);
const formatRate = (value) => (value == null ? "—" : `${value.toFixed(1)}%`);
const rateTone = (value) => (value == null ? "" : value < 40 ? styles.danger : value < 70 ? styles.watch : styles.good);
const formatDay = (value) => {
  if (!value) return null;
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};
const byName = (a, b) => (a.name || "").localeCompare(b.name || "");

/* ---------- Metric keys: every row carries All<key> and Delivered<key> ---------- */
const metricNames = (keys) => keys.flatMap((key) => [`All${key}`, `Delivered${key}`]);
const sumMetrics = (rows, keys) => Object.fromEntries(metricNames(keys).map((name) => [name, rows.reduce((total, row) => total + (row?.[name] || 0), 0)]));
const hasActivity = (row, keys) => metricNames(keys).some((name) => row[name] > 0);

/* ---------- Months from the date filter ---------- */
const parseDay = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
};
const monthKey = (y, m) => `M${y}${String(m).padStart(2, "0")}`;
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();

const MONTH_SHORT = Array.from({ length: 12 }, (_, index) => new Date(2000, index, 1).toLocaleDateString("en-GB", { month: "short" }));
const keyToMonth = (key) => ({ y: Number(key.slice(1, 5)), m: Number(key.slice(5)) });
const monthIndex = ({ y, m }) => y * 12 + (m - 1);
const fromIndex = (index) => ({ y: Math.floor(index / 12), m: (index % 12) + 1 });
const monthLabel = (key) => {
  const { y, m } = keyToMonth(key);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
};
/**
 * Months covered by the page's date filter, oldest first (the latest MAX_MONTHS).
 * One month or less means the Today · Week · Month view.
 */
const monthsInRange = (startDate, endDate) => {
  const from = parseDay(startDate);
  const to = parseDay(endDate);
  if (!from || !to) return { keys: [], capped: false };
  const first = monthIndex(from);
  const last = monthIndex(to);
  if (first > last) return { keys: [], capped: false };
  const begin = Math.max(first, last - MAX_MONTHS + 1);
  const keys = Array.from({ length: last - begin + 1 }, (_, index) => {
    const { y, m } = fromIndex(begin + index);
    return monthKey(y, m);
  });
  return { keys, capped: begin > first };
};
/** One column per month; a month the range only partly covers says which days. */
const rangeColumns = (keys, startDate, endDate) => {
  const from = parseDay(startDate);
  const to = parseDay(endDate);
  return keys.map((key, index) => {
    const { y, m } = keyToMonth(key);
    const days = daysInMonth(y, m);
    const firstDay = index === 0 && from && from.y === y && from.m === m ? from.d : 1;
    const lastDay = index === keys.length - 1 && to ? Math.min(to.d, days) : days;
    return [key, monthLabel(key), firstDay > 1 || lastDay < days ? `${firstDay}–${lastDay} ${MONTH_SHORT[m - 1]}` : ""];
  });
};

/* ---------- Rows ---------- */
const normalizeBase = (row) => {
  const roleName = String(read(row, "RoleName", "")).trim();
  return {
    level: String(read(row, "Level", "")).trim().toUpperCase(),
    dcCode: String(read(row, "DCCode", "")).trim(),
    dcName: String(read(row, "DCName", "")).trim(),
    userCode: String(read(row, "UserCode", "")).trim(),
    userName: String(read(row, "UserName", "")).trim(),
    roleName,
    // Older procedure versions only returned the role name.
    isDCOperator: isTrue(read(row, "IsDCOperator", false)) || /\bDC Operator\b/i.test(roleName),
    mappedDCCount: read(row, "MappedDCCount", null) == null ? null : toCount(read(row, "MappedDCCount", 0)),
    // Vendor / agent / manager rows: what the row is broken down by.
    itemCode: String(read(row, "ItemCode", "")).trim(),
    itemName: String(read(row, "ItemName", "")).trim(),
    itemGroup: String(read(row, "ItemGroup", "") || read(row, "Region", "")).trim(),
  };
};

const normalizePeriodRow = (row) => ({
  ...normalizeBase(row),
  reportDate: read(row, "ReportDate", null),
  weekStart: read(row, "WeekStart", null),
  monthStart: read(row, "MonthStart", null),
  ...Object.fromEntries(metricNames(PERIOD_COLUMNS.map(([key]) => key)).map((name) => [name, toCount(read(row, name, 0))])),
});

/** Monthly rows arrive one per DC/rider per month; turn them into one row with a column per month. */
const pivotMonthly = (rawRows, monthKeys) => {
  const wanted = new Set(monthKeys);
  const keys = [...monthKeys, RANGE_KEY];
  const merged = new Map();
  rawRows.forEach((raw) => {
    const base = normalizeBase(raw);
    if (base.level === "STAFF") {
      merged.set(`STAFF|${base.dcCode}|${base.userCode}`, { ...base, ...sumMetrics([], keys) });
      return;
    }
    const id = `${base.level}|${base.dcCode}|${base.userCode}|${base.itemCode}`;
    if (!merged.has(id)) merged.set(id, { ...base, ...sumMetrics([], keys) });
    const target = merged.get(id);
    const day = parseDay(read(raw, "MonthStart", null));
    const key = day ? monthKey(day.y, day.m) : null;
    if (!key || !wanted.has(key)) return;
    const all = toCount(read(raw, "AllOrders", 0));
    const delivered = toCount(read(raw, "Delivered", 0));
    target[`All${key}`] += all;
    target[`Delivered${key}`] += delivered;
    target[`All${RANGE_KEY}`] += all;
    target[`Delivered${RANGE_KEY}`] += delivered;
  });
  return [...merged.values()];
};

/** Builds DCs (with their riders) and people (with the DCs they are mapped to). */
const buildModel = (rows, keys, rankKey) => {
  const dcs = new Map();
  const ensureDC = (row) => {
    if (!dcs.has(row.dcCode)) dcs.set(row.dcCode, { code: row.dcCode, name: row.dcName || row.dcCode, row: null, riders: [], staff: [] });
    const dc = dcs.get(row.dcCode);
    if ((!dc.name || dc.name === dc.code) && row.dcName) dc.name = row.dcName;
    return dc;
  };
  rows.forEach((row) => {
    if (BUSINESS_LEVELS[row.level] || !row.dcCode) return;
    const dc = ensureDC(row);
    if (row.level === "DC") dc.row = row;
    else if (row.level === "RIDER") dc.riders.push(row);
    else if (row.level === "STAFF") dc.staff.push(row);
  });
  dcs.forEach((dc) => {
    if (!dc.row) dc.row = sumMetrics(dc.riders, keys);
    dc.riders.sort((a, b) => b[`Delivered${rankKey}`] - a[`Delivered${rankKey}`] || a.userName.localeCompare(b.userName));
  });

  const people = new Map();
  const addPerson = (row, kind, metrics) => {
    const key = row.userCode || `${kind}:${row.userName}`;
    if (!people.has(key)) {
      people.set(key, { key, kind: "dc", code: row.userCode, name: row.userName || row.userCode, roles: new Set(), isDCOperator: false, isRider: false, isPackageHandler: false, mappedDCCount: null, dcs: [], parts: [] });
    }
    const person = people.get(key);
    if (row.mappedDCCount != null) person.mappedDCCount = Math.max(person.mappedDCCount || 0, row.mappedDCCount);
    (row.roleName ? row.roleName.split(",") : []).map((role) => role.trim()).filter(Boolean).forEach((role) => person.roles.add(role));
    if (kind === "rider") { person.isRider = true; person.roles.add("Rider"); }
    if (row.isDCOperator) person.isDCOperator = true;
    if (!person.dcs.some((dc) => dc.code === row.dcCode && dc.kind === kind)) {
      person.dcs.push({ code: row.dcCode, name: dcs.get(row.dcCode).name, kind, metrics });
    }
  };
  dcs.forEach((dc) => {
    dc.staff.forEach((row) => addPerson(row, "staff", dc.row));
    dc.riders.forEach((row) => addPerson(row, "rider", row));
  });
  // Vendors, sales agents and sales managers: one person per code, one part per row item.
  rows.forEach((row) => {
    const kind = BUSINESS_LEVELS[row.level];
    if (!kind) return;
    const key = `${kind}:${row.userCode || row.userName}`;
    if (!people.has(key)) {
      people.set(key, { key, kind, code: row.userCode, name: row.userName || row.userCode, roles: new Set([BUSINESS_ROLES[kind]]), isDCOperator: false, isRider: false, isPackageHandler: false, mappedDCCount: null, dcs: [], parts: [] });
    }
    const person = people.get(key);
    const code = row.itemCode || row.dcCode;
    const existing = person.parts.find((part) => part.code === code);
    if (existing) {
      metricNames(keys).forEach((name) => { existing.metrics[name] += row[name] || 0; });
      return;
    }
    person.parts.push({ code, name: row.itemName || row.dcName || code, group: row.itemGroup, metrics: sumMetrics([row], keys) });
  });
  people.forEach((person) => {
    partsOf(person).sort(byName);
    person.totals = sumMetrics(partsOf(person).map((part) => part.metrics), keys);
    person.roleLabel = [...person.roles].join(", ") || "User";
    if (person.kind !== "dc") return;
    person.isPackageHandler = [...person.roles].some((role) => /package handler/i.test(role));
    // Older procedure versions do not send MappedDCCount; fall back to the DCs in this report.
    if (person.mappedDCCount == null) person.mappedDCCount = new Set(person.dcs.map((dc) => dc.code)).size;  });
  return { dcs, people: [...people.values()] };
};

const sortValue = (item, key) => {
  if (key === "Name") return (item.name || "").toLowerCase();
  if (key.startsWith("Rate")) {
    const column = key.slice(4);
    return rateOf(item.totals[`Delivered${column}`], item.totals[`All${column}`]);
  }
  return item.totals[key] ?? null;
};

/* ---------- Sample data (layout preview only, clearly labelled on screen) ---------- */
const sample = (Level, DCCode, DCName, UserCode, UserName, RoleName, IsDCOperator, MappedDCCount, counts) => {
  const [AllToday, DeliveredToday, AllWeek, DeliveredWeek, AllMonth, DeliveredMonth] = counts;
  return { Level, DCCode, DCName, UserCode, UserName, RoleName, IsDCOperator, MappedDCCount, AllToday, DeliveredToday, AllWeek, DeliveredWeek, AllMonth, DeliveredMonth };
};
const sampleItem = (Level, UserCode, UserName, ItemCode, ItemName, ItemGroup, counts) => ({
  ...sample(Level, Level === "VENDOR" ? ItemCode : "", Level === "VENDOR" ? ItemName : "", UserCode, UserName, BUSINESS_ROLES[BUSINESS_LEVELS[Level]], 0, null, counts),
  ItemCode, ItemName, ItemGroup,
});
const UA = [30, 25, 180, 160, 700, 610];
const UD = [8, 3, 40, 22, 150, 95];
const UF = [14, 9, 70, 52, 260, 205];
const SAMPLE_ROWS = [
  sample("DC", "DC-UA", "KCS CS Station", "", "", "", 0, null, UA),
  sample("DC", "DC-UD", "Awasi CS Station", "", "", "", 0, null, UD),
  sample("DC", "DC-UF", "Sample Nakuru Station", "", "", "", 0, null, UF),
  sample("STAFF", "DC-UA", "KCS CS Station", "U-SAMPLE-1", "Sample Regional Lead Jane", "DC Operator", 1, 12, UA),
  sample("STAFF", "DC-UD", "Awasi CS Station", "U-SAMPLE-1", "Sample Regional Lead Jane", "DC Operator", 1, 12, UD),
  sample("STAFF", "DC-UF", "Sample Nakuru Station", "U-SAMPLE-2", "Sample Station Operator Mark", "DC Operator", 1, 1, UF),
  sample("STAFF", "DC-UD", "Awasi CS Station", "U-SAMPLE-4", "Sample Station Operator Ann", "DC Operator", 1, 1, UD),
  ...[["DC-UA", "KCS CS Station", UA], ["DC-UD", "Awasi CS Station", UD], ["DC-UF", "Sample Nakuru Station", UF]]
    .map(([code, name, counts]) => sample("STAFF", code, name, "U-SAMPLE-5", "Sample Head Office User", "Administrator, DC Operator", 1, 103, counts)),
  sample("STAFF", "DC-UA", "KCS CS Station", "U-SAMPLE-3", "Sample Package Handler", "Package Handler", 0, 1, UA),
  sample("RIDER", "DC-UA", "KCS CS Station", "R-SAMPLE-1", "Sample Rider A", "Rider", 0, null, [12, 10, 60, 55, 210, 190]),
  sample("RIDER", "DC-UA", "KCS CS Station", "R-SAMPLE-2", "Sample Rider B", "Rider", 0, null, [18, 15, 120, 105, 490, 420]),
  sample("RIDER", "DC-UD", "Awasi CS Station", "R-SAMPLE-3", "Sample Rider C", "Rider", 0, null, UD),
  sample("RIDER", "DC-UF", "Sample Nakuru Station", "R-SAMPLE-4", "Sample Rider D", "Rider", 0, null, UF),
  // Vendor A: 100 orders this month, 40 delivered (5 today, 20 this week), across 5 DCs in 3 regions.
  ...[
    ["DC-UA", "KCS CS Station", "Nairobi", [3, 3, 14, 10, 48, 22]],
    ["DC-UD", "Awasi CS Station", "Nyanza", [1, 1, 8, 5, 30, 10]],
    ["DC-UF", "Sample Nakuru Station", "Rift Valley", [1, 1, 6, 4, 18, 7]],
    ["DC-UG", "Sample Eldoret Station", "Rift Valley", [0, 0, 1, 1, 3, 1]],
    ["DC-UH", "Sample Kitale Station", "Rift Valley", [0, 0, 0, 0, 1, 0]],
  ].map(([code, name, region, counts]) => sampleItem("VENDOR", "V-SAMPLE-A", "Sample Vendor A", code, name, region, counts)),
  sampleItem("VENDOR", "V-SAMPLE-B", "Sample Vendor B", "DC-UA", "KCS CS Station", "Nairobi", [10, 8, 50, 41, 190, 160]),
  sampleItem("VENDOR", "V-SAMPLE-B", "Sample Vendor B", "DC-UF", "Sample Nakuru Station", "Rift Valley", [2, 1, 9, 6, 35, 24]),
  // Nothing created today but one delivered: Today shows "—" (no orders in the period).
  sampleItem("VENDOR", "V-SAMPLE-C", "Sample Vendor C", "DC-UD", "Awasi CS Station", "Nyanza", [0, 1, 4, 4, 20, 9]),
  sampleItem("AGENT", "U-SAMPLE-6", "Sample Sales Agent Peter", "V-SAMPLE-A", "Sample Vendor A", "", [5, 5, 29, 20, 100, 40]),
  sampleItem("AGENT", "U-SAMPLE-6", "Sample Sales Agent Peter", "V-SAMPLE-C", "Sample Vendor C", "", [0, 1, 4, 4, 20, 9]),
  sampleItem("AGENT", "U-SAMPLE-7", "Sample Sales Agent Grace", "V-SAMPLE-B", "Sample Vendor B", "", [12, 9, 59, 47, 225, 184]),
  sampleItem("MANAGER", "U-SAMPLE-8", "Sample Sales Manager Ruth", "U-SAMPLE-6", "Sample Sales Agent Peter", "", [5, 6, 33, 24, 120, 49]),
  sampleItem("MANAGER", "U-SAMPLE-8", "Sample Sales Manager Ruth", "U-SAMPLE-7", "Sample Sales Agent Grace", "", [12, 9, 59, 47, 225, 184]),
];
/** Turns the period sample into monthly rows with made-up but steady month-to-month variation. */
const sampleMonthlyRows = (monthKeys) => SAMPLE_ROWS.flatMap((row) => {
  if (row.Level === "STAFF") return [row];
  return monthKeys.map((key, index) => {
    const swing = [0.86, 0.94, 1.0, 0.9, 1.06, 0.97, 1.03, 0.92, 1.08, 0.95, 1.01, 0.89][index % 12];
    const all = Math.round(row.AllMonth * (0.8 + index * 0.04));
    return { ...row, MonthStart: `${key.slice(1, 5)}-${key.slice(5)}-01`, AllOrders: all, Delivered: Math.min(all, Math.round(all * (row.DeliveredMonth / row.AllMonth) * swing)) };
  });
});

/* ---------- Pop-up card pieces ---------- */
/** One column's rate, counts and a progress bar. */
const PeriodSummary = ({ column, row, flagOverHundred }) => {
  const [key, label] = column;
  const all = row[`All${key}`];
  const delivered = row[`Delivered${key}`];
  const rate = rateOf(delivered, all);
  const overHundred = flagOverHundred && rate != null && rate > 100;
  return (
    <div className={styles.periodCard}>
      <span className={styles.periodLabel}>{label}</span>
      <span className={`${styles.periodRate} ${rateTone(rate)}`}>{formatRate(rate)}{overHundred && " ⚠"}</span>
      <div className={styles.bar} aria-hidden="true"><span className={rateTone(rate)} style={{ width: `${Math.min(rate || 0, 100)}%` }} /></div>
      <small>{formatReportNumber(delivered)} delivered of {formatReportNumber(all)} orders</small>
    </div>
  );
};

/**
 * Month-by-month delivery rate: one series, so no legend (the heading names it).
 * Labels only on the latest and best months; every month has a hover tooltip,
 * and the table under the chart carries all values.
 */
const MonthlyRateChart = ({ columns, row }) => {
  const [hover, setHover] = useState(null);
  const points = columns.map(([key, label]) => ({ key, label, all: row[`All${key}`], delivered: row[`Delivered${key}`], rate: rateOf(row[`Delivered${key}`], row[`All${key}`]) }));
  const withRate = points.filter((point) => point.rate != null);
  const latest = [...withRate].pop();
  const best = withRate.reduce((top, point) => (!top || point.rate > top.rate ? point : top), null);
  const labelled = new Set([latest?.key, best?.key].filter(Boolean));
  const scaleMax = Math.max(100, ...withRate.map((point) => point.rate));
  return (
    <div className={styles.chart}>
      <div className={styles.chartPlot}>
        {[0, 50, 100].map((tick) => (
          <div key={tick} className={styles.chartGrid} style={{ bottom: `${(tick / scaleMax) * 100}%` }}><span>{tick}%</span></div>
        ))}
        <div className={styles.chartBars}>
          {points.map((point, index) => (
            <div
              key={point.key}
              className={styles.chartSlot}
              onMouseEnter={() => setHover(index)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(index)}
              onBlur={() => setHover(null)}
              tabIndex={0}
              aria-label={`${point.label}: ${formatRate(point.rate)}, ${formatReportNumber(point.delivered)} delivered of ${formatReportNumber(point.all)} orders`}
            >
              {point.rate != null && (
                <div className={styles.chartColumn} style={{ height: `${(Math.min(point.rate, scaleMax) / scaleMax) * 100}%` }}>
                  {labelled.has(point.key) && <span className={styles.chartValue}>{formatRate(point.rate)}</span>}
                </div>
              )}
              {hover === index && (
                <div className={styles.chartTooltip} role="tooltip">
                  <strong>{point.label}</strong>
                  <span>{formatRate(point.rate)} delivery rate</span>
                  <span>{formatReportNumber(point.delivered)} delivered of {formatReportNumber(point.all)}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.chartAxis}>
        {points.map((point) => <span key={point.key}>{point.label.split(" ")[0]}</span>)}
      </div>
    </div>
  );
};

/** Weakest rate first; rows with no orders go last, bigger rows first among equals. */
const weakestFirst = (key) => (a, b) => {
  const left = rateOf(a.metrics[`Delivered${key}`], a.metrics[`All${key}`]);
  const right = rateOf(b.metrics[`Delivered${key}`], b.metrics[`All${key}`]);
  if (left == null || right == null) return (left == null) - (right == null) || byName(a, b);
  return left - right || b.metrics[`All${key}`] - a.metrics[`All${key}`] || byName(a, b);
};

/**
 * Pop-up breakdown table for vendors (region → DC), sales agents (vendors) and
 * sales managers (agent → vendors). Groups with children open on click. Weakest
 * rate first. With `smallMin`, children with fewer orders share one line.
 */
const BreakdownTable = ({ groups, columns, summaryKey, firstLabel, searchLabel, smallMin = 0, smallLabel = "items" }) => {
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(() => new Set());
  const query = term.trim().toLowerCase();
  const matches = (item) => `${item.name} ${item.code || ""}`.toLowerCase().includes(query);
  const shown = groups
    .map((group) => {
      if (!query || matches(group)) return group;
      const children = (group.children || []).filter(matches);
      return children.length ? { ...group, children } : null;
    })
    .filter(Boolean)
    .sort(weakestFirst(summaryKey));
  const childRows = (children) => {
    const sorted = [...children].sort(weakestFirst(summaryKey));
    if (!smallMin || query) return sorted;
    // A rate on a handful of orders says little, so small ones are grouped.
    const small = sorted.filter((child) => child.metrics[`All${summaryKey}`] < smallMin);
    if (small.length < 2) return sorted;
    return [
      ...sorted.filter((child) => !small.includes(child)),
      {
        key: "__small__",
        name: `Other ${smallLabel} with under ${smallMin} orders (${small.length})`,
        sub: small.map((child) => child.name).join(", "),
        metrics: sumMetrics(small.map((child) => child.metrics), columns.map(([key]) => key).concat(summaryKey)),
      },
    ];
  };
  const toggle = (key) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const cells = (metrics) => columns.map(([key]) => {
    const rate = rateOf(metrics[`Delivered${key}`], metrics[`All${key}`]);
    return (
      <td key={key}>
        <span className={rateTone(rate)}>{formatRate(rate)}{rate != null && rate > 100 && " ⚠"}</span>
        <small>{formatReportNumber(metrics[`Delivered${key}`])} / {formatReportNumber(metrics[`All${key}`])}</small>
      </td>
    );
  });
  const itemCount = groups.reduce((total, group) => total + 1 + (group.children?.length || 0), 0);
  return (
    <div className={styles.breakdown}>
      {itemCount > 6 && (
        <input className="form-control form-control-sm mb-2" aria-label={searchLabel} placeholder={`${searchLabel}…`} value={term} onChange={(event) => setTerm(event.target.value)} />
      )}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{firstLabel}</th>
              {columns.map(([key, label]) => <th key={key} scope="col">{label}<small>Rate · delivered / all</small></th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((group) => {
              const expandable = Boolean(group.children?.length);
              const isOpen = expandable && (Boolean(query) || open.has(group.key));
              return (
                <Fragment key={group.key}>
                  <tr className={expandable ? `${styles.subtotal} ${styles.clickableRow}` : ""} onClick={expandable ? () => toggle(group.key) : undefined}>
                    <th scope="row">
                      {expandable ? (
                        <button type="button" className={styles.personLink} aria-expanded={isOpen} onClick={(event) => { event.stopPropagation(); toggle(group.key); }}>
                          <span aria-hidden="true">{isOpen ? "▼" : "▶"}</span> <strong>{group.name}</strong>
                        </button>
                      ) : <strong>{group.name}</strong>}
                      {group.sub && <small>{group.sub}</small>}
                    </th>
                    {cells(group.metrics)}
                  </tr>
                  {isOpen && childRows(group.children).map((child) => (
                    <tr key={child.key} className={styles.breakdownChild}>
                      <th scope="row">{child.name}{child.sub && <small title={child.sub}>{child.sub}</small>}</th>
                      {cells(child.metrics)}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            {!shown.length && <tr><td colSpan={columns.length + 1}>No matches.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/** Breakdown groups for a vendor, sales agent or sales manager card. */
const breakdownGroups = (person, peopleByKey, keys) => {
  const asItem = (part, sub) => ({ key: part.code, code: part.code, name: part.name, sub, metrics: part.metrics });
  if (person.kind === "vendor") {
    const regions = new Map();
    person.parts.forEach((part) => {
      const region = part.group || "No region";
      if (!regions.has(region)) regions.set(region, []);
      regions.get(region).push(part);
    });
    return [...regions.entries()].map(([region, parts]) => ({
      key: region,
      name: region,
      sub: plural(parts.length, "DC"),
      metrics: sumMetrics(parts.map((part) => part.metrics), keys),
      children: parts.map((part) => asItem(part, part.code)),
    }));
  }
  if (person.kind === "manager") {
    return person.parts.map((part) => {
      const vendors = peopleByKey.get(`agent:${part.code}`)?.parts || [];
      return { ...asItem(part, plural(vendors.length, "vendor")), children: vendors.map((vendor) => asItem(vendor, vendor.code)) };
    });
  }
  return person.parts.map((part) => asItem(part, part.code));
};
const BREAKDOWN_TEXT = {
  vendor: { heading: "By region and destination DC", first: "Region / DC", search: "Search DC or region", small: "DCs" },
  agent: { heading: "By vendor", first: "Vendor", search: "Search vendor" },
  manager: { heading: "By sales agent", first: "Sales agent / vendor", search: "Search agent or vendor" },
};
const CARD_NOTES = {
  vendor: "Vendor figures: orders the vendor created in the period, by destination DC, and orders delivered in the period.",
  agent: "Sales agent figures: orders created in the period by the vendors they brought in, and orders delivered in the period.",
  manager: "Sales manager figures: orders created in the period by their sales agents' vendors, and orders delivered in the period.",
};

/**
 * Pop-up card for one person: their delivery rate per column (Today/Week/Month,
 * or a chart and table per month), then a card per mapped DC.
 */
const PersonDeliveryCard = ({ person, dcs, peopleByKey, showRiders, columns, summary, monthly, onClose }) => {
  if (!person) return null;
  const flagPerson = true;
  const [summaryKey, summaryLabel] = summary;
  const mappedLabel = partCountLabel(person);
  const business = person.kind !== "dc";
  const text = BREAKDOWN_TEXT[person.kind];
  return (
    <Modal show onHide={onClose} size="lg" centered scrollable aria-labelledby="delivery-person-title">
      <Modal.Header closeButton>
        <div>
          <Modal.Title id="delivery-person-title" as="h5" className="mb-1">{person.name}</Modal.Title>
          <small className="text-muted">{person.roleLabel}{person.code ? ` · ${person.code}` : ""} · {mappedLabel}</small>
        </div>
      </Modal.Header>
      <Modal.Body className={styles.modalBody}>
        {monthly ? (
          <>
            <h6 className={styles.modalHeading}>Delivery rate by month</h6>
            <div className={styles.periodGrid}>
              <PeriodSummary column={summary} row={person.totals} flagOverHundred={flagPerson} />
            </div>
            <MonthlyRateChart columns={columns} row={person.totals} />
            <div className={`${styles.tableWrap} mb-4`}>
              <table className={styles.table}>
                <thead><tr><th scope="col">Month</th><th scope="col">All orders</th><th scope="col">Delivered</th><th scope="col">Rate</th></tr></thead>
                <tbody>
                  {columns.map(([key, label]) => {
                    const rate = rateOf(person.totals[`Delivered${key}`], person.totals[`All${key}`]);
                    return (
                      <tr key={key}>
                        <th scope="row">{label}</th>
                        <td>{formatReportNumber(person.totals[`All${key}`])}</td>
                        <td>{formatReportNumber(person.totals[`Delivered${key}`])}</td>
                        <td><span className={rateTone(rate)}>{formatRate(rate)}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <h6 className={styles.modalHeading}>Delivery rate</h6>
            <div className={styles.periodGrid}>
              {columns.map((column) => <PeriodSummary key={column[0]} column={column} row={person.totals} flagOverHundred={flagPerson} />)}
            </div>
          </>
        )}

        {business ? (
          <>
            <h6 className={styles.modalHeading}>{text.heading}</h6>
            <BreakdownTable
              key={person.key}
              groups={breakdownGroups(person, peopleByKey, columns.map(([key]) => key).concat(summaryKey))}
              columns={monthly ? [summary] : columns}
              summaryKey={summaryKey}
              firstLabel={text.first}
              searchLabel={text.search}
              smallMin={person.kind === "vendor" ? SMALL_MIN_ORDERS : 0}
              smallLabel={text.small}
            />
            <p className={styles.footnote}>
              {CARD_NOTES[person.kind]} Weakest rate first.{person.kind === "vendor" ? ` DCs with under ${SMALL_MIN_ORDERS} orders share one line, because a rate on a handful of orders says little.` : ""}
              {" "}Orders delivered in a period can include orders created before it, so a rate can pass 100% (⚠).
            </p>
          </>
        ) : (
        <>
        <h6 className={styles.modalHeading}>By distribution centre</h6>
        {!person.dcs.length && <p className="text-muted small mb-0">Not mapped to any DC in the selected stations.</p>}
        <div className={styles.dcGrid}>
          {[...person.dcs]
            .sort((a, b) => b.metrics[`Delivered${summaryKey}`] - a.metrics[`Delivered${summaryKey}`] || byName(a, b))
            .map((dc) => {
              const riders = showRiders ? dcs.get(dc.code)?.riders || [] : [];
              const headlineRate = rateOf(dc.metrics[`Delivered${summaryKey}`], dc.metrics[`All${summaryKey}`]);
              return (
                <div className={styles.dcCard} key={`${dc.code}|${dc.kind}`}>
                  <div className={styles.dcCardHeader}>
                    <div>
                      <strong>{dc.name}</strong>
                      <small>{dc.code} · {dc.kind === "rider" ? "Rider at this DC" : `${riders.length || "No"} rider${riders.length === 1 ? "" : "s"}`}</small>
                    </div>
                    <span className={rateTone(headlineRate)} title={summaryLabel}>{formatRate(headlineRate)}</span>
                  </div>
                  <div className={styles.dcStats}>
                    {columns.map(([key, label]) => {
                      const rate = rateOf(dc.metrics[`Delivered${key}`], dc.metrics[`All${key}`]);
                      return (
                        <div key={key}>
                          <span>{monthly ? label.split(" ")[0] : label}</span>
                          <strong className={rateTone(rate)}>{formatRate(rate)}</strong>
                          <small>{formatReportNumber(dc.metrics[`Delivered${key}`])} / {formatReportNumber(dc.metrics[`All${key}`])}</small>
                        </div>
                      );
                    })}
                  </div>
                  {riders.length > 0 && (
                    <div className={styles.riderChips}>
                      <span>Riders · {summaryLabel.toLowerCase()}</span>
                      {riders.map((rider) => {
                        const rate = rateOf(rider[`Delivered${summaryKey}`], rider[`All${summaryKey}`]);
                        return (
                          <div key={rider.userCode} className={styles.riderChip}>
                            <span>{rider.userName || rider.userCode}</span>
                            <small>{formatReportNumber(rider[`Delivered${summaryKey}`])} / {formatReportNumber(rider[`All${summaryKey}`])}</small>
                            <strong className={rateTone(rate)}>{formatRate(rate)}{rate != null && rate > 100 && " ⚠"}</strong>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
        <p className={styles.footnote}>
          {person.isRider
            ? "Rider figures: orders put on their manifest, and orders they delivered."
            : "Staff are credited with the figures of each DC they are mapped to; the overall rate adds those DCs together."}
          {" "}Delivered ÷ all orders. Figures show delivered / all orders.
        </p>
        </>
        )}
      </Modal.Body>
    </Modal>
  );
};

/* ---------- Tab ---------- */
export default function DeliveryRateReport({ dcCode, startDate, endDate, refresh }) {
  const [rawRows, setRawRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showSample, setShowSample] = useState(false);
  const [view, setView] = useState("users");
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [selectedKey, setSelectedKey] = useState(null);
  const [sort, setSort] = useState({ key: "DeliveredMonth", descending: true });

  // The page's date filter decides the columns: across months = one column per month.
  const range = useMemo(() => monthsInRange(startDate, endDate), [startDate, endDate]);
  const monthly = range.keys.length > 1;
  const columns = useMemo(() => (monthly ? rangeColumns(range.keys, startDate, endDate) : PERIOD_COLUMNS), [monthly, range, startDate, endDate]);
  // When the range is cut to the latest months, ask only for those.
  const rangeStart = range.capped ? `${range.keys[0].slice(1, 5)}-${range.keys[0].slice(5)}-01` : startDate;
  const rangeEnd = endDate;
  const columnKeys = useMemo(() => columns.map(([key]) => key), [columns]);
  // Summary used for headline cards, ranking riders and the pop-up's DC cards.
  const summary = monthly ? [RANGE_KEY, "Date range"] : ["Month", "This month"];
  useEffect(() => {
    setSort({ key: monthly ? `Delivered${RANGE_KEY}` : "DeliveredMonth", descending: true });
  }, [monthly]);
  const metricKeys = useMemo(() => (monthly ? [...columnKeys, RANGE_KEY] : columnKeys), [monthly, columnKeys]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const request = monthly
      ? getDeliveryRateMonthly({ dcCode, startDate: rangeStart, endDate: rangeEnd })
      : getDeliveryRateReport({ dcCode, asOfDate: endDate || undefined });
    request
      .then((result) => { if (active) setRawRows(result); })
      .catch((reason) => {
        if (!active) return;
        setRawRows([]);
        // The API client reports a missing endpoint only as "API Error: Request failed".
        const status = reason?.response?.status ?? reason?.status;
        const endpointMissing = status === 404 || /request failed|not found|404/i.test(reason?.message || "");
        const procedure = monthly ? "dbo.spOpsDeliveryRateMonthly" : "dbo.spOpsDeliveryRate";
        setError(endpointMissing
          ? `Delivery Rate data isn't available yet: the backend endpoint still needs to be connected to ${procedure}.`
          : reason?.message || "Unable to load the delivery rate report.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [monthly, dcCode, rangeStart, rangeEnd, endDate, refresh]);

  const sourceRows = useMemo(() => {
    if (monthly) return pivotMonthly(showSample ? sampleMonthlyRows(columnKeys) : rawRows, columnKeys);
    return (showSample ? SAMPLE_ROWS : rawRows).map(normalizePeriodRow);
  }, [monthly, showSample, rawRows, columnKeys]);
  const model = useMemo(() => buildModel(sourceRows, metricKeys, summary[0]), [sourceRows, metricKeys, summary[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  const term = search.trim().toLowerCase();
  const viewDef = VIEWS.find((item) => item.key === view) || VIEWS[0];
  const peopleByKey = useMemo(() => new Map(model.people.map((person) => [person.key, person])), [model]);
  const visiblePeople = useMemo(() => {
    const inView = model.people.filter(viewDef.match);
    return inView
      .map((person) => {
        if (!term || `${person.name} ${person.code}`.toLowerCase().includes(term)) return person;
        // Searching for a DC, region, vendor or agent shows the people it belongs to, with figures for it only.
        const parts = partsOf(person).filter((part) => `${part.name} ${part.code} ${part.group || ""}`.toLowerCase().includes(term));
        if (!parts.length) return null;
        const totals = sumMetrics(parts.map((part) => part.metrics), metricKeys);
        return person.kind === "dc" ? { ...person, dcs: parts, totals } : { ...person, parts, totals };
      })
      .filter(Boolean)
      .filter((person) => showInactive || term || hasActivity(person.totals, metricKeys))
      .sort((a, b) => {
        const left = sortValue(a, sort.key);
        const right = sortValue(b, sort.key);
        if (left == null) return right == null ? 0 : 1;
        if (right == null) return -1;
        const comparison = typeof left === "string" ? left.localeCompare(right) : left - right;
        return sort.descending ? -comparison : comparison;
      });
  }, [model, viewDef, term, showInactive, sort, metricKeys]);

  const allDCTotals = sumMetrics([...model.dcs.values()].map((dc) => dc.row), metricKeys);
  // Operators can share a DC, so the total counts each DC once.
  const coveredDCTotals = sumMetrics([...new Set(visiblePeople.flatMap((person) => person.dcs.map((dc) => dc.code)))].map((code) => model.dcs.get(code)?.row), metricKeys);
  const summedTotals = sumMetrics(visiblePeople.map((person) => person.totals), metricKeys);
  const viewCounts = useMemo(() => Object.fromEntries(VIEWS.map((item) => [item.key, model.people.filter(item.match).length])), [model]);
  const viewOptions = VIEWS.filter((item) => !item.optional || viewCounts[item.key] > 0 || item.key === view);
  const viewCount = viewCounts[viewDef.key];
  const hiddenCount = viewCount - visiblePeople.length;
  const columnCount = columns.length * 3 + 1;
  const firstPeriodRow = !monthly ? sourceRows[0] : null;

  const heading = (key, label) => (
    <button type="button" onClick={() => setSort((current) => ({ key, descending: current.key === key ? !current.descending : key !== "Name" }))}>
      {label}{sort.key === key ? (sort.descending ? " ▼" : " ▲") : ""}
    </button>
  );

  const metricCells = (row, { flagOverHundred = false } = {}) => columns.map(([key]) => {
    const all = row[`All${key}`];
    const delivered = row[`Delivered${key}`];
    const rate = rateOf(delivered, all);
    // Orders delivered in a period can come from before it (assigned, received or created earlier).
    const overHundred = flagOverHundred && rate != null && rate > 100;
    return (
      <Fragment key={key}>
        <td>{formatReportNumber(all)}</td>
        <td>{formatReportNumber(delivered)}</td>
        <td>
          <span className={rateTone(rate)} title={overHundred ? "Includes orders from before this period" : undefined}>
            {formatRate(rate)}{overHundred && " ⚠"}
          </span>
        </td>
      </Fragment>
    );
  });

  const renderPerson = (person) => {
    const dcCountLabel = partCountLabel(person);
    return (
      // The whole row opens the card; the name stays a real button for keyboard users.
      <tr
        key={`${view}|${person.key}`}
        className={`${styles.subtotal} ${styles.clickableRow}`}
        onClick={() => setSelectedKey(person.key)}
        title={`Show delivery details for ${person.name}`}
      >
        <th scope="row">
          <button type="button" className={styles.personLink} onClick={() => setSelectedKey(person.key)} aria-haspopup="dialog">
            <strong>{person.name}</strong>
          </button>
          <small>{person.roleLabel}{person.code ? ` · ${person.code}` : ""} · {dcCountLabel}</small>
        </th>
        {metricCells(person.totals, { flagOverHundred: true })}
      </tr>
    );
  };

  const exportCsv = () => {
    const flat = visiblePeople.flatMap((person) => [
      { ...person.totals, person: person.name, userCode: person.code, roles: person.roleLabel, partGroup: "", partCode: "", partName: `All (${partCountLabel(person)})` },
      ...partsOf(person).map((part) => ({ ...part.metrics, person: person.name, userCode: person.code, roles: person.roleLabel, partGroup: part.group || "", partCode: part.code, partName: part.name })),
    ]);
    const csvColumns = monthly ? [...columns, summary] : columns;
    // Breakdown = DC (DC staff, riders, vendors), vendor (sales agents) or sales agent (sales managers).
    const breakdownLabel = { vendors: "Destination DC", agents: "Vendor", managers: "Sales agent", users: "DC / vendor / agent" }[view] || "Distribution centre";
    const csv = [
      { key: "person", label: viewDef.noun, value: (row) => row.person },
      { key: "userCode", label: view === "vendors" ? "Vendor code" : "User code", value: (row) => row.userCode },
      { key: "roles", label: "Roles", value: (row) => row.roles },
      ...(view === "vendors" || view === "users" ? [{ key: "partGroup", label: "Region", value: (row) => row.partGroup }] : []),
      { key: "partCode", label: `${breakdownLabel} code`, value: (row) => row.partCode },
      { key: "partName", label: breakdownLabel, value: (row) => row.partName },
      ...csvColumns.flatMap(([key, label]) => [
        { key: `All${key}`, label: `${label} – all orders`, value: (row) => row[`All${key}`] },
        { key: `Delivered${key}`, label: `${label} – delivered`, value: (row) => row[`Delivered${key}`] },
        { key: `Rate${key}`, label: `${label} – delivery rate %`, value: (row) => { const rate = rateOf(row[`Delivered${key}`], row[`All${key}`]); return rate == null ? "" : rate.toFixed(1); } },
      ]),
    ];
    const stamp = monthly
      ? `${columns[0]?.[0]?.slice(1) || ""}-${columns[columns.length - 1]?.[0]?.slice(1) || ""}`
      : (firstPeriodRow?.reportDate && String(firstPeriodRow.reportDate).slice(0, 10)) || endDate || "today";
    downloadReportCsv(`ops-kpi-delivery-rate-${monthly ? "monthly" : "periods"}-${viewDef.label.toLowerCase().replace(/\s+/g, "-")}-${stamp}.csv`, csv, flat);
  };

  const monthRates = columns.map(([key, label]) => ({ label, rate: rateOf(allDCTotals[`Delivered${key}`], allDCTotals[`All${key}`]) }));
  const bestMonth = monthRates.filter((month) => month.rate != null).reduce((top, month) => (!top || month.rate > top.rate ? month : top), null);
  const cards = monthly
    ? [
      ["Delivered in date range", formatReportNumber(allDCTotals[`Delivered${RANGE_KEY}`]), `Of ${formatReportNumber(allDCTotals[`All${RANGE_KEY}`])} orders received at DCs`],
      ["Delivery rate, date range", formatRate(rateOf(allDCTotals[`Delivered${RANGE_KEY}`], allDCTotals[`All${RANGE_KEY}`])), "Delivered ÷ received at DCs"],
      ["Best month", bestMonth ? bestMonth.label : "—", bestMonth ? `${formatRate(bestMonth.rate)} delivery rate` : "No orders in these months"],
      ["Months compared", formatReportNumber(columns.length), range.capped ? `Latest ${MAX_MONTHS} months of the date range` : "From the date filter"],
    ]
    : [
      ["Delivered today", formatReportNumber(allDCTotals.DeliveredToday), `Of ${formatReportNumber(allDCTotals.AllToday)} orders received at DCs`],
      ["Delivered this week", formatReportNumber(allDCTotals.DeliveredWeek), `Of ${formatReportNumber(allDCTotals.AllWeek)} orders received at DCs`],
      ["Delivered this month", formatReportNumber(allDCTotals.DeliveredMonth), `Of ${formatReportNumber(allDCTotals.AllMonth)} orders received at DCs`],
      ["Delivery rate this month", formatRate(rateOf(allDCTotals.DeliveredMonth, allDCTotals.AllMonth)), "Delivered ÷ received at DCs"],
    ];
  const emptyMessage = error && !showSample
    ? "Delivery rate data is not available yet."
    : `No ${viewDef.label.toLowerCase()} match these filters.`;
  const stations = dcCode === "__ALL__" ? "All" : dcCode === "__NONE__" ? "None selected" : dcCode;

  return (
    <>
      <div className={styles.metadata}>
        {monthly ? (
          <span>Comparing months: <b>{columns[0]?.[1]} – {columns[columns.length - 1]?.[1]}</b>{range.capped ? ` (latest ${MAX_MONTHS})` : ""}</span>
        ) : (
          <>
            <span>As of: <b>{formatDay(firstPeriodRow?.reportDate) || formatDay(endDate) || "Today"}</b></span>
            {firstPeriodRow?.weekStart && <span>Week from: <b>{formatDay(firstPeriodRow.weekStart)}</b> (Monday)</span>}
            {firstPeriodRow?.monthStart && <span>Month from: <b>{formatDay(firstPeriodRow.monthStart)}</b></span>}
          </>
        )}
        <span>Stations: <b>{stations}</b></span>
        <span className={styles.metadataHint}>
          {monthly ? "Set the date filter within one month for Today · Week · Month." : "Set the date filter across months to compare them."}
        </span>
      </div>

      {error && !showSample && (
        <div className={styles.notice} role="status">
          ⚠ {error}{" "}
          <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setShowSample(true)}>Preview the layout with sample data</button>
        </div>
      )}
      {showSample && (
        <div className={styles.notice} role="status">
          Sample data: these are not real figures.{" "}
          <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setShowSample(false)}>Hide sample</button>
        </div>
      )}

      {loading ? <AnalyticsLoadingState /> : (
        <div className={`analytics-metric-grid ${styles.metrics}`}>
          {cards.map(([label, value, helper]) => <AnalyticsMetricCard key={label} icon={Target} label={label} value={value} helper={helper} />)}
        </div>
      )}

      {!loading && (
        <>

          <AnalyticsSection title={monthly ? "Delivery Rate · monthly comparison" : "Delivery Rate"} action={<AnalyticsCsvButton onClick={exportCsv} disabled={!visiblePeople.length} />}>
            <div className={styles.toolbar}>
              <span className="d-flex align-items-center flex-wrap gap-3">
                <label className={styles.listSelect}>
                  <span>Show</span>
                  <select className="form-select form-select-sm" value={view} onChange={(event) => setView(event.target.value)}>
                    {viewOptions.map(({ key, label }) => (
                      <option key={key} value={key}>{label} ({formatReportNumber(viewCounts[key])})</option>
                    ))}
                  </select>
                </label>
                <label className="d-flex align-items-center gap-2 mb-0">
                  <input type="checkbox" className="form-check-input m-0" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
                  Show rows with no orders{hiddenCount > 0 && !showInactive && !term ? ` (${hiddenCount} hidden)` : ""}
                </label>
              </span>
              <input className="form-control" aria-label={`Search ${viewDef.search}`} placeholder={`Search ${viewDef.search}…`} value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>

            <div className={styles.tableWrap}>
              <table className={`${styles.table} ${monthly ? styles.stickyFirst : ""}`}>
                <thead>
                  <tr>
                    <th rowSpan={2} scope="col">{heading("Name", viewDef.noun)}</th>
                    {columns.map(([key, label, note]) => (
                      <th key={key} colSpan={3} scope="colgroup">{label}{note && <small>{note}</small>}</th>
                    ))}
                  </tr>
                  <tr>
                    {columns.map(([key]) => (
                      <Fragment key={key}>
                        <th scope="col">{heading(`All${key}`, "All orders")}</th>
                        <th scope="col">{heading(`Delivered${key}`, "Delivered")}</th>
                        <th scope="col">{heading(`Rate${key}`, "Rate")}</th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visiblePeople.map(renderPerson)}
                  {!visiblePeople.length && <tr><td colSpan={columnCount} style={{ textAlign: "left" }}>{emptyMessage}</td></tr>}
                </tbody>
                {(view === "operators" || SUMMED_VIEWS.has(view)) && visiblePeople.length > 0 && (
                  <tfoot>
                    <tr>
                      <th scope="row">{term ? "Filtered total" : "Total"}<small>{view === "operators" ? "Each DC counted once" : "Sum of the rows above"}</small></th>
                      {metricCells(view === "operators" ? coveredDCTotals : summedTotals)}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <div className={styles.legend}>
              <span className={styles.good}>70%+ · good</span>
              <span className={styles.watch}>40–69% · watch</span>
              <span className={styles.danger}>Below 40% · act now</span>
              <span>— no orders in period · ⚠ rate over 100%</span>
            </div>
            <p className={styles.footnote}>
              {VIEW_NOTES[view]} Delivered: first time an order was marked Delivered (or Payment pending) in the period. Each period counts
              only what happened in it.{" "}
              {monthly
                ? `One column per month in the date filter (up to the latest ${MAX_MONTHS}). A month the range only partly covers shows which days it counts.`
                : "Week runs Monday to the report date; month runs from the 1st."}{" "}
              Times are Kenya time. A rate can pass 100% (⚠) when orders from before the period are delivered in it.
            </p>
          </AnalyticsSection>
        </>
      )}

      <PersonDeliveryCard
        person={selectedKey ? peopleByKey.get(selectedKey) || null : null}
        dcs={model.dcs}
        peopleByKey={peopleByKey}
        showRiders={view === "operators"}
        columns={columns}
        summary={summary}
        monthly={monthly}
        onClose={() => setSelectedKey(null)}
      />
    </>
  );
}
