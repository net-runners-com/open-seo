import { fstatSync, readSync } from "node:fs";

/**
 * Reads the big-endian bit stream of a WebGraph file. Pulls fixed-size chunks
 * from disk, so the same reader serves a full scan (large chunks) and random
 * access (small chunks).
 */
export class BitReader {
  readonly #fd: number;
  readonly #fileBytes: number;
  readonly #bytes: Buffer;
  readonly #words: Uint32Array;
  #chunkStart = -1;
  #wordIndex = 0;
  #offset = 0;
  #current = 0;
  #next = 0;

  constructor(fd: number, chunkBytes: number) {
    this.#fd = fd;
    this.#fileBytes = fstatSync(fd).size;
    this.#bytes = Buffer.allocUnsafeSlow(Math.ceil(chunkBytes / 4) * 4);
    this.#words = new Uint32Array(this.#bytes.buffer);
  }

  seek(bit: number): void {
    this.#wordIndex = Math.floor(bit / 32);
    this.#offset = bit % 32;
    this.#current = this.#word(this.#wordIndex);
    this.#next = this.#word(this.#wordIndex + 1);
  }

  position(): number {
    return this.#wordIndex * 32 + this.#offset;
  }

  unary(): number {
    let zeros = 0;
    for (;;) {
      const window = this.#peek();
      if (window !== 0) {
        const leading = Math.clz32(window);
        this.#skip(leading + 1);
        return zeros + leading;
      }
      zeros += 32;
      this.#skip(32);
      if (this.#wordIndex * 4 > this.#fileBytes) {
        throw new Error("Read past the end of the graph file");
      }
    }
  }

  gamma(): number {
    const width = this.unary();
    return 2 ** width + this.#bits(width) - 1;
  }

  zeta3(): number {
    const h = this.unary();
    const left = 2 ** (3 * h);
    const value = this.#bits(3 * h + 2);
    return value < left ? value + left - 1 : value * 2 + this.#bits(1) - 1;
  }

  #bits(width: number): number {
    if (width === 0) return 0;
    if (width > 32) throw new Error("Corrupt graph: code wider than 32 bits");
    const value = this.#peek() >>> (32 - width);
    this.#skip(width);
    return value;
  }

  #peek(): number {
    return this.#offset === 0
      ? this.#current
      : (this.#current << this.#offset) | (this.#next >>> (32 - this.#offset));
  }

  #skip(width: number): void {
    this.#offset += width;
    if (this.#offset < 32) return;
    this.#offset -= 32;
    this.#wordIndex += 1;
    this.#current = this.#next;
    this.#next = this.#word(this.#wordIndex + 1);
  }

  #word(index: number): number {
    const inChunk = index - this.#chunkStart;
    if (this.#chunkStart >= 0 && inChunk >= 0 && inChunk < this.#words.length) {
      return this.#words[inChunk] ?? 0;
    }
    // Zeros past the end of the file: the last code may share its final word.
    this.#bytes.fill(0);
    let filled = 0;
    while (filled < this.#bytes.length) {
      const read = readSync(
        this.#fd,
        this.#bytes,
        filled,
        this.#bytes.length - filled,
        index * 4 + filled,
      );
      if (read === 0) break;
      filled += read;
    }
    this.#bytes.swap32();
    this.#chunkStart = index;
    return this.#words[0] ?? 0;
  }
}
