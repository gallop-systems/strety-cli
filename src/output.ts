type Resource = { id?: string; type?: string; attributes?: Record<string, unknown> };

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v).replace(/\s+/g, " ");
  return s.length > 60 ? s.slice(0, 57) + "..." : s;
};

/** Flatten JSON:API resources to rows of id + scalar attributes. */
export function toRows(data: unknown): Record<string, unknown>[] {
  const items = Array.isArray(data) ? data : [data];
  return items.map((r: Resource) => {
    const row: Record<string, unknown> = { id: r.id };
    for (const [k, v] of Object.entries(r.attributes ?? {})) {
      if (k !== "id" && (v === null || typeof v !== "object")) row[k] = v;
    }
    return row;
  });
}

export function renderTable(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "(no results)";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cells = rows.map((r) => cols.map((c) => cell(r[c])));
  const widths = cols.map((c, i) => Math.max(c.length, ...cells.map((row) => row[i]!.length)));
  const line = (vals: string[]) => vals.map((v, i) => v.padEnd(widths[i]!)).join("  ").trimEnd();
  return [line(cols), line(widths.map((w) => "-".repeat(w))), ...cells.map(line)].join("\n");
}

export function print(result: unknown, table: boolean): void {
  if (table) {
    const data = (result as { data?: unknown } | null)?.data ?? result;
    console.log(renderTable(toRows(data)));
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}
