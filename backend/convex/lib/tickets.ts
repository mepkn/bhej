// Signed tickets for the blob service (../blobstore/ticket.go). Convex decides
// whether an operation is allowed; the ticket carries that decision to the VPS.
//
//   base64url(JSON payload) "." base64url(HMAC-SHA256(key, payload part))
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ConvexError } from "convex/values";
import { env } from "./env";

// Uploads and deletes are used straight away; download links sit in the feed.
export const TICKET_TTL_MS = 5 * 60 * 1000;
export const LINK_TTL_MS = 24 * 60 * 60 * 1000;

// Cloudflare's free plan refuses request bodies over 100 MB.
export const MAX_FILE_BYTES = 100 * 1000 * 1000;

export type Ticket = {
  op: "put" | "get" | "del";
  id: string;
  exp: number;
  max: number;
  name?: string;
  type?: string;
};

export function signTicket(key: Uint8Array, ticket: Ticket): string {
  const payload = base64url(new TextEncoder().encode(JSON.stringify(ticket)));
  return `${payload}.${base64url(hmac(sha256, key, new TextEncoder().encode(payload)))}`;
}

export function issueTicket(ticket: Omit<Ticket, "exp" | "max"> & { max?: number }, now: number): string {
  const ttl = ticket.op === "get" ? LINK_TTL_MS : TICKET_TTL_MS;
  return signTicket(ticketKey(), { op: ticket.op, id: ticket.id, exp: now + ttl, max: ticket.max ?? 0, name: ticket.name, type: ticket.type });
}

// BLOB_URL is where the blob service runs, as Convex reaches it (for deletes).
export function blobUrl(): string {
  const url = env().BLOB_URL;
  if (!url) throw new ConvexError("BLOB_URL is not set.");
  return url.replace(/\/$/, "");
}

function ticketKey(): Uint8Array {
  const raw = env().BLOB_TICKET_KEY;
  const key = raw ? Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)) : new Uint8Array();
  if (key.length < 32) throw new ConvexError("BLOB_TICKET_KEY is not set.");
  return key;
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
