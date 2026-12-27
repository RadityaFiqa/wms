"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { addDays, formatDate, monthDays, monthEnd, monthStart, parseDate, toDateString } from "@/lib/calendar";

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  /** Called with both dates (YYYY-MM-DD), or with two empty strings when cleared */
  onChange: (start: string, end: string) => void;
  placeholder?: string;
  className?: string;
  id?: string;
}

const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString("id-ID", { month: "long" }));
const ARROW_DAYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
/** Space kept between the popup, its field and the edges of the screen */
const GAP = 8;

const getPresets = (today: string): { label: string; start: string; end: string }[] => [
  { label: "Hari ini", start: today, end: today },
  { label: "7 hari terakhir", start: addDays(today, -6), end: today },
  { label: "30 hari terakhir", start: addDays(today, -29), end: today },
  { label: "Bulan ini", start: monthStart(today), end: today },
  { label: "Bulan lalu", start: monthStart(today, -1), end: monthEnd(today, -1) },
  { label: "3 bulan terakhir", start: monthStart(today, -3), end: today },
  { label: "6 bulan terakhir", start: monthStart(today, -6), end: today },
  { label: "1 tahun terakhir", start: monthStart(today, -12), end: today },
  { label: "Tahun ini", start: `${today.slice(0, 4)}-01-01`, end: today },
];

/** Field that opens a calendar to pick a start and end date */
export function DateRangePicker({
  startDate,
  endDate,
  onChange,
  placeholder = "Pilih Rentang Tanggal...",
  className = "",
  id,
}: DateRangePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const fieldRef = useRef<HTMLButtonElement>(null);
  const hasValue = Boolean(startDate || endDate);

  const close = () => {
    setIsOpen(false);
    fieldRef.current?.focus();
  };

  let text = placeholder;
  if (startDate && endDate) {
    text = startDate === endDate ? formatDate(startDate) : `${formatDate(startDate)} – ${formatDate(endDate)}`;
  } else if (hasValue) {
    text = startDate ? `Dari ${formatDate(startDate)}` : `Sampai ${formatDate(endDate)}`;
  }

  return (
    <div className={`relative ${className}`} id={id}>
      <button
        ref={fieldRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className={`w-full flex items-center gap-2 bg-white dark:bg-slate-800 border rounded-xl pl-3 py-2 text-sm text-left transition cursor-pointer focus:outline-none focus-visible:border-blue-500 ${
          hasValue ? "pr-9 text-slate-700 dark:text-slate-200" : "pr-3 text-slate-400 dark:text-slate-500"
        } ${
          isOpen
            ? "border-blue-500 ring-2 ring-blue-500/20"
            : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600"
        }`}
      >
        <CalendarIcon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="truncate">{text}</span>
      </button>
      {hasValue && (
        <button
          type="button"
          aria-label="Reset tanggal"
          title="Reset tanggal"
          onClick={() => onChange("", "")}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {isOpen && (
        <RangeCalendar
          startDate={startDate}
          endDate={endDate}
          fieldRef={fieldRef}
          onClose={close}
          onApply={(start, end) => {
            onChange(start, end);
            close();
          }}
        />
      )}
    </div>
  );
}

interface RangeCalendarProps {
  startDate: string;
  endDate: string;
  fieldRef: React.RefObject<HTMLButtonElement | null>;
  onApply: (start: string, end: string) => void;
  onClose: () => void;
}

/** The popup; nothing changes outside it until the range is applied */
function RangeCalendar({ startDate, endDate, fieldRef, onApply, onClose }: RangeCalendarProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [today] = useState(() => toDateString(new Date()));
  const [monthCount] = useState(() => (window.innerWidth < 720 ? 1 : 2));
  const [start, setStart] = useState(startDate);
  const [end, setEnd] = useState(endDate);
  const [hovered, setHovered] = useState("");
  const [firstMonth, setFirstMonth] = useState(() => monthStart(endDate || startDate || today, 1 - monthCount));
  const [focusDate, setFocusDate] = useState("");

  // Placed on the page itself, so cards and modals that clip their content don't cut it off
  useLayoutEffect(() => {
    const place = () => {
      const popup = popupRef.current;
      const field = fieldRef.current?.getBoundingClientRect();
      if (!popup || !field) return;
      const { offsetWidth: width, offsetHeight: height } = popup;
      const left = Math.min(field.left, document.documentElement.clientWidth - width - GAP);
      const below = field.bottom + GAP;
      const fitsBelow = below + height <= window.innerHeight - GAP;
      const above = field.top - GAP - height;
      const top = fitsBelow || above < GAP ? Math.min(below, window.innerHeight - height - GAP) : above;
      popup.style.left = `${Math.max(GAP, left)}px`;
      popup.style.top = `${Math.max(GAP, top)}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  });

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!popupRef.current?.contains(target) && !fieldRef.current?.contains(target)) onClose();
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [fieldRef, onClose]);

  useEffect(() => {
    popupRef.current?.focus();
  }, []);

  // Arrow keys may move to a month that was just rendered
  useEffect(() => {
    if (focusDate) popupRef.current?.querySelector<HTMLElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate]);

  const pick = (date: string) => {
    if (!start || end) {
      setStart(date);
      setEnd("");
    } else if (date < start) {
      setStart(date);
      setEnd(start);
    } else {
      setEnd(date);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    const date = (event.target as HTMLElement).dataset.date;
    const days = ARROW_DAYS[event.key];
    if (!date || !days) return;
    event.preventDefault();
    const next = addDays(date, days);
    if (next < firstMonth) setFirstMonth(monthStart(next));
    else if (next > monthEnd(firstMonth, monthCount - 1)) setFirstMonth(monthStart(next, 1 - monthCount));
    setFocusDate(next);
  };

  // While only the start is chosen, preview the range up to the hovered day
  const other = end || hovered || start;
  const [from, to] = start && other < start ? [other, start] : [start, other];
  const dayCount = start && end ? Math.round((+parseDate(end) - +parseDate(start)) / 86_400_000) + 1 : 0;

  return createPortal(
    <div
      ref={popupRef}
      role="dialog"
      aria-label="Pilih rentang tanggal"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      // React events also bubble to the parents of the field, e.g. a modal backdrop
      onClick={(e) => e.stopPropagation()}
      className="fixed z-[70] flex max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] flex-col overflow-auto rounded-2xl border border-slate-200 bg-white text-slate-700 shadow-2xl outline-none sm:flex-row dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
    >
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-100 p-2 sm:w-40 sm:flex-col sm:border-b-0 sm:border-r sm:p-3 dark:border-slate-800">
        {getPresets(today).map((preset) => {
          const isActive = preset.start === start && preset.end === end;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => onApply(preset.start, preset.end)}
              className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-xs font-medium transition cursor-pointer ${
                isActive
                  ? "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="p-4">
        <div className="flex gap-6" onMouseLeave={() => setHovered("")}>
          {Array.from({ length: monthCount }, (_, index) => {
            const month = monthStart(firstMonth, index);
            return (
              <div key={index} className="mx-auto w-[17.5rem]">
                <MonthHeader
                  month={month}
                  onChange={(value) => setFirstMonth(monthStart(value, -index))}
                  onPrevious={index === 0 ? () => setFirstMonth(monthStart(firstMonth, -1)) : undefined}
                  onNext={index === monthCount - 1 ? () => setFirstMonth(monthStart(firstMonth, 1)) : undefined}
                />
                <div className="grid grid-cols-7 text-center">
                  {WEEKDAYS.map((day) => (
                    <span key={day} className="pb-2 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                      {day}
                    </span>
                  ))}
                  {monthDays(month).map((date, i) =>
                    date ? (
                      <DayButton
                        key={date}
                        date={date}
                        isToday={date === today}
                        isStart={date === from}
                        isEnd={date === to}
                        isBetween={Boolean(from) && date > from && date < to}
                        onPick={pick}
                        onHover={setHovered}
                      />
                    ) : (
                      <span key={`empty-${i}`} />
                    ),
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <DateChip label="Mulai" value={start} active={!start || Boolean(end)} />
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <DateChip label="Selesai" value={end} active={Boolean(start) && !end} />
            {dayCount > 0 && <span className="text-slate-500 dark:text-slate-400">{dayCount} hari</span>}
          </div>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-xs font-bold text-slate-500 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!start}
              onClick={() => onApply(start, end || start)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              Terapkan
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function MonthHeader({
  month,
  onChange,
  onPrevious,
  onNext,
}: {
  month: string;
  onChange: (month: string) => void;
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  const date = parseDate(month);
  const year = date.getFullYear();
  const currentYear = new Date().getFullYear();
  const firstYear = Math.min(year, currentYear - 10);
  const lastYear = Math.max(year, currentYear + 2);
  const arrowClass =
    "flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer";

  return (
    <div className="mb-3 flex items-center justify-between">
      {onPrevious ? (
        <button type="button" aria-label="Bulan sebelumnya" onClick={onPrevious} className={arrowClass}>
          <ChevronLeft className="h-4 w-4" />
        </button>
      ) : (
        <span className="w-8" />
      )}
      <div className="flex items-center gap-1">
        <HeaderSelect
          label="Bulan"
          value={date.getMonth()}
          options={MONTHS.map((name, value) => ({ value, name }))}
          onChange={(value) => onChange(toDateString(new Date(year, value, 1)))}
        />
        <HeaderSelect
          label="Tahun"
          value={year}
          options={Array.from({ length: lastYear - firstYear + 1 }, (_, i) => ({
            value: firstYear + i,
            name: String(firstYear + i),
          }))}
          onChange={(value) => onChange(toDateString(new Date(value, date.getMonth(), 1)))}
        />
      </div>
      {onNext ? (
        <button type="button" aria-label="Bulan berikutnya" onClick={onNext} className={arrowClass}>
          <ChevronRight className="h-4 w-4" />
        </button>
      ) : (
        <span className="w-8" />
      )}
    </div>
  );
}

function HeaderSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: { value: number; name: string }[];
  onChange: (value: number) => void;
}) {
  return (
    <span className="relative inline-flex items-center rounded-lg transition hover:bg-slate-100 dark:hover:bg-slate-800">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="appearance-none bg-transparent py-1 pl-2 pr-6 text-sm font-bold text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg dark:text-slate-100 cursor-pointer"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100">
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
    </span>
  );
}

function DayButton({
  date,
  isToday,
  isStart,
  isEnd,
  isBetween,
  onPick,
  onHover,
}: {
  date: string;
  isToday: boolean;
  isStart: boolean;
  isEnd: boolean;
  isBetween: boolean;
  onPick: (date: string) => void;
  onHover: (date: string) => void;
}) {
  const isEdge = isStart || isEnd;
  // The band behind the days joins the start and end into one strip
  let band = "";
  if (isBetween) band = "bg-blue-50 dark:bg-blue-950/40";
  else if (isStart && !isEnd) band = "rounded-l-full bg-blue-50 dark:bg-blue-950/40";
  else if (isEnd && !isStart) band = "rounded-r-full bg-blue-50 dark:bg-blue-950/40";

  let tone = "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700";
  if (isEdge) tone = "bg-blue-600 font-bold text-white";
  else if (isBetween) tone = "text-blue-800 hover:bg-blue-100 dark:text-blue-200 dark:hover:bg-blue-900/60";

  return (
    <span className={`my-0.5 flex justify-center ${band}`}>
      <button
        type="button"
        data-date={date}
        aria-label={formatDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        aria-pressed={isEdge || isBetween}
        aria-current={isToday ? "date" : undefined}
        onClick={() => onPick(date)}
        onMouseEnter={() => onHover(date)}
        onFocus={() => onHover(date)}
        className={`relative h-9 w-9 rounded-full text-sm tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${tone}`}
      >
        {parseDate(date).getDate()}
        {isToday && (
          <span
            className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${isEdge ? "bg-white" : "bg-blue-600 dark:bg-blue-400"}`}
          />
        )}
      </button>
    </span>
  );
}

function DateChip({ label, value, active }: { label: string; value: string; active: boolean }) {
  return (
    <span
      className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 ${
        active ? "border-blue-400 dark:border-blue-600" : "border-slate-200 dark:border-slate-700"
      }`}
    >
      <span className="text-slate-400">{label} </span>
      <span className="font-semibold text-slate-700 dark:text-slate-200">{value ? formatDate(value) : "pilih tanggal"}</span>
    </span>
  );
}
