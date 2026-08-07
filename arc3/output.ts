export type Review = { analysis: string; recommendedAction: string };

export function outputRow(raw: string): Record<string, unknown> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("smithers output did not contain a JSON row");
  return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
}

export function reviewFromOutput(raw: string): Review {
  const row = outputRow(raw);
  const value = row.output && typeof row.output === "object"
    ? row.output as Record<string, unknown>
    : row;
  const analysis = value.analysis;
  const recommendedAction = value.recommendedAction ?? value.recommended_action;
  if (typeof analysis !== "string" || typeof recommendedAction !== "string") {
    throw new Error("Smithers review output was missing analysis or recommendedAction");
  }
  return { analysis, recommendedAction };
}

export function contentFromOutput(raw: string): string {
  const row = outputRow(raw);
  if (typeof row.content === "string") return row.content;
  if (row.output && typeof row.output === "object") {
    const content = (row.output as Record<string, unknown>).content;
    if (typeof content === "string") return content;
  }
  throw new Error("Smithers action output was missing content");
}
