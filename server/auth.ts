import crypto from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";

/**
 * Sign-in with a Solana wallet: the wallet signs a one-time message (NOT a transaction,
 * no fee, no on-chain effect). The server verifies the ed25519 signature and issues a
 * session token. Sessions are kept in memory; after a restart users simply sign in again.
 */
const NONCE_TTL_MS = 5 * 60_000;
const SESSION_TTL_MS = 7 * 86_400_000;
const ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function signInMessage(wallet: string, nonce: string, domain: string): string {
  return [
    `${domain} wants you to sign in to BuildProof with your Solana account:`,
    wallet,
    "",
    "This signature proves wallet ownership. It is not a transaction and costs nothing.",
    "",
    `Nonce: ${nonce}`,
  ].join("\n");
}

export class AuthService {
  private nonces = new Map<string, { wallet: string; expires: number }>();
  private sessions = new Map<string, { wallet: string; expires: number }>();
  constructor(private domain = "BuildProof") {}

  issueNonce(wallet: string) {
    if (!ADDR_RE.test(wallet)) throw new Error("Invalid wallet address");
    const nonce = crypto.randomBytes(16).toString("hex");
    this.nonces.set(nonce, { wallet, expires: Date.now() + NONCE_TTL_MS });
    return { nonce, message: signInMessage(wallet, nonce, this.domain) };
  }

  verify(wallet: string, nonce: string, signatureB58: string): string {
    const entry = this.nonces.get(nonce);
    this.nonces.delete(nonce); // one-time use
    if (!entry || entry.wallet !== wallet || entry.expires < Date.now()) throw new Error("Sign-in request expired; try again");
    let pub: Uint8Array, sig: Uint8Array;
    try {
      pub = bs58.decode(wallet);
      sig = bs58.decode(signatureB58);
    } catch {
      throw new Error("Malformed signature");
    }
    const msg = new TextEncoder().encode(signInMessage(wallet, nonce, this.domain));
    if (pub.length !== 32 || sig.length !== 64 || !nacl.sign.detached.verify(msg, sig, pub)) throw new Error("Signature verification failed");
    const token = crypto.randomBytes(32).toString("base64url");
    this.sessions.set(token, { wallet, expires: Date.now() + SESSION_TTL_MS });
    return token;
  }

  resolve(authHeader: string | undefined): string | null {
    if (!authHeader?.startsWith("Bearer ")) return null;
    const s = this.sessions.get(authHeader.slice(7));
    if (!s) return null;
    if (s.expires < Date.now()) {
      this.sessions.delete(authHeader.slice(7));
      return null;
    }
    return s.wallet;
  }

  revoke(authHeader: string | undefined) {
    if (authHeader?.startsWith("Bearer ")) this.sessions.delete(authHeader.slice(7));
  }
}
