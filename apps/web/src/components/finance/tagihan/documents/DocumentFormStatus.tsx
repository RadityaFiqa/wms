"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, Loader2 } from "lucide-react";
import { useAuthStore } from "@/store/auth";

/** Shown instead of a document form while it loads or when it cannot be filled in */
export function DocumentFormStatus({ loading, message }: { loading: boolean; message: string }) {
  const { hasPermission } = useAuthStore();
  if (loading) {
    return (
      <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-600" /> Memuat data...
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 p-4 rounded-xl border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
      <AlertCircle className="h-4 w-4 shrink-0" />
      <p>
        {message}{" "}
        {hasPermission("read", "DocumentTemplate") && (
          <Link href="/document-templates" className="font-bold underline">
            Buka Document Templates
          </Link>
        )}
      </p>
    </div>
  );
}
