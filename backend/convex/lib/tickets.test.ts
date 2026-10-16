import { expect, test } from "vitest";
import { signTicket } from "./tickets";

// The same ticket is verified in ../blobstore/server_test.go (TestTicketFromConvex),
// so the two implementations can't drift apart.
test("matches the ticket the Go service accepts", () => {
  const key = new Uint8Array(32).fill(1);
  expect(signTicket(key, { op: "get", id: "j97abc123def456ghi789", exp: 1_700_000_060_000, max: 0 })).toBe(
    "eyJvcCI6ImdldCIsImlkIjoiajk3YWJjMTIzZGVmNDU2Z2hpNzg5IiwiZXhwIjoxNzAwMDAwMDYwMDAwLCJtYXgiOjB9.dYJQvm00Z5TXmkrSQDNYNsEzRDMnjQ4kmMWQ2847fpM",
  );
});
