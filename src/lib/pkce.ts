import { createHash, randomBytes } from "node:crypto";

export const createCodeVerifier = () => randomBytes(64).toString("base64url");

export const codeChallengeS256 = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");
