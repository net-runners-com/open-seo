/** The request is valid for DataForSEO but we cannot answer it truthfully. */
export class RequestError extends Error {
  override name = "RequestError";
}

export type Value = string | number | boolean | null;

export type Column = {
  type: "text" | "number" | "flag";
  /** False when no row has a value: filtering would look like "no matches". */
  collected: boolean;
  /**
   * The condition the UI uses to hide known-bad rows ("spam <= 40",
   * "is_lost = false"). Unknown is not bad, so it keeps rows without a value.
   */
  keepsUnknown?: "<=" | "= false";
  /** Why this cannot be filtered, when there is something better to do. */
  reason?: string;
};

/** Reads one field of the row being tested. */
export type RowReader = (field: string) => Value;

export type RowFilter = {
  fields: Set<string>;
  matches: (read: RowReader) => boolean;
};

export function compileFilters(
  filters: unknown,
  columns: Record<string, Column>,
): RowFilter {
  const fields = new Set<string>();
  if (filters === undefined || filters === null) {
    return { fields, matches: () => true };
  }

  const compile = (expression: unknown): RowFilter["matches"] => {
    if (!Array.isArray(expression) || expression.length === 0) {
      throw new RequestError("Malformed filter expression");
    }
    return typeof expression[0] === "string"
      ? condition(expression)
      : group(expression);
  };

  const group = (parts: unknown[]): RowFilter["matches"] => {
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
      ? (read) => tests.every((test) => test(read))
      : (read) => tests.some((test) => test(read));
  };

  const condition = (parts: unknown[]): RowFilter["matches"] => {
    const field = String(parts[0]);
    const operator = String(parts[1]);
    const value = parts[2];
    const column = columns[field];
    const test = column && compileTest(column.type, operator, value);
    if (!test)
      throw new RequestError(`Unsupported filter: ${field} ${operator}`);

    const keepsUnknown =
      column.keepsUnknown ===
      (operator === "=" && value === false ? "= false" : operator);
    if (!column.collected) {
      if (keepsUnknown) return () => true;
      throw new RequestError(
        column.reason ??
          `Cannot filter by ${field}: the local data server has not collected it`,
      );
    }
    fields.add(field);
    return (read) => {
      const actual = read(field);
      return actual === null ? keepsUnknown : test(actual);
    };
  };

  return { fields, matches: compile(filters) };
}

/** Null for an operator or value this type of column does not take. */
function compileTest(
  type: Column["type"],
  operator: string,
  value: unknown,
): ((actual: Value) => boolean) | null {
  if (type === "text" && typeof value === "string") {
    if (operator === "=") return (actual) => actual === value;
    if (operator === "ilike" || operator === "not_ilike") {
      const pattern = likePattern(value);
      const wanted = operator === "ilike";
      return (actual) => pattern.test(String(actual)) === wanted;
    }
  }
  if (type === "number" && typeof value === "number") {
    if (operator === ">=") return (actual) => Number(actual) >= value;
    if (operator === "<=") return (actual) => Number(actual) <= value;
  }
  if (type === "flag" && typeof value === "boolean" && operator === "=") {
    return (actual) => actual === value;
  }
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
