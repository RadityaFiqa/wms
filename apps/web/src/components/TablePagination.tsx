"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

interface TablePaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

/**
 * Page numbers to show: first, last and the pages around the current one.
 * `null` marks a gap; a gap of a single page shows that page instead.
 */
function getPageItems(page: number, totalPages: number): (number | null)[] {
  // Keep three neighbouring pages visible at both ends too: 1 2 3 … 20
  const start = Math.max(1, Math.min(page - 1, totalPages - 2));
  const end = Math.min(totalPages, Math.max(page + 1, 3));

  const pages = new Set([1, totalPages]);
  for (let p = start; p <= end; p++) pages.add(p);

  const items: (number | null)[] = [];
  let previous = 0;
  for (const p of [...pages].sort((a, b) => a - b)) {
    if (p - previous === 2) items.push(p - 1);
    else if (p - previous > 2) items.push(null);
    items.push(p);
    previous = p;
  }
  return items;
}

const buttonBase =
  "h-8 min-w-8 px-2 inline-flex items-center justify-center rounded-lg border text-xs font-bold tabular-nums transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const buttonIdle =
  "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 enabled:hover:bg-slate-100 dark:enabled:hover:bg-slate-700";
const buttonActive = "border-blue-600 bg-blue-600 text-white shadow-sm";

/** Table page navigation: < 1 2 3 … last > */
export default function TablePagination({ page, totalPages, onPageChange }: TablePaginationProps) {
  const lastPage = Math.max(1, totalPages || 1);
  const currentPage = Math.min(Math.max(1, page), lastPage);

  return (
    <nav aria-label="Navigasi halaman tabel" className="flex flex-wrap items-center justify-center gap-1">
      <button
        type="button"
        aria-label="Halaman sebelumnya"
        disabled={currentPage <= 1}
        onClick={() => onPageChange(currentPage - 1)}
        className={`${buttonBase} ${buttonIdle}`}
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      {getPageItems(currentPage, lastPage).map((item, index) =>
        item === null ? (
          <span key={`gap-${index}`} aria-hidden="true" className="w-6 text-center text-xs font-bold text-slate-400">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-label={`Halaman ${item}`}
            aria-current={item === currentPage ? "page" : undefined}
            onClick={() => item !== page && onPageChange(item)}
            className={`${buttonBase} ${item === currentPage ? buttonActive : buttonIdle}`}
          >
            {item}
          </button>
        ),
      )}

      <button
        type="button"
        aria-label="Halaman berikutnya"
        disabled={currentPage >= lastPage}
        onClick={() => onPageChange(currentPage + 1)}
        className={`${buttonBase} ${buttonIdle}`}
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
