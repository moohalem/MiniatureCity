/**
 * CRC-32 (IEEE 802.3, reflected polynomial 0xEDB88320, init and final XOR 0xFFFFFFFF), the checksum
 * zlib, PNG and ZIP use (PHASE_0_PLAN §4.6: every snapshot chunk has a CRC32). Checked against the
 * standard check value `crc32("123456789") = 0xCBF43926`. Detects every single-bit error and every
 * burst of up to 32 bits in the bytes it covers.
 */
const TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb8_8320 ^ (c >>> 1) : c >>> 1;
  TABLE[n] = c >>> 0;
}

/** Continues a CRC over `bytes`; start with `crc32Update(0, …)` and chain calls for several parts. */
export function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = (TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return ~c >>> 0;
}

/** CRC-32 of `bytes` (an unsigned 32-bit integer). */
export function crc32(bytes: Uint8Array): number {
  return crc32Update(0, bytes);
}
