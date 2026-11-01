import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import { LogOut, Paperclip, RotateCw, Send, Upload as UploadIcon, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@convex/_generated/api";
import { DropItem } from "@/components/DropItem";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { deviceName, formatBytes } from "@/lib/format";
import { takeShared } from "@/lib/share-inbox";
import { useUploads } from "@/lib/uploads";

const device = deviceName(navigator.userAgent);

export function FeedPage() {
  const drops = useQuery(api.drops.list);
  const addText = useMutation(api.drops.addText);
  const { signOut } = useAuthActions();
  const { uploads, send, retry, dismiss } = useUploads(device);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Opened from the Android share sheet: upload what was shared.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("share");
    if (!id) return;
    history.replaceState(null, "", "/");
    void takeShared(id).then((shared) => {
      if (!shared) return;
      send(shared.files);
      if (shared.text) void addText({ text: shared.text, device });
    });
  }, [send, addText]);

  // Paste files anywhere (screenshots, copied files). Pasted text goes into
  // the text box as usual.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length === 0) return;
      e.preventDefault();
      send(files);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [send]);

  // Drag files anywhere onto the window.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    function enter(e: DragEvent) {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    }
    function leave(e: DragEvent) {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    }
    function over(e: DragEvent) {
      if (hasFiles(e)) e.preventDefault();
    }
    function drop(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      send(Array.from(e.dataTransfer?.files ?? []));
    }
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [send]);

  async function submitText(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await addText({ text, device });
      setText("");
    } finally {
      setSending(false);
    }
  }

  const ready = drops?.filter((d) => d.status === "ready");

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-center gap-2.5 py-2">
        <img src="/favicon.svg?v=2" alt="" className="size-8" />
        <h1 className="text-xl font-bold tracking-tight">Bhej</h1>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{device}</span>
        <Button variant="ghost" size="icon-lg" className="ml-auto text-muted-foreground" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
          <LogOut />
        </Button>
      </header>

      <form onSubmit={submitText} className="mt-3 rounded-2xl border bg-card p-3 shadow-xs">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submitText();
          }}
          placeholder="Type or paste text, a link…"
          rows={2}
          className="min-h-16 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="mt-2 flex items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              send(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <Button type="button" size="lg" variant="secondary" onClick={() => fileInput.current?.click()}>
            <Paperclip /> Files
          </Button>
          <span className="hidden text-xs text-muted-foreground sm:inline">or drop / paste anywhere</span>
          <Button type="submit" size="lg" className="ml-auto" disabled={!text.trim() || sending}>
            {sending ? <Spinner /> : <Send />} Send
          </Button>
        </div>
      </form>

      {uploads.length > 0 && (
        <ul className="mt-4 space-y-2">
          {uploads.map((u) => (
            <li key={u.key} className="rounded-xl border bg-card p-3 shadow-xs">
              <div className="flex items-center gap-3">
                <UploadIcon className="size-4 shrink-0 text-muted-foreground" />
                <p className="min-w-0 flex-1 truncate text-sm font-medium">{u.name}</p>
                {u.state === "uploading" ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {formatBytes(u.loaded)} / {formatBytes(u.size)}
                  </span>
                ) : (
                  <>
                    <span className="text-xs text-destructive">{u.error}</span>
                    <Button variant="ghost" size="icon-sm" aria-label="Retry" onClick={() => retry(u.key)}>
                      <RotateCw />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => dismiss(u.key)}>
                      <X />
                    </Button>
                  </>
                )}
              </div>
              {u.state === "uploading" && <Progress value={u.size ? (u.loaded / u.size) * 100 : 0} className="mt-2" />}
            </li>
          ))}
        </ul>
      )}

      <section className="mt-6">
        {ready === undefined ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5 text-muted-foreground" />
          </div>
        ) : ready.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Nothing here yet. Send a file or some text and it shows up on all your devices.
          </p>
        ) : (
          <ul className="space-y-2">
            {ready.map((d) => (
              <DropItem key={d._id} drop={d} now={now} />
            ))}
          </ul>
        )}
        <p className="mt-6 text-center text-xs text-muted-foreground">Drops are deleted after 7 days unless pinned.</p>
      </section>

      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-primary px-10 py-8 text-lg font-semibold text-primary">
            Drop to send
          </div>
        </div>
      )}
    </div>
  );
}
