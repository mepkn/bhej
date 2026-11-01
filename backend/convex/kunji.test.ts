/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { checkInput, secretMatches } from "./lib/kunji";
import { KEEP_MS } from "./drops";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "kjs_test-secret";
const ME = "me@example.com";

beforeEach(() => {
  vi.stubEnv("KUNJI_SECRET", SECRET);
  vi.stubEnv("ALLOWED_EMAILS", `${ME},stranger@example.com`);
  vi.stubEnv("BLOB_TICKET_KEY", btoa("k".repeat(32)));
  vi.stubEnv("BLOB_URL", "https://bhej.example.com/");
});
afterEach(() => vi.unstubAllEnvs());

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert("users", { email: ME, emailVerificationTime: 1 });
    // An unverified sign-up with someone else's email must never count.
    await ctx.db.insert("users", { email: "other@example.com" });
    const stranger = await ctx.db.insert("users", { email: "stranger@example.com", emailVerificationTime: 1 });
    const now = Date.now();
    const drop = (userId: typeof me, fields: Partial<{ kind: "text" | "file"; status: "uploading" | "ready"; text: string; name: string; pinned: boolean; createdAt: number }>) =>
      ctx.db.insert("drops", {
        userId,
        kind: fields.kind ?? "text",
        status: fields.status ?? "ready",
        name: fields.name ?? "",
        size: fields.text?.length ?? 1234,
        type: fields.kind === "file" ? "image/png" : "text/plain",
        text: fields.text,
        device: "Mac",
        pinned: fields.pinned ?? false,
        createdAt: fields.createdAt ?? now,
      });
    const oldText = await drop(me, { text: "first " + "y".repeat(300), createdAt: now - 3000 });
    const photo = await drop(me, { kind: "file", name: "photo.png", pinned: true, createdAt: now - 2000 });
    const uploading = await drop(me, { kind: "file", name: "half.zip", status: "uploading", createdAt: now - 1500 });
    const link = await drop(me, { text: "https://example.com", createdAt: now - 1000 });
    const theirs = await drop(stranger, { text: "not yours", createdAt: now });
    return { me, oldText, photo, uploading, link, theirs };
  });
  return { t, ...ids };
}

const post = (body: unknown, secret = SECRET) => ({
  method: "POST",
  headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

type T = Awaited<ReturnType<typeof setup>>["t"];
async function call(t: T, tool: string, input: unknown = {}, userEmail = ME) {
  const res = await t.fetch("/kunji/call", post({ tool, input, userEmail }));
  expect(res.status).toBe(200);
  return await res.json();
}

describe("secret check", () => {
  it("compares exactly", async () => {
    expect(await secretMatches(SECRET, SECRET)).toBe(true);
    expect(await secretMatches(SECRET + "x", SECRET)).toBe(false);
    expect(await secretMatches("", "")).toBe(false);
  });

  it.each([
    ["GET", "/kunji/tools"],
    ["POST", "/kunji/access"],
    ["POST", "/kunji/call"],
  ])("%s %s refuses a wrong or missing secret", async (method, path) => {
    const { t } = await setup();
    const body = method === "POST" ? JSON.stringify({ userEmail: ME, tool: "list_drops" }) : undefined;
    expect((await t.fetch(path, { method, headers: { Authorization: "Bearer nope" }, body })).status).toBe(401);
    expect((await t.fetch(path, { method, body })).status).toBe(401);
  });

  it("refuses everything when KUNJI_SECRET is unset", async () => {
    vi.stubEnv("KUNJI_SECRET", "");
    const { t } = await setup();
    expect((await t.fetch("/kunji/tools", { headers: { Authorization: "Bearer " } })).status).toBe(401);
  });
});

describe("checkInput", () => {
  it("checks required keys, types and unknown fields", () => {
    const schema = {
      type: "object" as const,
      properties: { q: { type: "string" as const }, n: { type: "integer" as const } },
      required: ["q"],
      additionalProperties: false as const,
    };
    expect(checkInput(schema, { q: "x", n: 2 })).toBeNull();
    expect(checkInput(schema, {})).toBe('Missing "q".');
    expect(checkInput(schema, { q: "x", n: 1.5 })).toBe('"n" must be an integer.');
    expect(checkInput(schema, { q: "x", z: 1 })).toBe('Unknown field "z".');
    expect(checkInput(schema, [])).toBe("Input must be a JSON object.");
  });
});

describe("GET /kunji/tools", () => {
  it("lists the tools with their schemas", async () => {
    const { t } = await setup();
    const res = await t.fetch("/kunji/tools", { headers: { Authorization: `Bearer ${SECRET}` } });
    const tools = (await res.json()) as { name: string; inputSchema: { type: string } }[];
    expect(tools.map((x) => x.name)).toEqual(["list_drops", "get_drop", "send_text", "set_drop_pinned"]);
    expect(tools.every((x) => x.inputSchema.type === "object" && /^[a-z][a-z0-9_]{0,63}$/.test(x.name))).toBe(true);
  });
});

describe("POST /kunji/access", () => {
  it.each([
    [ME, "ok"],
    ["ME@Example.com ", "ok"],
    ["nobody@example.com", "no_account"],
    ["other@example.com", "no_account"], // unverified
  ])("%s → %s", async (userEmail, status) => {
    const { t } = await setup();
    const res = await t.fetch("/kunji/access", post({ userEmail }));
    expect(await res.json()).toEqual({ status });
  });

  it("is not_allowed once the email leaves ALLOWED_EMAILS", async () => {
    const { t } = await setup();
    vi.stubEnv("ALLOWED_EMAILS", "someone@else.com");
    expect(await (await t.fetch("/kunji/access", post({ userEmail: ME }))).json()).toEqual({ status: "not_allowed" });
  });

  it("is no_account when two verified rows share the email", async () => {
    const { t } = await setup();
    await t.run(async (ctx) => void (await ctx.db.insert("users", { email: ME, emailVerificationTime: 1 })));
    expect(await (await t.fetch("/kunji/access", post({ userEmail: ME }))).json()).toEqual({ status: "no_account" });
  });

  it("needs userEmail", async () => {
    const { t } = await setup();
    expect((await t.fetch("/kunji/access", post({}))).status).toBe(400);
  });
});
describe("POST /kunji/call", () => {
  it("refuses no_account, not_allowed, unknown tools and bad input", async () => {
    const { t } = await setup();
    expect(await call(t, "list_drops", {}, "nobody@example.com")).toMatchObject({ ok: false, error: { code: "no_account" } });
    expect(await call(t, "send_everything")).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    expect(await call(t, "get_drop", {})).toMatchObject({ ok: false, error: { code: "bad_input", message: 'Missing "id".' } });
    expect(await call(t, "list_drops", { kind: "photo" })).toMatchObject({ ok: false, error: { code: "bad_input" } });
    expect(await call(t, "list_drops", { limit: 51 })).toMatchObject({ ok: false, error: { code: "tool_error" } });
    vi.stubEnv("ALLOWED_EMAILS", "someone@else.com");
    expect(await call(t, "list_drops")).toMatchObject({ ok: false, error: { code: "not_allowed" } });
  });

  it("list_drops shows only the user's ready drops, newest first", async () => {
    const { t, oldText, photo, link } = await setup();
    const { result } = await call(t, "list_drops");
    expect(result.drops.map((d: { id: string }) => d.id)).toEqual([link, photo, oldText]);
    expect(result.drops[0]).toMatchObject({ kind: "text", preview: "https://example.com", length: 19, device: "Mac", pinned: false });
    expect(result.drops[1]).toMatchObject({ kind: "file", name: "photo.png", type: "image/png", pinned: true, expiresAt: null });
    expect(result.drops[2].preview).toHaveLength(201);
    expect(Date.parse(result.drops[0].expiresAt) - Date.parse(result.drops[0].createdAt)).toBe(KEEP_MS);
  });

  it("list_drops filters by kind and limits", async () => {
    const { t, photo, link } = await setup();
    expect((await call(t, "list_drops", { kind: "file" })).result.drops.map((d: { id: string }) => d.id)).toEqual([photo]);
    expect((await call(t, "list_drops", { limit: 1 })).result.drops.map((d: { id: string }) => d.id)).toEqual([link]);
  });

  it("get_drop returns a whole text", async () => {
    const { t, oldText } = await setup();
    const { result } = await call(t, "get_drop", { id: oldText });
    expect(result).toMatchObject({ id: oldText, kind: "text", length: 306 });
    expect(result.text).toBe("first " + "y".repeat(300));
    expect(result.preview).toBeUndefined();
  });

  it("get_drop returns a 24-hour download link for a file", async () => {
    const { t, photo } = await setup();
    const { result } = await call(t, "get_drop", { id: photo });
    expect(result).toMatchObject({ kind: "file", name: "photo.png", urlExpiresIn: "24 hours" });
    expect(result.url).toMatch(new RegExp(`^https://bhej\\.example\\.com/files/${photo}\\?t=[\\w-]+\\.[\\w-]+$`));
  });

  it("get_drop refuses other users' drops, unfinished uploads and bad ids alike", async () => {
    const { t, theirs, uploading } = await setup();
    for (const id of [theirs, uploading, "nope"]) {
      expect(await call(t, "get_drop", { id })).toMatchObject({ ok: false, error: { code: "tool_error", message: expect.stringMatching(/^No drop with id/) } });
    }
  });

  it("send_text adds a text drop from kunji, with the app's own limits", async () => {
    const { t } = await setup();
    const { result } = await call(t, "send_text", { text: "Call the bank at 4" });
    expect(result).toMatchObject({ kind: "text", device: "AI (kunji)", preview: "Call the bank at 4", pinned: false });
    expect((await call(t, "list_drops", { limit: 1 })).result.drops[0].id).toBe(result.id);
    expect(await call(t, "send_text", { text: "  " })).toMatchObject({ ok: false, error: { code: "tool_error", message: "Nothing to send." } });
    expect(await call(t, "send_text", { text: "a".repeat(100_001) })).toMatchObject({ ok: false, error: { code: "tool_error" } });
  });

  it("set_drop_pinned pins and unpins only the user's own drops", async () => {
    const { t, link, theirs } = await setup();
    const pinned = (await call(t, "set_drop_pinned", { id: link, pinned: true })).result;
    expect(pinned).toMatchObject({ id: link, pinned: true, expiresAt: null, changed: true });
    expect((await call(t, "set_drop_pinned", { id: link, pinned: true })).result.changed).toBe(false);
    const unpinned = (await call(t, "set_drop_pinned", { id: link, pinned: false })).result;
    expect(unpinned).toMatchObject({ pinned: false, changed: true });
    expect(Date.parse(unpinned.createdAt)).toBeGreaterThanOrEqual(Date.parse(pinned.createdAt));
    expect(await call(t, "set_drop_pinned", { id: theirs, pinned: true })).toMatchObject({ ok: false, error: { code: "tool_error" } });
    expect(await call(t, "set_drop_pinned", { id: link, pinned: "yes" })).toMatchObject({ ok: false, error: { code: "bad_input" } });
  });
});
