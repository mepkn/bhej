import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { requireUserId } from "./lib/access";
import { blobUrl, issueTicket, MAX_FILE_BYTES } from "./lib/tickets";

export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const ABANDONED_UPLOAD_MS = 60 * 60 * 1000;
export const MAX_TEXT_CHARS = 100_000;
const FEED_SIZE = 200;

const device = v.string();

/** The newest drops, with a 24-hour download link on each ready file. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const drops = await ctx.db
      .query("drops")
      .withIndex("by_user_createdAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(FEED_SIZE);
    // Rounded so the query result (and its links) stays cacheable for an hour.
    const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    return drops.map((d) => ({
      _id: d._id,
      kind: d.kind,
      status: d.status,
      name: d.name,
      size: d.size,
      type: d.type,
      text: d.text,
      device: d.device,
      pinned: d.pinned,
      createdAt: d.createdAt,
      expiresAt: d.pinned ? null : d.createdAt + KEEP_MS,
      url:
        d.kind === "file" && d.status === "ready"
          ? `/files/${d._id}?t=${issueTicket({ op: "get", id: d._id, name: d.name, type: d.type }, now)}`
          : null,
    }));
  },
});

export const addText = mutation({
  args: { text: v.string(), device },
  handler: async (ctx, { text, device }) => {
    return await insertText(ctx, await requireUserId(ctx), text, device);
  },
});

/** A text drop; shared with kunji's send_text. */
export async function insertText(ctx: MutationCtx, userId: Id<"users">, text: string, device: string) {
  if (!text.trim()) throw new ConvexError("Nothing to send.");
  if (text.length > MAX_TEXT_CHARS) throw new ConvexError("Text is too long; send it as a file.");
  return await ctx.db.insert("drops", {
    userId,
    kind: "text",
    status: "ready",
    name: "",
    size: new TextEncoder().encode(text).length,
    type: "text/plain",
    text,
    device: device.slice(0, 40),
    pinned: false,
    createdAt: Date.now(),
  });
}

/** Reserves a drop and returns a ticket to PUT its bytes to /files/<id>. */
export const startUpload = mutation({
  args: { name: v.string(), size: v.number(), type: v.string(), device },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (args.size > MAX_FILE_BYTES) throw new ConvexError("Files can be up to 100 MB.");
    const now = Date.now();
    const id = await ctx.db.insert("drops", {
      userId,
      kind: "file",
      status: "uploading",
      name: args.name.slice(0, 255) || "file",
      size: args.size,
      type: args.type.slice(0, 100),
      device: args.device.slice(0, 40),
      pinned: false,
      createdAt: now,
    });
    return { id, ticket: issueTicket({ op: "put", id, max: args.size }, now) };
  },
});

export const finishUpload = mutation({
  args: { id: v.id("drops") },
  handler: async (ctx, { id }) => {
    const drop = await getOwnedDrop(ctx, id);
    // Moved to now, so the feed shows it when it actually arrived.
    await ctx.db.patch(drop._id, { status: "ready", createdAt: Date.now() });
  },
});

export const setPinned = mutation({
  args: { id: v.id("drops"), pinned: v.boolean() },
  handler: async (ctx, { id, pinned }) => {
    await setDropPinned(ctx, await getOwnedDrop(ctx, id), pinned);
  },
});

/** Shared with kunji's set_drop_pinned. */
export async function setDropPinned(ctx: MutationCtx, drop: Doc<"drops">, pinned: boolean) {
  // Unpinning restarts the clock, so an old drop isn't deleted at once.
  await ctx.db.patch(drop._id, pinned ? { pinned } : { pinned, createdAt: Date.now() });
}

export const remove = mutation({
  args: { id: v.id("drops") },
  handler: async (ctx, { id }) => {
    await removeDrop(ctx, await getOwnedDrop(ctx, id));
  },
});

/** Hourly: drops older than KEEP_MS (unless pinned) and uploads that never finished. */
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const old = await ctx.db
      .query("drops")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", now - ABANDONED_UPLOAD_MS))
      .take(500);
    let removed = 0;
    for (const drop of old) {
      const expired = !drop.pinned && drop.createdAt < now - KEEP_MS;
      if (expired || drop.status === "uploading") {
        await removeDrop(ctx, drop);
        removed++;
      }
    }
    return removed;
  },
});

export const deleteBlob = internalAction({
  args: { id: v.id("drops") },
  handler: async (_ctx, { id }) => {
    const res = await fetch(`${blobUrl()}/files/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Ticket ${issueTicket({ op: "del", id }, Date.now())}` },
    });
    if (!res.ok) throw new Error(`Blob delete failed: ${res.status}`);
  },
});

async function getOwnedDrop(ctx: MutationCtx, id: Id<"drops">): Promise<Doc<"drops">> {
  const userId = await requireUserId(ctx);
  const drop = await ctx.db.get(id);
  // Missing and foreign drops look the same to the caller.
  if (drop === null || drop.userId !== userId) throw new ConvexError("Not found.");
  return drop;
}

async function removeDrop(ctx: MutationCtx, drop: Doc<"drops">) {
  await ctx.db.delete(drop._id);
  if (drop.kind === "file") await ctx.scheduler.runAfter(0, internal.drops.deleteBlob, { id: drop._id });
}
