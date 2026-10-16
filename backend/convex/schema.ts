import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";

export default defineSchema({
  ...authTables,
  // One shared item: a file (bytes on the blob service, named by this id) or
  // a piece of text.
  drops: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("file"), v.literal("text")),
    status: v.union(v.literal("uploading"), v.literal("ready")),
    name: v.string(), // file name, or "" for text
    size: v.number(), // bytes
    type: v.string(), // MIME type, or "" when unknown
    text: v.optional(v.string()),
    device: v.string(), // the sender, e.g. "Android" or "Mac"
    pinned: v.boolean(), // pinned drops are never cleaned up
    createdAt: v.number(),
  })
    .index("by_user_createdAt", ["userId", "createdAt"])
    .index("by_createdAt", ["createdAt"]),
});
