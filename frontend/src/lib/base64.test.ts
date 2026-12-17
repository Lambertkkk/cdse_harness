import { describe, expect, it } from "vitest";
import { bytesToB64 } from "./base64";

function decodeToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

describe("bytesToB64", () => {
  it("round-trips small buffers", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(decodeToBytes(bytesToB64(bytes.buffer))).toEqual(bytes);
  });
  it("handles buffers larger than the chunk size without stack overflow", () => {
    const bytes = new Uint8Array(100_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    expect(decodeToBytes(bytesToB64(bytes.buffer))).toEqual(bytes);
  });
  it("handles an empty buffer", () => {
    expect(bytesToB64(new ArrayBuffer(0))).toBe("");
  });
});
