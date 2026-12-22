/**
 * The WebSocket protocol shared by browser and server.
 *
 * Every message is JSON with a `t` (type) field. Both sides validate every
 * incoming message with these zod schemas, so a malformed or malicious message
 * is rejected before any code touches it, and TypeScript types are derived
 * from the same schemas (one source of truth).
 */
import { z } from "zod";
import type { Op } from "@collab/crdt";

/** Limits. Kept here so client and server agree. */
export const LIMITS = {
  /** Max ops in one batch. The client splits bigger edits (a big paste) into several batches. */
  maxOpsPerBatch: 500,
  /** Max size of one WebSocket message in bytes. */
  maxMessageBytes: 512 * 1024,
  /** Max length of a site id. */
  maxSiteLength: 32,
} as const;

const site = z.string().min(1).max(LIMITS.maxSiteLength).regex(/^[A-Za-z0-9_-]+$/);

export const idSchema = z.object({
  counter: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  site,
});

export const insertOpSchema = z.object({
  type: z.literal("insert"),
  id: idSchema,
  after: idSchema.nullable(),
  // Exactly one UTF-16 code unit per op (see DECISIONS.md D14).
  value: z.string().length(1),
});

export const deleteOpSchema = z.object({
  type: z.literal("delete"),
  id: idSchema,
});

export const opSchema = z.discriminatedUnion("type", [insertOpSchema, deleteOpSchema]);
const opsSchema = z.array(opSchema).min(1).max(LIMITS.maxOpsPerBatch);

const docId = z.string().min(1).max(64);
const anchor = idSchema.nullable();

// ---------------------------------------------------------------------------
// Client -> server
// ---------------------------------------------------------------------------

export const clientMessageSchema = z.discriminatedUnion("t", [
  /** First message after connecting. lastSeq = 0 means "send me everything". */
  z.object({ t: z.literal("hello"), docId, site, lastSeq: z.number().int().min(0) }),
  /** A batch of local edits. batchId lets the server acknowledge this exact batch. */
  z.object({ t: z.literal("ops"), batchId: z.string().min(1).max(64), ops: opsSchema }),
  /** My cursor/selection, as CRDT anchors (null = start of document). */
  z.object({ t: z.literal("presence"), anchor, head: anchor }),
]);

// ---------------------------------------------------------------------------
// Server -> client
// ---------------------------------------------------------------------------

const batchSchema = z.object({ seq: z.number().int().positive(), ops: z.array(opSchema) });
const roleSchema = z.enum(["owner", "editor", "viewer"]);
const peerSchema = z.object({
  clientId: z.string(),
  name: z.string(),
  color: z.string(),
});

export const serverMessageSchema = z.discriminatedUnion("t", [
  /**
   * Reply to hello. Either a full snapshot (ops that rebuild the document)
   * or only the batches after the client's lastSeq. `seq` is the latest
   * sequence number included.
   */
  z.object({
    t: z.literal("sync"),
    seq: z.number().int().min(0),
    snapshot: z.array(opSchema).nullable(),
    batches: z.array(batchSchema),
    clientId: z.string(),
    role: roleSchema,
  }),
  /** Someone else's batch, now saved as number `seq`. */
  z.object({ t: z.literal("ops"), seq: z.number().int().positive(), ops: z.array(opSchema) }),
  /** Your batch `batchId` was saved as number `seq`. */
  z.object({ t: z.literal("ack"), batchId: z.string(), seq: z.number().int().min(0) }),
  /** Another user's cursor. */
  z.object({ t: z.literal("presence"), clientId: z.string(), anchor, head: anchor }),
  /** Everyone currently in the document (including you). */
  z.object({ t: z.literal("peers"), peers: z.array(peerSchema) }),
  z.object({ t: z.literal("error"), code: z.string(), message: z.string() }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type Batch = z.infer<typeof batchSchema>;
export type Role = z.infer<typeof roleSchema>;
export type Peer = z.infer<typeof peerSchema>;

/** Parse raw text into a message, or return null if it's invalid. */
export function parseClientMessage(raw: string): ClientMessage | null {
  return parseWith(clientMessageSchema, raw);
}

export function parseServerMessage(raw: string): ServerMessage | null {
  return parseWith(serverMessageSchema, raw);
}

function parseWith<T>(schema: z.ZodType<T>, raw: string): T | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = schema.safeParse(data);
  return result.success ? result.data : null;
}

// Compile-time check: a validated op is assignable to the CRDT's Op type.
const _opCompat = (o: z.infer<typeof opSchema>): Op => o;
void _opCompat;
