import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { solveAltcha } from "./altcha-solver";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe("solveAltcha", () => {
  it("finds the number and returns the base64 payload the API expects", async () => {
    const salt = "abc123?expires=1999999999";
    const challenge = {
      algorithm: "SHA-256",
      challenge: sha256(`${salt}37`),
      maxnumber: 100,
      salt,
      signature: "sig",
    };
    const payload = await solveAltcha(challenge);
    expect(payload).not.toBeNull();
    expect(JSON.parse(atob(payload as string))).toEqual({
      algorithm: "SHA-256",
      challenge: challenge.challenge,
      number: 37,
      salt,
      signature: "sig",
    });
  });

  it("returns null when no number up to maxnumber matches", async () => {
    const salt = "s?expires=1999999999";
    const challenge = {
      algorithm: "SHA-256",
      challenge: sha256(`${salt}500`),
      maxnumber: 10,
      salt,
      signature: "sig",
    };
    expect(await solveAltcha(challenge)).toBeNull();
  });
});
