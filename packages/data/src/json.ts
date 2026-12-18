/**
 * Strict JSON reader for data packs (ADR-025). `JSON.parse` is not enough for content that is
 * hashed into the run identity: it keeps the last of two equal keys silently and has no depth or
 * size limit. This reader accepts exactly RFC 8259 JSON text and additionally rejects duplicate
 * keys (with the path), the key `"__proto__"` (Zod and most object code would turn it into a
 * prototype change instead of data, so the hashed value and the used value would differ), nesting deeper than `MAX_PACK_DEPTH` and text longer than
 * `MAX_PACK_TEXT_LENGTH`. Numbers are read with `Number()` (the same doubles `JSON.parse` gives);
 * `-0` is read as `0`, so the value used and the value hashed are the same (canonical JSON writes
 * `0` either way). Objects are created with a null prototype.
 */
import type { JsonValue } from '@cityscape/kernel';
import { err, ok, type Result } from '@cityscape/kernel';
import { jsonPath, type DataIssue } from './issues.js';

/** Deepest nesting of arrays and objects accepted (the document itself is depth 0). */
export const MAX_PACK_DEPTH = 64;
/** Longest pack text accepted, in UTF-16 code units (16 Mi). */
export const MAX_PACK_TEXT_LENGTH = 16 * 1024 * 1024;

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

class Fail {
  readonly issue: DataIssue;
  constructor(issue: DataIssue) {
    this.issue = issue;
  }
}

class Reader {
  readonly #s: string;
  #i = 0;
  readonly #path: (string | number)[] = [];

  constructor(s: string) {
    this.#s = s;
  }

  document(): JsonValue {
    const v = this.#value(0);
    this.#ws();
    if (this.#i < this.#s.length) this.#syntax('unexpected text after the JSON value');
    return v;
  }

  #where(): string {
    let line = 1;
    let col = 1;
    for (let k = 0; k < this.#i; k++) {
      if (this.#s.charCodeAt(k) === 10) {
        line++;
        col = 1;
      } else col++;
    }
    return `line ${line}, column ${col}`;
  }

  #syntax(what: string): never {
    throw new Fail({ path: jsonPath(this.#path), code: 'syntax', message: `${what} at ${this.#where()}` });
  }

  #ws(): void {
    const s = this.#s;
    while (this.#i < s.length) {
      const c = s.charCodeAt(this.#i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) this.#i++;
      else break;
    }
  }

  #value(depth: number): JsonValue {
    this.#ws();
    const c = this.#s[this.#i];
    if (c === '{' || c === '[') {
      if (depth >= MAX_PACK_DEPTH) throw new Fail({ path: jsonPath(this.#path), code: 'too-deep', message: `nested deeper than ${MAX_PACK_DEPTH} levels` });
      return c === '{' ? this.#object(depth + 1) : this.#array(depth + 1);
    }
    if (c === '"') return this.#string();
    if (this.#word('true')) return true;
    if (this.#word('false')) return false;
    if (this.#word('null')) return null;
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) return this.#number();
    return this.#syntax(c === undefined ? 'unexpected end of text' : `unexpected character ${JSON.stringify(c)}`);
  }

  #word(w: string): boolean {
    if (!this.#s.startsWith(w, this.#i)) return false;
    this.#i += w.length;
    return true;
  }

  #number(): number {
    NUMBER.lastIndex = this.#i;
    const m = NUMBER.exec(this.#s);
    if (m === null) return this.#syntax('invalid number');
    const n = Number(m[0]);
    if (!Number.isFinite(n)) return this.#syntax(`number ${m[0]} is out of range`);
    this.#i += m[0].length;
    return n === 0 ? 0 : n;
  }

  #string(): string {
    const s = this.#s;
    this.#i++;
    let out = '';
    let start = this.#i;
    for (;;) {
      if (this.#i >= s.length) return this.#syntax('unterminated string');
      const c = s.charCodeAt(this.#i);
      if (c === 0x22) {
        out += s.slice(start, this.#i);
        this.#i++;
        return out;
      }
      if (c < 0x20) return this.#syntax('control character in string');
      if (c === 0x5c) {
        out += s.slice(start, this.#i);
        const e = s[this.#i + 1];
        if (e === 'u') {
          const hex = s.slice(this.#i + 2, this.#i + 6);
          if (!/^[0-9A-Fa-f]{4}$/.test(hex)) return this.#syntax('invalid \\u escape');
          out += String.fromCharCode(Number.parseInt(hex, 16));
          this.#i += 6;
        } else {
          const r = e === undefined ? undefined : ESCAPES[e];
          if (r === undefined) return this.#syntax('invalid escape');
          out += r;
          this.#i += 2;
        }
        start = this.#i;
      } else this.#i++;
    }
  }

  #array(depth: number): JsonValue[] {
    this.#i++;
    const out: JsonValue[] = [];
    this.#ws();
    if (this.#s[this.#i] === ']') {
      this.#i++;
      return out;
    }
    for (;;) {
      this.#path.push(out.length);
      out.push(this.#value(depth));
      this.#path.pop();
      this.#ws();
      const c = this.#s[this.#i++];
      if (c === ']') return out;
      if (c !== ',') {
        this.#i--;
        return this.#syntax("expected ',' or ']'");
      }
    }
  }

  #object(depth: number): Record<string, JsonValue> {
    this.#i++;
    const out = Object.create(null) as Record<string, JsonValue>;
    this.#ws();
    if (this.#s[this.#i] === '}') {
      this.#i++;
      return out;
    }
    for (;;) {
      this.#ws();
      if (this.#s[this.#i] !== '"') return this.#syntax('expected a string key');
      const key = this.#string();
      this.#path.push(key);
      if (key === '__proto__') throw new Fail({ path: jsonPath(this.#path), code: 'reserved-key', message: 'key "__proto__" is not allowed (JavaScript object libraries treat it as the prototype)' });
      if (Object.hasOwn(out, key)) throw new Fail({ path: jsonPath(this.#path), code: 'duplicate-key', message: `key ${JSON.stringify(key)} appears more than once` });
      this.#ws();
      if (this.#s[this.#i] !== ':') return this.#syntax("expected ':'");
      this.#i++;
      out[key] = this.#value(depth);
      this.#path.pop();
      this.#ws();
      const c = this.#s[this.#i++];
      if (c === '}') return out;
      if (c !== ',') {
        this.#i--;
        return this.#syntax("expected ',' or '}'");
      }
    }
  }
}

/** Reads `text` as strict JSON. The first problem found is returned as the only issue. */
export function parseStrictJson(text: string): Result<JsonValue, readonly DataIssue[]> {
  if (typeof text !== 'string') return err([{ path: '$', code: 'syntax', message: 'pack text must be a string' }]);
  if (text.length > MAX_PACK_TEXT_LENGTH) return err([{ path: '$', code: 'too-large', message: `text is longer than ${MAX_PACK_TEXT_LENGTH} code units` }]);
  try {
    return ok(new Reader(text).document());
  } catch (e) {
    if (e instanceof Fail) return err([e.issue]);
    throw e;
  }
}
