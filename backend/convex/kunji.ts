import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { insertText, KEEP_MS, MAX_TEXT_CHARS, setDropPinned } from "./drops";
import { findKunjiUser, type KunjiTool } from "./lib/kunji";
import { blobUrl, issueTicket } from "./lib/tickets";

// Drop's tools for kunji (kunji SPEC.md → App contract). They run as the user
// kunji names and see only that user's drops: list and read them, send a text
// to the user's devices, and pin or unpin one. Nothing deletes or uploads files.

const LIST_LIMIT = 20;
const LIST_MAX = 50;
const PREVIEW = 200;
/** Longest text get_drop returns; longer ones are cut and marked truncated. */
const TEXT_MAX = 100_000;
/** The sending device shown on drops made through kunji. */
const KUNJI_DEVICE = "AI (kunji)";

export const access = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => await findKunjiUser(ctx, email),
});

function summary(d: Doc<"drops">) {
  const base = {
    id: d._id,
    kind: d.kind,
    device: d.device,
    createdAt: new Date(d.createdAt).toISOString(),
    pinned: d.pinned,
    expiresAt: d.pinned ? null : new Date(d.createdAt + KEEP_MS).toISOString(),
  };
  if (d.kind === "file") return { ...base, name: d.name, size: d.size, type: d.type };
  const text = d.text ?? "";
  return {
    ...base,
    preview: text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text,
    length: text.length,
  };
}

export const listDrops = internalQuery({
  args: { userId: v.id("users"), limit: v.number(), kind: v.optional(v.union(v.literal("text"), v.literal("file"))) },
  handler: async (ctx, { userId, limit, kind }) => {
    const drops = [];
    // Newest first; uploads still in progress are left out, as in the feed's links.
    for await (const d of ctx.db
      .query("drops")
      .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
      .order("desc")) {
      if (d.status !== "ready" || (kind && d.kind !== kind)) continue;
      drops.push(summary(d));
      if (drops.length >= limit) break;
    }
    return { drops };
  },
});

/** The user's ready drop with this id; missing and other users' drops look the same. */
async function ownDrop(ctx: QueryCtx, userId: Id<"users">, ref: string): Promise<Doc<"drops">> {
  const id = ctx.db.normalizeId("drops", ref.trim());
  const d = id === null ? null : await ctx.db.get(id);
  if (d === null || d.userId !== userId || d.status !== "ready") {
    throw new ConvexError(`No drop with id "${ref.trim()}". Use list_drops to find one.`);
  }
  return d;
}

export const getDrop = internalQuery({
  args: { userId: v.id("users"), id: v.string() },
  handler: async (ctx, { userId, id: ref }) => {
    const d = await ownDrop(ctx, userId, ref);
    if (d.kind === "file") {
      const ticket = issueTicket({ op: "get", id: d._id, name: d.name, type: d.type }, Date.now());
      return { ...summary(d), url: `${blobUrl()}/files/${d._id}?t=${ticket}`, urlExpiresIn: "24 hours" };
    }
    const text = d.text ?? "";
    const rest = summary(d) as Record<string, unknown>;
    delete rest.preview;
    return {
      ...rest,
      text: text.slice(0, TEXT_MAX),
      ...(text.length > TEXT_MAX && { truncated: true }),
    };
  },
});

export const sendText = internalMutation({
  args: { userId: v.id("users"), text: v.string() },
  handler: async (ctx, { userId, text }) => summary((await ctx.db.get(await insertText(ctx, userId, text, KUNJI_DEVICE)))!),
});

export const setPinned = internalMutation({
  args: { userId: v.id("users"), id: v.string(), pinned: v.boolean() },
  handler: async (ctx, { userId, id, pinned }) => {
    const d = await ownDrop(ctx, userId, id);
    const changed = d.pinned !== pinned;
    if (changed) await setDropPinned(ctx, d, pinned);
    return { ...summary((await ctx.db.get(d._id))!), changed };
  },
});

export const tools: KunjiTool[] = [
  {
    name: "list_drops",
    description:
      "List the user's recent Drop items (files and texts they shared between their own devices), newest first. " +
      "Drops are deleted after 7 days unless pinned. Each has an id, kind (text or file), the sending device, " +
      `when it was sent, pinned and expiresAt; texts add a preview (first ${PREVIEW} characters) and length, files ` +
      "add name, size in bytes and MIME type. Use get_drop with the id for a whole text or a file's download link.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["text", "file"], description: "Only texts or only files (default both)." },
        limit: { type: "integer", description: `How many drops to return, 1–${LIST_MAX} (default ${LIST_LIMIT}).` },
      },
      additionalProperties: false,
    },
    handler: async (ctx, userId, input) => {
      const limit = (input.limit as number | undefined) ?? LIST_LIMIT;
      if (limit < 1 || limit > LIST_MAX) throw new ConvexError(`"limit" must be from 1 to ${LIST_MAX}.`);
      return await ctx.runQuery(internal.kunji.listDrops, { userId, limit, kind: input.kind as "text" | "file" | undefined });
    },
  },
  {
    name: "get_drop",
    description:
      "Read one Drop item by its id from list_drops. A text comes back in full (cut at " +
      `${TEXT_MAX.toLocaleString("en")} characters, marked truncated); a file comes back with its name, size, type ` +
      "and a download link that works for 24 hours (the file itself is not returned).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "The drop's id from list_drops." } },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (ctx, userId, input) => await ctx.runQuery(internal.kunji.getDrop, { userId, id: input.id as string }),
  },
  {
    name: "send_text",
    description:
      "Send a piece of text (a note, a link, a code snippet) to the user's own devices through Drop: it shows up at " +
      `once in the Drop feed on every device they are signed in on, sent from "${KUNJI_DEVICE}". At most ` +
      `${MAX_TEXT_CHARS.toLocaleString("en")} characters; deleted after 7 days unless pinned. Returns the new drop.`,
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "The text to send, as is." } },
      required: ["text"],
      additionalProperties: false,
    },
    handler: async (ctx, userId, input) => await ctx.runMutation(internal.kunji.sendText, { userId, text: input.text as string }),
  },
  {
    name: "set_drop_pinned",
    description:
      "Pin a Drop item so it is kept past the usual 7 days, or unpin it (the 7 days then start again from now). " +
      "Take the id from list_drops. Returns the drop and whether anything changed.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The drop's id from list_drops." },
        pinned: { type: "boolean", description: "true to pin, false to unpin." },
      },
      required: ["id", "pinned"],
      additionalProperties: false,
    },
    handler: async (ctx, userId, input) =>
      await ctx.runMutation(internal.kunji.setPinned, { userId, id: input.id as string, pinned: input.pinned as boolean }),
  },
];
