import { describe, expect, test } from "vitest";
import { deviceName, formatAgo, formatBytes, formatLeft, linkify } from "./format";

describe("formatBytes", () => {
  test.each([
    [0, "0 B"],
    [999, "999 B"],
    [1500, "1.5 KB"],
    [20_000_000, "20 MB"],
    [1_234_567, "1.2 MB"],
    [2_500_000_000, "2.5 GB"],
  ])("%d → %s", (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

test("formatAgo", () => {
  const now = 10_000_000_000;
  expect(formatAgo(now - 10_000, now)).toBe("just now");
  expect(formatAgo(now - 5 * 60_000, now)).toBe("5 min ago");
  expect(formatAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
  expect(formatAgo(now - 2 * 86_400_000, now)).toBe("2 d ago");
});

test("formatLeft", () => {
  expect(formatLeft(6 * 86_400_000, 0)).toBe("6 d left");
  expect(formatLeft(5 * 3_600_000, 0)).toBe("5 h left");
  expect(formatLeft(-1, 0)).toBe("0 h left");
});

test("deviceName", () => {
  expect(deviceName("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130")).toBe("Android");
  expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari")).toBe("Mac");
  expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130")).toBe("Windows");
  expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("iPhone");
});

test("linkify keeps trailing punctuation out of links", () => {
  expect(linkify("see https://example.com/a?b=1. ok")).toEqual([
    { text: "see " },
    { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
    { text: ". ok" },
  ]);
  expect(linkify("no links")).toEqual([{ text: "no links" }]);
});
