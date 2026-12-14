import { readSync, writeSync } from "node:fs";
import { basename, join } from "node:path";

/** File names of one Common Crawl release folder and the index we add to it. */
export function releaseFiles(dir: string, indexName = "index") {
  const prefix = join(dir, `${basename(dir)}-domain`);
  const index = join(dir, indexName);
  return {
    graph: `${prefix}-t.graph`,
    properties: `${prefix}-t.properties`,
    vertices: `${prefix}-vertices.txt.gz`,
    index,
    offsets: join(index, "offsets.f64"),
    ranks: join(index, "ranks.u8"),
    names: join(index, "names.txt"),
    nameBlocks: join(index, "name-blocks.f64"),
    /** Written last. An index without it is unfinished. */
    meta: join(index, "meta.json"),
  };
}

export function readFully(fd: number, length: number, position: number) {
  const buffer = Buffer.allocUnsafeSlow(length);
  let filled = 0;
  while (filled < length) {
    const read = readSync(
      fd,
      buffer,
      filled,
      Math.min(length - filled, 2 ** 30),
      position + filled,
    );
    if (read === 0) throw new Error("Index file is shorter than expected");
    filled += read;
  }
  return buffer;
}

export function writeFully(fd: number, bytes: Uint8Array): void {
  let written = 0;
  while (written < bytes.length) {
    written += writeSync(fd, bytes, written, bytes.length - written);
  }
}

/** Appends doubles to a file through a fixed buffer. */
export class Float64Writer {
  readonly #fd: number;
  readonly #buffer = new Float64Array(1 << 20);
  #filled = 0;

  constructor(fd: number) {
    this.#fd = fd;
  }

  push(value: number): void {
    this.#buffer[this.#filled++] = value;
    if (this.#filled === this.#buffer.length) this.flush();
  }

  flush(): void {
    writeFully(
      this.#fd,
      new Uint8Array(this.#buffer.buffer, 0, this.#filled * 8),
    );
    this.#filled = 0;
  }
}
