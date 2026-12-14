import type { BitReader } from "./bit-reader.ts";

/** Counts published with the graph; a full scan must reproduce them. */
export type ScanTotals = {
  arcs: number;
  copiedArcs: number;
  intervalisedArcs: number;
  residualArcs: number;
};

export type GraphProperties = ScanTotals & {
  nodes: number;
  windowSize: number;
  minIntervalLength: number;
};

export function parseProperties(text: string): GraphProperties {
  const values = new Map(
    text
      .split("\n")
      .filter((line) => line.includes("=") && !line.startsWith("#"))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1).trim()] as const;
      }),
  );
  const integer = (key: string) => {
    const value = Number(values.get(key) || Number.NaN);
    if (!Number.isInteger(value)) {
      throw new Error(`Graph properties: ${key} is missing or not an integer`);
    }
    return value;
  };
  if (values.get("compressionflags")) {
    throw new Error(
      `Unsupported compressionflags: ${values.get("compressionflags")}`,
    );
  }
  if (integer("zetak") !== 3) throw new Error("Unsupported zetak: expected 3");
  return {
    nodes: integer("nodes"),
    arcs: integer("arcs"),
    copiedArcs: integer("copiedarcs"),
    intervalisedArcs: integer("intervalisedarcs"),
    residualArcs: integer("residualarcs"),
    windowSize: integer("windowsize"),
    minIntervalLength: integer("minintervallength"),
  };
}

const toSigned = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

/** Walks every record once, reporting where it starts and how long its list is. */
export function scanGraph(
  reader: BitReader,
  props: GraphProperties,
  onNode: (node: number, bitOffset: number, outdegree: number) => void,
): ScanTotals {
  const totals = {
    arcs: 0,
    copiedArcs: 0,
    intervalisedArcs: 0,
    residualArcs: 0,
  };
  const ring = props.windowSize + 1;
  const recentDegrees = new Uint32Array(ring);
  reader.seek(0);

  for (let node = 0; node < props.nodes; node++) {
    const start = reader.position();
    const degree = reader.gamma();
    recentDegrees[node % ring] = degree;
    onNode(node, start, degree);
    if (degree === 0) continue;

    const reference = reader.unary();
    let copied = 0;
    if (reference > 0) {
      const blockCount = reader.gamma();
      let covered = 0;
      for (let i = 0; i < blockCount; i++) {
        const block = reader.gamma() + (i === 0 ? 0 : 1);
        covered += block;
        if (i % 2 === 0) copied += block;
      }
      if (blockCount % 2 === 0) {
        copied += (recentDegrees[(node - reference) % ring] ?? 0) - covered;
      }
    }

    let residuals = degree - copied;
    let intervalised = 0;
    if (residuals > 0) {
      const intervals = reader.gamma();
      for (let i = 0; i < intervals; i++) {
        reader.gamma();
        intervalised += reader.gamma() + props.minIntervalLength;
      }
      residuals -= intervalised;
      for (let i = 0; i < residuals; i++) reader.zeta3();
    }

    totals.arcs += degree;
    totals.copiedArcs += copied;
    totals.intervalisedArcs += intervalised;
    totals.residualArcs += residuals;
  }
  return totals;
}

/** One adjacency list, ascending. Follows reference chains recursively. */
export function readSuccessors(
  reader: BitReader,
  props: GraphProperties,
  offsetOf: (node: number) => number,
  node: number,
): Uint32Array {
  reader.seek(offsetOf(node));
  const degree = reader.gamma();
  const result = new Uint32Array(degree);
  if (degree === 0) return result;

  let filled = 0;
  const reference = reader.unary();
  if (reference > 0) {
    const blocks: number[] = [];
    const blockCount = reader.gamma();
    for (let i = 0; i < blockCount; i++) {
      blocks.push(reader.gamma() + (i === 0 ? 0 : 1));
    }
    const resumeAt = reader.position();
    const source = readSuccessors(reader, props, offsetOf, node - reference);
    reader.seek(resumeAt);

    if (blockCount % 2 === 0) blocks.push(source.length);
    let at = 0;
    for (const [i, block] of blocks.entries()) {
      if (i % 2 === 0) {
        const part = source.subarray(at, at + block);
        result.set(part, filled);
        filled += part.length;
      }
      at += block;
    }
  }

  if (filled < degree) {
    const intervals = reader.gamma();
    let previous = 0;
    for (let i = 0; i < intervals; i++) {
      const left =
        i === 0
          ? node + toSigned(reader.gamma())
          : previous + 1 + reader.gamma();
      const length = reader.gamma() + props.minIntervalLength;
      for (let j = 0; j < length; j++) result[filled++] = left + j;
      previous = left + length;
    }
    if (filled < degree) {
      let value = node + toSigned(reader.zeta3());
      result[filled++] = value;
      while (filled < degree) {
        value += reader.zeta3() + 1;
        result[filled++] = value;
      }
    }
  }
  return result.sort();
}
