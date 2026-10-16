import { useMutation } from "convex/react";
import { useCallback, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const MAX_FILE_BYTES = 100 * 1000 * 1000; // backend/convex/lib/tickets.ts

export type Upload = {
  key: string;
  name: string;
  size: number;
  loaded: number;
  state: "uploading" | "failed";
  error?: string;
};

const ATTEMPTS = 4;

/**
 * Uploads files: Convex reserves a drop and signs a ticket, the bytes go to
 * the blob service at /files/<id>, then Convex marks the drop ready and every
 * device sees it. Network failures are retried with backoff; a failed upload
 * stays in the list with a retry button. Finished uploads leave the list (the
 * feed shows them).
 */
export function useUploads(device: string) {
  const startUpload = useMutation(api.drops.startUpload);
  const finishUpload = useMutation(api.drops.finishUpload);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const files = useRef(new Map<string, File>());

  const update = useCallback((key: string, patch: Partial<Upload> | null) => {
    setUploads((list) =>
      patch === null ? list.filter((u) => u.key !== key) : list.map((u) => (u.key === key ? { ...u, ...patch } : u)),
    );
  }, []);

  const run = useCallback(
    async (key: string) => {
      const file = files.current.get(key);
      if (!file) return;
      update(key, { state: "uploading", loaded: 0, error: undefined });
      try {
        if (file.size > MAX_FILE_BYTES) throw new UploadError("Larger than 100 MB.");
        const { id, ticket } = await startUpload({ name: file.name, size: file.size, type: file.type, device });
        await putWithRetry(id, ticket, file, (loaded) => update(key, { loaded }));
        await finishUpload({ id });
        files.current.delete(key);
        update(key, null);
      } catch (err) {
        update(key, { state: "failed", error: err instanceof UploadError ? err.message : "Upload failed." });
        console.error(err);
      }
    },
    [device, startUpload, finishUpload, update],
  );

  const send = useCallback(
    (list: File[]) => {
      for (const file of list) {
        const key = crypto.randomUUID();
        files.current.set(key, file);
        setUploads((u) => [...u, { key, name: file.name, size: file.size, loaded: 0, state: "uploading" }]);
        void run(key);
      }
    },
    [run],
  );

  const retry = useCallback((key: string) => void run(key), [run]);
  const dismiss = useCallback(
    (key: string) => {
      files.current.delete(key);
      update(key, null);
    },
    [update],
  );

  return { uploads, send, retry, dismiss };
}

class UploadError extends Error {}

async function putWithRetry(id: Id<"drops">, ticket: string, file: File, onProgress: (loaded: number) => void) {
  for (let attempt = 1; ; attempt++) {
    const status = await put(id, ticket, file, onProgress);
    // 409: an earlier attempt's bytes arrived but its response was lost.
    if (status === 201 || status === 409) return;
    if (status === 413) throw new UploadError("Too large for the server.");
    if (status === 403) throw new UploadError("Upload link expired; retry.");
    if (attempt >= ATTEMPTS) throw new UploadError(status === 0 ? "No connection." : `Server error (${status}).`);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
  }
}

/** XHR rather than fetch, for upload progress. Resolves with the status (0 = network error). */
function put(id: string, ticket: string, file: File, onProgress: (loaded: number) => void): Promise<number> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/files/${id}`);
    xhr.setRequestHeader("Authorization", `Ticket ${ticket}`);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => resolve(0);
    xhr.ontimeout = () => resolve(0);
    xhr.timeout = 5 * 60 * 1000;
    xhr.send(file);
  });
}
