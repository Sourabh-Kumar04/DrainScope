export function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  try {
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  } catch (error) {
    a.remove();
    URL.revokeObjectURL(url);
    throw error;
  }
}

export function toCsv(
  rows: Record<string, string | number | boolean | null | undefined>[],
  attribution: string,
): string {
  if (rows.length === 0) return "";
  const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  if (!headers.includes("data_attribution")) headers.push("data_attribution");
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Keep CSV cells free of control bytes that can confuse importers while
    // preserving tabs and line breaks that are represented by quoted fields.
    s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
    // Spreadsheet apps may execute formula-like CSV cells when users open exports.
    if (typeof v === "string" && /^[\s\u0000-\u001f\uFEFF]*[=+\-@]/.test(s)) {
      s = `'${s}`;
    }
    return /[",\r\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.map(esc).join(","),
    ...rows.map((row) => headers.map((header) => esc(
      header === "data_attribution" ? attribution : row[header],
    )).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
}
