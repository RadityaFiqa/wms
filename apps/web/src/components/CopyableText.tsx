import React from "react";
import { toast } from "sonner";

interface CopyableTextProps {
  /** Text copied to the clipboard; nothing happens when empty */
  value?: string | null;
  /** Label used in the toast, e.g. "Plat nomor" */
  label?: string;
  className?: string;
  children?: React.ReactNode;
}

async function copyToClipboard(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback for non-secure contexts (e.g. app opened via LAN IP over http)
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!ok) throw new Error("copy failed");
}

/** Inline text that copies its value to the clipboard when clicked. */
export function CopyableText({
  value,
  label = "Teks",
  className,
  children,
}: CopyableTextProps) {
  const text = value?.trim();

  if (!text) {
    return <span className={className}>{children ?? "-"}</span>;
  }

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await copyToClipboard(text);
      toast.success(`${label} disalin: ${text}`);
    } catch {
      toast.error(`Gagal menyalin ${label.toLowerCase()}.`);
    }
  };

  return (
    <span
      role="button"
      tabIndex={0}
      title={`Klik untuk menyalin ${label.toLowerCase()}`}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleClick(e as unknown as React.MouseEvent);
        }
      }}
      className={`cursor-copy hover:underline decoration-dotted underline-offset-2 ${className ?? ""}`}
    >
      {children ?? text}
    </span>
  );
}
