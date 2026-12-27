"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { ChevronDown, ChevronUp, FileDown, GripVertical, Layers, Loader2, RotateCcw } from "lucide-react";
import type { TagihanMergeItem, TagihanMergeState } from "@bulog-wms/schema";
import { mergeTagihanDocuments, useTagihanMerge } from "@/hooks/useTagihanDocuments";
import {
  TagihanDocumentModalShell,
  modalButton,
} from "@/components/finance/tagihan/documents/TagihanDocumentModalShell";

interface MergeDocumentsModalProps {
  tagihanUuid: string;
  canMerge: boolean;
  onClose: () => void;
}

const STEPS = ["Pilih & Urutkan"];

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || to >= items.length) return items;
  const next = items.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Choose and order the documents of a Tagihan, then combine them into one PDF */
export function MergeDocumentsModal(props: MergeDocumentsModalProps) {
  const { state, isRefreshing, error } = useTagihanMerge(props.tagihanUuid);

  if (state && !isRefreshing) return <MergeForm {...props} state={state} />;
  return (
    <TagihanDocumentModalShell
      title="Gabungkan Dokumen"
      icon={<Layers className="h-4 w-4" />}
      steps={STEPS}
      currentStep={0}
      onClose={props.onClose}
      footer={
        <button type="button" onClick={props.onClose} className={modalButton.secondary}>
          Tutup
        </button>
      }
    >
      <p className="py-10 text-center text-xs text-slate-500">
        {error && !isRefreshing ? "Gagal memuat daftar dokumen. Tutup lalu coba lagi." : "Memuat daftar dokumen..."}
      </p>
    </TagihanDocumentModalShell>
  );
}

function MergeForm({ tagihanUuid, canMerge, onClose, state }: MergeDocumentsModalProps & { state: TagihanMergeState }) {
  const [items, setItems] = useState(state.items);
  const [merging, setMerging] = useState(false);
  const [result, setResult] = useState<{ downloadUrl: string; pageCount: number } | null>(null);
  // A small distance keeps clicks on the grip from starting a drag
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const change = (next: TagihanMergeItem[]) => {
    setItems(next);
    setResult(null);
  };
  const indexOf = (key: unknown) => items.findIndex((i) => i.key === key);
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over) change(moveItem(items, indexOf(active.id), indexOf(over.id)));
  };
  const resetOrder = () =>
    change(items.slice().sort((a, b) => state.defaultOrder.indexOf(a.key) - state.defaultOrder.indexOf(b.key)));

  const includedCount = items.filter((i) => i.included).length;

  const handleMerge = async () => {
    setMerging(true);
    const toastId = toast.loading("Menggabungkan dokumen...");
    try {
      const merged = await mergeTagihanDocuments(tagihanUuid, {
        items: items.map(({ key, included }) => ({ key, included })),
      });
      setResult(merged);
      toast.success(`${includedCount} dokumen digabung menjadi ${merged.pageCount} halaman.`, { id: toastId });
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal menggabungkan dokumen.", { id: toastId });
    } finally {
      setMerging(false);
    }
  };

  const downloadUrl = result?.downloadUrl ?? state.merged?.downloadUrl;

  return (
    <TagihanDocumentModalShell
      title="Gabungkan Dokumen"
      subtitle="Satu PDF sesuai urutan di bawah, tersimpan di Supporting Files"
      icon={<Layers className="h-4 w-4" />}
      steps={STEPS}
      currentStep={0}
      onClose={onClose}
      footer={
        <>
          {downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noreferrer"
              className="mr-auto text-xs font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5"
            >
              <FileDown className="h-4 w-4" />
              {result ? `Unduh hasil (${result.pageCount} halaman)` : "Unduh hasil sebelumnya"}
            </a>
          )}
          <button type="button" onClick={onClose} className={modalButton.secondary}>
            Tutup
          </button>
          {canMerge && (
            <button
              type="button"
              disabled={merging || includedCount === 0}
              onClick={handleMerge}
              className={modalButton.primary}
            >
              {merging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
              Gabungkan {includedCount} dokumen
            </button>
          )}
        </>
      }
    >
      {state.merged && !result && (
        <p className="text-xs text-slate-500">
          Terakhir digabung {new Date(state.merged.generatedAt).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}.
          {state.merged.isOutdated && (
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {" "}
              Ada dokumen yang lebih baru, gabungkan ulang untuk memperbaruinya.
            </span>
          )}
        </p>
      )}

      {items.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-500">Belum ada dokumen yang bisa digabungkan.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">Geser untuk mengatur urutan. Lepas centang untuk tidak menyertakan.</p>
            <button
              type="button"
              onClick={resetOrder}
              className="shrink-0 text-[11px] font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" /> Urutan awal
            </button>
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <ol className="space-y-1.5">
              {items.map((item, i) => (
                <MergeRow
                  key={item.key}
                  item={item}
                  position={items.slice(0, i + 1).filter((x) => x.included).length}
                  isFirst={i === 0}
                  isLast={i === items.length - 1}
                  onToggle={() => change(items.map((x) => (x.key === item.key ? { ...x, included: !x.included } : x)))}
                  onMove={(offset) => change(moveItem(items, i, i + offset))}
                />
              ))}
            </ol>
          </DndContext>
        </div>
      )}

      {state.missing.length > 0 && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">
          <span className="font-bold">Belum dibuat, jadi tidak ikut:</span> {state.missing.join(", ")}.
        </p>
      )}
      {state.unsupported.length > 0 && (
        <p className="text-[11px] text-slate-500">
          <span className="font-bold">Tidak bisa digabung</span> (hanya PDF, JPG, dan PNG): {state.unsupported.join(", ")}.
        </p>
      )}
    </TagihanDocumentModalShell>
  );
}

function MergeRow({
  item,
  position,
  isFirst,
  isLast,
  onToggle,
  onMove,
}: {
  item: TagihanMergeItem;
  position: number;
  isFirst: boolean;
  isLast: boolean;
  onToggle: () => void;
  onMove: (offset: -1 | 1) => void;
}) {
  const { listeners, setNodeRef: setDragRef, transform, isDragging } = useDraggable({ id: item.key });
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: item.key });
  const arrowClass =
    "p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed";

  return (
    <li ref={setDropRef}>
      <div
        ref={setDragRef}
        style={transform ? { transform: `translateY(${transform.y}px)` } : undefined}
        className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border bg-white dark:bg-slate-900 ${
          isDragging
            ? "relative z-10 border-emerald-500 shadow-lg"
            : isOver
              ? "border-emerald-500"
              : "border-slate-200 dark:border-slate-800"
        } ${item.included ? "" : "opacity-55"}`}
      >
        {/* Pointer only: the arrows do the same from the keyboard */}
        <span {...listeners} className="cursor-grab active:cursor-grabbing touch-none text-slate-400" title="Geser" aria-hidden>
          <GripVertical className="h-4 w-4" />
        </span>
        <input
          type="checkbox"
          checked={item.included}
          onChange={onToggle}
          aria-label={`Sertakan ${item.title}`}
          className="accent-emerald-600"
        />
        <span className="w-5 text-center text-[11px] font-bold text-slate-400 tabular-nums">
          {item.included ? position : "–"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100 break-words">{item.title}</span>
          {item.detail && <span className="block text-[11px] text-slate-500 break-words">{item.detail}</span>}
        </span>
        <button type="button" disabled={isFirst} onClick={() => onMove(-1)} aria-label={`Naikkan ${item.title}`} className={arrowClass}>
          <ChevronUp className="h-4 w-4" />
        </button>
        <button type="button" disabled={isLast} onClick={() => onMove(1)} aria-label={`Turunkan ${item.title}`} className={arrowClass}>
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}
