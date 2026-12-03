import { useCallback, useEffect, useRef, useState } from "react";
import { useDocumentGenerator } from "@/hooks/useDocumentGenerator";

export type LivePreviewStatus = "idle" | "waiting" | "rendering" | "ready" | "error";

const DEBOUNCE_MS = 1200;

/** Turns an axios blob error body back into the API message */
async function errorMessage(err: any): Promise<string> {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const json = JSON.parse(await data.text());
      const msg = Array.isArray(json.message) ? json.message.join(", ") : json.message;
      if (msg) return msg;
    } catch {
      // not JSON
    }
  }
  return err?.response?.data?.message || err?.message || "Gagal membuat preview.";
}

/**
 * Re-renders the template a moment after the user stops typing. Older
 * requests are aborted so only the latest values are shown, and the previous
 * PDF stays visible while the next one renders.
 */
export function useDocumentLivePreview(params: {
  templateUuid: string;
  values: Record<string, any>;
  enabled: boolean;
}) {
  const { renderLivePreview } = useDocumentGenerator();
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<LivePreviewStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  const replaceUrl = (next: string | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = next;
    setUrl(next);
  };

  const render = useCallback(
    async (templateUuid: string, values: Record<string, any>) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus("rendering");
      try {
        const blob = await renderLivePreview(
          { templateId: templateUuid, placeholder: values },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        replaceUrl(URL.createObjectURL(new Blob([blob], { type: "application/pdf" })));
        setError(null);
        setStatus("ready");
        setUpdatedAt(new Date());
      } catch (err: any) {
        if (controller.signal.aborted || err?.code === "ERR_CANCELED") return;
        setError(await errorMessage(err));
        setStatus("error");
      }
    },
    [renderLivePreview],
  );

  // Stable key so re-renders with equal values do not trigger a new preview
  const valuesKey = JSON.stringify(params.values);

  useEffect(() => {
    if (!params.enabled || !params.templateUuid) {
      abortRef.current?.abort();
      setStatus("idle");
      return;
    }
    setStatus((s) => (s === "rendering" ? s : "waiting"));
    const timer = setTimeout(() => {
      render(params.templateUuid, JSON.parse(valuesKey));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [params.enabled, params.templateUuid, valuesKey, render]);

  // A different template must not keep showing the old document
  useEffect(() => {
    replaceUrl(null);
    setError(null);
    setUpdatedAt(null);
  }, [params.templateUuid]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const refresh = useCallback(() => {
    if (params.templateUuid) render(params.templateUuid, JSON.parse(valuesKey));
  }, [params.templateUuid, valuesKey, render]);

  return { url, status, error, updatedAt, refresh };
}
