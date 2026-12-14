/** The request is valid for DataForSEO but we cannot answer it truthfully. */
export class RequestError extends Error {
  override name = "RequestError";
}

/**
 * What we know about a column:
 * - `domain` / `strength`: collected for every referring domain.
 * - `unless-bad`: not collected, and the UI filters on it by default to hide
 *   known-bad rows ("spam <= 40", "is_lost = false"). Unknown is not bad, so
 *   that one condition keeps every row.
 * - `missing`: not collected. Filtering on it would look like "no matches".
 */
export type Column =
  | { kind: "domain" }
  | { kind: "strength" }
  | { kind: "unless-bad"; operator: string; value?: boolean }
  | { kind: "missing"; reason?: string };

export type RowFilter = {
  needsName: boolean;
  matches: (name: string, strength: number) => boolean;
};

type Predicate = RowFilter["matches"];

export function compileFilters(
  filters: unknown,
  columns: Record<string, Column>,
): RowFilter {
  if (filters === undefined || filters === null) {
    return { needsName: false, matches: () => true };
  }
  let needsName = false;

  const compile = (expression: unknown): Predicate => {
    if (!Array.isArray(expression) || expression.length === 0) {
      throw new RequestError("Malformed filter expression");
    }
    return typeof expression[0] === "string"
      ? condition(expression)
      : group(expression);
  };

  const group = (parts: unknown[]): Predicate => {
    const operators = new Set(parts.filter((_, i) => i % 2 === 1));
    const [operator = "and"] = operators;
    if (
      parts.length % 2 === 0 ||
      operators.size > 1 ||
      (operator !== "and" && operator !== "or")
    ) {
      throw new RequestError("Malformed filter group");
    }
    const tests = parts.filter((_, i) => i % 2 === 0).map(compile);
    return operator === "and"
      ? (name, strength) => tests.every((test) => test(name, strength))
      : (name, strength) => tests.some((test) => test(name, strength));
  };

  const condition = ([field, operator, value]: unknown[]): Predicate => {
    const column = columns[String(field)];
    if (column?.kind === "domain" && typeof value === "string") {
      needsName = true;
      const test = textTest(String(operator), value);
      if (test) return (name) => test(name);
    }
    if (column?.kind === "strength" && typeof value === "number") {
      const test = numberTest(String(operator), value);
      if (test) return (_name, strength) => test(strength);
    }
    if (
      column?.kind === "unless-bad" &&
      operator === column.operator &&
      (column.value === undefined || value === column.value)
    ) {
      return () => true;
    }
    if (column?.kind === "missing" && column.reason) {
      throw new RequestError(column.reason);
    }
    if (column?.kind === "unless-bad" || column?.kind === "missing") {
      throw new RequestError(
        `Cannot filter by ${String(field)}: the local data server has not collected it`,
      );
    }
    throw new RequestError(
      `Unsupported filter: ${String(field)} ${String(operator)}`,
    );
  };

  const matches = compile(filters);
  return { needsName, matches };
}

function textTest(operator: string, value: string) {
  if (operator === "=") return (name: string) => name === value.toLowerCase();
  if (operator === "ilike" || operator === "not_ilike") {
    const pattern = likePattern(value);
    const wanted = operator === "ilike";
    return (name: string) => pattern.test(name) === wanted;
  }
  return null;
}

function numberTest(operator: string, value: number) {
  if (operator === ">=") return (n: number) => n >= value;
  if (operator === "<=") return (n: number) => n <= value;
  return null;
}

/** SQL LIKE with backslash escapes, as OpenSEO's `escapeLikeTerm` writes it. */
function likePattern(like: string): RegExp {
  const source = like.replace(/\\(.)|[%_]|[^\\%_]+/gs, (token, escaped) => {
    if (token === "%") return ".*";
    if (token === "_") return ".";
    return (escaped ?? token).replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");
  });
  return new RegExp(`^${source}$`, "is");
}
