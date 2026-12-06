// Prints a new VAPID key pair for Web Push (base64url, P-256). Usage: node scripts/vapid-keys.mjs
import { createECDH } from "node:crypto";
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
console.log(`VAPID_PUBLIC_KEY="${ecdh.getPublicKey().toString("base64url")}"`);
console.log(`VAPID_PRIVATE_KEY="${ecdh.getPrivateKey().toString("base64url")}"`);
console.log(`VAPID_SUBJECT="mailto:you@example.com"`);
