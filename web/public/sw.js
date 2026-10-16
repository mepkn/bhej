// Drop's service worker. Its one job is the Android share sheet: the manifest's
// share_target POSTs the shared files and text to /share, which has no server
// behind it. The worker keeps them in a cache and opens the app at
// /?share=<id>; the app reads them from there (src/lib/share-inbox.ts) and
// uploads them. Everything else goes to the network untouched.
const INBOX = "share-inbox";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && url.pathname === "/share") {
    event.respondWith(receiveShare(event.request));
  }
});

async function receiveShare(request) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try {
    const form = await request.formData();
    const cache = await caches.open(INBOX);
    const files = form.getAll("files").filter((f) => f instanceof File && f.size > 0);
    const text = ["title", "text", "url"]
      .map((k) => form.get(k))
      .filter((v) => typeof v === "string" && v.trim())
      .filter((v, i, all) => all.indexOf(v) === i) // apps often repeat the url in text
      .join("\n");
    const names = [];
    for (const [i, file] of files.entries()) {
      const key = `/share-inbox/${id}/${i}`;
      await cache.put(key, new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream", "X-Name": encodeURIComponent(file.name) } }));
      names.push(key);
    }
    await cache.put(`/share-inbox/${id}`, Response.json({ text, files: names }));
  } catch (err) {
    console.error("share failed", err);
  }
  return Response.redirect(`/?share=${id}`, 303);
}
