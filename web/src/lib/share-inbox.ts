// Reads what the Android share sheet handed to the service worker
// (public/sw.js), then clears it, so a reload doesn't upload it twice.
const INBOX = "share-inbox";

export type Shared = { text: string; files: File[] };

export async function takeShared(id: string): Promise<Shared | null> {
  if (!/^[a-z0-9]+$/.test(id) || !("caches" in window)) return null;
  const cache = await caches.open(INBOX);
  const index = await cache.match(`/share-inbox/${id}`);
  if (!index) return null;
  const { text, files: keys } = (await index.json()) as { text: string; files: string[] };
  const files: File[] = [];
  for (const key of keys) {
    const res = await cache.match(key);
    if (!res) continue;
    const name = decodeURIComponent(res.headers.get("X-Name") ?? "") || "file";
    files.push(new File([await res.blob()], name, { type: res.headers.get("Content-Type") ?? "" }));
  }
  // Clear the whole inbox, including anything left by an earlier failed share.
  for (const req of await cache.keys()) await cache.delete(req);
  return { text, files };
}
