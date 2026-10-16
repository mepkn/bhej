import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, Copy, Download, File, FileText, Film, Image, Music, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import { Button } from "@/components/ui/button";
import { formatAgo, formatBytes, formatLeft, linkify } from "@/lib/format";
import { cn } from "@/lib/utils";

export type Drop = FunctionReturnType<typeof api.drops.list>[number];

const PREVIEWABLE = /^image\/(png|jpeg|gif|webp|avif)$/;

export function DropItem({ drop, now }: { drop: Drop; now: number }) {
  const setPinned = useMutation(api.drops.setPinned);
  const remove = useMutation(api.drops.remove);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(drop.text ?? "");
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const meta = [
    drop.kind === "file" ? formatBytes(drop.size) : null,
    drop.device,
    formatAgo(drop.createdAt, now),
    drop.expiresAt === null ? "kept" : formatLeft(drop.expiresAt, now),
  ].filter(Boolean);

  const long = (drop.text?.length ?? 0) > 400 || (drop.text?.split("\n").length ?? 0) > 6;

  return (
    <li className="group rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-start gap-3">
        {drop.kind === "file" && drop.url && PREVIEWABLE.test(drop.type) ? (
          <a href={`${drop.url}&inline`} target="_blank" rel="noreferrer" className="shrink-0">
            <img
              src={`${drop.url}&inline`}
              alt=""
              loading="lazy"
              className="size-12 rounded-lg border object-cover bg-muted"
            />
          </a>
        ) : (
          <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <KindIcon kind={drop.kind} type={drop.type} />
          </div>
        )}

        <div className="min-w-0 flex-1">
          {drop.kind === "file" ? (
            <p className="truncate font-medium" title={drop.name}>
              {drop.name}
            </p>
          ) : (
            <p className={cn("whitespace-pre-wrap break-words text-sm", !expanded && long && "line-clamp-6")}>
              {linkify(drop.text ?? "").map((part, i) =>
                part.href ? (
                  <a key={i} href={part.href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                    {part.text}
                  </a>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
            </p>
          )}
          {long && (
            <button className="mt-1 text-xs text-primary hover:underline" onClick={() => setExpanded(!expanded)}>
              {expanded ? "Show less" : "Show all"}
            </button>
          )}
          <p className="mt-0.5 text-xs text-muted-foreground">{meta.join(" · ")}</p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {drop.kind === "file" && drop.url && (
            <Button
              render={<a href={drop.url} download={drop.name} />}
              nativeButton={false}
              variant="secondary"
              size="icon-lg"
              aria-label="Download"
              title="Download"
            >
              <Download />
            </Button>
          )}
          {drop.kind === "text" && (
            <Button variant="secondary" size="icon-lg" aria-label="Copy" title="Copy" onClick={copy}>
              {copied ? <Check className="text-green-600 dark:text-green-400" /> : <Copy />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={drop.pinned ? "Unpin" : "Pin (keep)"}
            title={drop.pinned ? "Unpin" : "Pin: keep past 7 days"}
            onClick={() => setPinned({ id: drop._id, pinned: !drop.pinned })}
            className={cn(drop.pinned && "text-primary")}
          >
            {drop.pinned ? <PinOff /> : <Pin />}
          </Button>
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Delete"
            title="Delete"
            onClick={() => remove({ id: drop._id })}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 />
          </Button>
        </div>
      </div>
    </li>
  );
}

function KindIcon({ kind, type }: { kind: Drop["kind"]; type: string }) {
  if (kind === "text") return <FileText className="size-5" />;
  if (type.startsWith("image/")) return <Image className="size-5" />;
  if (type.startsWith("video/")) return <Film className="size-5" />;
  if (type.startsWith("audio/")) return <Music className="size-5" />;
  return <File className="size-5" />;
}
