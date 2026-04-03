import {
  useState,
  useMemo,
  useRef,
  useCallback,
  useEffect,
  WheelEvent,
  MouseEvent as ReactMouseEvent,
} from "react";
import {
  parseCrontab,
  getExecutions,
  getAggregatedByDay,
  getAggregatedByWeek,
  CronJob,
  CronExecution,
  AggregateBucket,
} from "@/lib/cron-parser";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ZoomIn, ZoomOut, RefreshCw, Focus } from "lucide-react";

const EXAMPLE_CRONTAB = `# Exemple de crontab
*/5 * * * * /usr/bin/check-health.sh
0 * * * * /usr/bin/hourly-report.sh
0 2 * * * /usr/bin/nightly-backup.sh
30 4 * * 1 /usr/bin/weekly-cleanup.sh
0 9-17 * * 1-5 /usr/bin/business-hours-ping.sh
*/15 6-22 * * * /usr/bin/poll-queue.sh
0 0 1 * * /usr/bin/monthly-invoice.sh
0 12 * * 5 /usr/bin/friday-noon.sh`;

const JOB_COLORS = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#ec4899",
  "#14b8a6",
  "#a3a3a3",
];

const RANGE_OPTIONS = [
  { label: "1h", hours: 1 },
  { label: "6h", hours: 6 },
  { label: "12h", hours: 12 },
  { label: "24h", hours: 24 },
  { label: "3j", hours: 72 },
  { label: "7j", hours: 168 },
  { label: "30j", hours: 720 },
  { label: "90j", hours: 2160 },
  { label: "180j", hours: 4320 },
  { label: "1 an", hours: 8760 },
];

function truncateCommand(cmd: string, max = 40): string {
  return cmd.length > max ? cmd.slice(0, max) + "…" : cmd;
}

function formatTickLabel(d: Date, effectiveHours: number): string {
  if (effectiveHours <= 2) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  if (effectiveHours <= 48) {
    return d.toLocaleString("fr-FR", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (effectiveHours <= 720) {
    return d.toLocaleDateString("fr-FR", { month: "short", day: "2-digit" });
  }
  return d.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" });
}

function getTickCount(effectiveHours: number): number {
  if (effectiveHours <= 1) return 12;
  if (effectiveHours <= 6) return 12;
  if (effectiveHours <= 24) return 12;
  if (effectiveHours <= 72) return 12;
  if (effectiveHours <= 168) return 14;
  if (effectiveHours <= 720) return 15;
  if (effectiveHours <= 2160) return 13;
  return 13;
}

interface ViewportState {
  startFrac: number;
  endFrac: number;
}

interface TimelineCanvasProps {
  jobs: CronJob[];
  executions: CronExecution[];
  dayBuckets: AggregateBucket[];
  weekBuckets: AggregateBucket[];
  totalStartMs: number;
  totalEndMs: number;
  viewport: ViewportState;
  selectedJobIndex: number | null;
  hourRange: number;
  onViewportChange: (v: ViewportState) => void;
  onTooltip: (info: TooltipInfo | null) => void;
  tooltipInfo: TooltipInfo | null;
}

interface TooltipInfo {
  x: number;
  y: number;
  text: string;
  subtext: string;
}

function TimelineCanvas({
  jobs,
  executions,
  dayBuckets,
  weekBuckets,
  totalStartMs,
  totalEndMs,
  viewport,
  selectedJobIndex,
  hourRange,
  onViewportChange,
  onTooltip,
  tooltipInfo,
}: TimelineCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartViewport = useRef<ViewportState>({ startFrac: 0, endFrac: 1 });

  const totalDurationMs = totalEndMs - totalStartMs;
  const viewStartMs = totalStartMs + viewport.startFrac * totalDurationMs;
  const viewEndMs = totalStartMs + viewport.endFrac * totalDurationMs;
  const viewDurationMs = viewEndMs - viewStartMs;
  const effectiveHours = viewDurationMs / 3600000;

  const toLeftPct = (ms: number) =>
    ((ms - viewStartMs) / viewDurationMs) * 100;

  const tickCount = getTickCount(effectiveHours);
  const ticks = useMemo(() => {
    const ts: { ms: number; label: string }[] = [];
    for (let i = 0; i <= tickCount; i++) {
      const ms = viewStartMs + (viewDurationMs * i) / tickCount;
      ts.push({ ms, label: formatTickLabel(new Date(ms), effectiveHours) });
    }
    return ts;
  }, [viewStartMs, viewEndMs, tickCount]);

  const executionsByJob = useMemo(() => {
    const map = new Map<number, CronExecution[]>();
    for (const ex of executions) {
      const t = ex.time.getTime();
      if (t < viewStartMs || t > viewEndMs) continue;
      if (!map.has(ex.jobIndex)) map.set(ex.jobIndex, []);
      map.get(ex.jobIndex)!.push(ex);
    }
    return map;
  }, [executions, viewStartMs, viewEndMs]);

  const visibleDayBuckets = useMemo(() => {
    return dayBuckets.filter(
      (b) =>
        b.endTime.getTime() >= viewStartMs &&
        b.startTime.getTime() <= viewEndMs
    );
  }, [dayBuckets, viewStartMs, viewEndMs]);

  const visibleWeekBuckets = useMemo(() => {
    return weekBuckets.filter(
      (b) =>
        b.endTime.getTime() >= viewStartMs &&
        b.startTime.getTime() <= viewEndMs
    );
  }, [weekBuckets, viewStartMs, viewEndMs]);

  const useAggMode = effectiveHours > 168;
  const useDayMode = effectiveHours <= 720;
  const activeBuckets = useAggMode
    ? useDayMode
      ? visibleDayBuckets
      : visibleWeekBuckets
    : [];

  const maxCountByJob = useMemo(() => {
    if (!useAggMode) return [];
    return jobs.map((_, ji) =>
      Math.max(1, ...activeBuckets.map((b) => b.counts[ji] ?? 0))
    );
  }, [activeBuckets, jobs, useAggMode]);

  const ROW_HEIGHT = 36;
  const HEADER_HEIGHT = 32;

  const handleWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mouseXFrac = (e.clientX - rect.left) / rect.width;
      const currentSpan = viewport.endFrac - viewport.startFrac;
      const factor = e.deltaY > 0 ? 1.25 : 0.8;
      let newSpan = currentSpan * factor;
      const minSpan = Math.max(0.0001, 5 / (hourRange * 60));
      newSpan = Math.max(minSpan, Math.min(1, newSpan));

      const pivot = viewport.startFrac + mouseXFrac * currentSpan;
      let newStart = pivot - mouseXFrac * newSpan;
      let newEnd = pivot + (1 - mouseXFrac) * newSpan;
      if (newStart < 0) { newEnd = Math.min(1, newEnd - newStart); newStart = 0; }
      if (newEnd > 1) { newStart = Math.max(0, newStart - (newEnd - 1)); newEnd = 1; }
      onViewportChange({ startFrac: newStart, endFrac: newEnd });
    },
    [viewport, hourRange, onViewportChange]
  );

  const handleMouseDown = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    isDragging.current = true;
    dragStartX.current = e.clientX;
    dragStartViewport.current = { ...viewport };
    e.currentTarget.style.cursor = "grabbing";
  }, [viewport]);

  const handleMouseMove = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!isDragging.current) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const deltaX = e.clientX - dragStartX.current;
      const deltaFrac = -(deltaX / rect.width) * (dragStartViewport.current.endFrac - dragStartViewport.current.startFrac);
      let newStart = dragStartViewport.current.startFrac + deltaFrac;
      let newEnd = dragStartViewport.current.endFrac + deltaFrac;
      const span = newEnd - newStart;
      if (newStart < 0) { newStart = 0; newEnd = span; }
      if (newEnd > 1) { newEnd = 1; newStart = 1 - span; }
      onViewportChange({ startFrac: newStart, endFrac: newEnd });
    },
    [onViewportChange]
  );

  const handleMouseUp = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    isDragging.current = false;
    e.currentTarget.style.cursor = "grab";
  }, []);

  const handleMouseLeave = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    isDragging.current = false;
    e.currentTarget.style.cursor = "grab";
    onTooltip(null);
  }, [onTooltip]);

  const dotSize = effectiveHours <= 6 ? 8 : effectiveHours <= 24 ? 6 : effectiveHours <= 72 ? 4 : 3;

  return (
    <div
      ref={containerRef}
      className="relative select-none overflow-hidden flex-1 min-w-0"
      style={{ cursor: "grab" }}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
    >
      <div className="relative" style={{ height: HEADER_HEIGHT }}>
        {ticks.map((tick, i) => {
          const left = ((tick.ms - viewStartMs) / viewDurationMs) * 100;
          if (left < 0 || left > 100) return null;
          return (
            <div
              key={i}
              className="absolute flex flex-col items-center pointer-events-none"
              style={{ left: `${left}%`, transform: "translateX(-50%)", top: 6 }}
            >
              <span className="text-[10px] text-slate-400 whitespace-nowrap font-mono">
                {tick.label}
              </span>
            </div>
          );
        })}
      </div>

      <div
        className="relative"
        style={{ height: jobs.length * (ROW_HEIGHT + 4) }}
      >
        {ticks.map((tick, i) => {
          const left = ((tick.ms - viewStartMs) / viewDurationMs) * 100;
          if (left < 0 || left > 100) return null;
          return (
            <div
              key={i}
              className="absolute top-0 bottom-0 w-px bg-slate-700/40 pointer-events-none"
              style={{ left: `${left}%` }}
            />
          );
        })}

        {jobs.map((job, jobIndex) => {
          const color = JOB_COLORS[jobIndex % JOB_COLORS.length];
          const isSelected = selectedJobIndex === jobIndex;
          const isDimmed = selectedJobIndex !== null && !isSelected;
          const top = jobIndex * (ROW_HEIGHT + 4);

          return (
            <div
              key={jobIndex}
              className="absolute left-0 right-0 rounded overflow-hidden"
              style={{
                top,
                height: ROW_HEIGHT,
                backgroundColor: isDimmed ? "rgba(15,23,42,0.3)" : color + "18",
                border: isSelected ? `1px solid ${color}66` : "1px solid transparent",
                opacity: isDimmed ? 0.35 : 1,
                transition: "opacity 0.2s, border-color 0.2s",
              }}
            >
              {!useAggMode &&
                (executionsByJob.get(jobIndex) || []).map((ex, i) => {
                  const left = toLeftPct(ex.time.getTime());
                  if (left < -1 || left > 101) return null;
                  return (
                    <div
                      key={i}
                      className="absolute top-1/2 z-10"
                      style={{
                        left: `${left}%`,
                        transform: "translateX(-50%) translateY(-50%)",
                        width: dotSize,
                        height: dotSize,
                        borderRadius: "50%",
                        backgroundColor: color,
                        boxShadow: isSelected ? `0 0 0 2px ${color}44` : "none",
                      }}
                      onMouseEnter={(e) => {
                        const rect = containerRef.current?.getBoundingClientRect();
                        if (!rect) return;
                        onTooltip({
                          x: e.clientX - rect.left,
                          y: e.clientY - rect.top,
                          text: ex.time.toLocaleString("fr-FR"),
                          subtext: truncateCommand(job.command, 60),
                        });
                      }}
                      onMouseLeave={() => onTooltip(null)}
                    />
                  );
                })}

              {useAggMode &&
                activeBuckets.map((bucket, bi) => {
                  const count = bucket.counts[jobIndex] ?? 0;
                  if (count === 0) return null;
                  const leftPct = toLeftPct(bucket.startTime.getTime());
                  const rightPct = toLeftPct(bucket.endTime.getTime());
                  const widthPct = Math.max(0.2, rightPct - leftPct);
                  if (leftPct > 101 || rightPct < -1) return null;
                  const heightPct = (count / maxCountByJob[jobIndex]) * 80 + 10;
                  return (
                    <div
                      key={bi}
                      className="absolute bottom-0"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                        backgroundColor: color,
                        opacity: isDimmed ? 0.4 : 0.75,
                        borderRadius: "2px 2px 0 0",
                      }}
                      onMouseEnter={(e) => {
                        const rect = containerRef.current?.getBoundingClientRect();
                        if (!rect) return;
                        const period = useDayMode
                          ? bucket.startTime.toLocaleDateString("fr-FR")
                          : `Sem. ${bucket.startTime.toLocaleDateString("fr-FR")} – ${bucket.endTime.toLocaleDateString("fr-FR")}`;
                        onTooltip({
                          x: e.clientX - rect.left,
                          y: e.clientY - rect.top,
                          text: `${count} exécution${count > 1 ? "s" : ""} — ${period}`,
                          subtext: truncateCommand(job.command, 60),
                        });
                      }}
                      onMouseLeave={() => onTooltip(null)}
                    />
                  );
                })}
            </div>
          );
        })}
      </div>

      {tooltipInfo && (
        <div
          className="absolute z-50 pointer-events-none bg-slate-800 border border-slate-600 rounded-lg shadow-xl px-3 py-2 text-xs"
          style={{
            left: Math.min(tooltipInfo.x + 12, (containerRef.current?.clientWidth ?? 400) - 200),
            top: tooltipInfo.y - 48,
            maxWidth: 220,
          }}
        >
          <p className="font-semibold text-white">{tooltipInfo.text}</p>
          <p className="text-slate-400 font-mono mt-0.5">{tooltipInfo.subtext}</p>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const [inputText, setInputText] = useState(EXAMPLE_CRONTAB);
  const [submittedText, setSubmittedText] = useState(EXAMPLE_CRONTAB);
  const [hourRange, setHourRange] = useState(24);
  const [selectedJobIndex, setSelectedJobIndex] = useState<number | null>(null);
  const [viewport, setViewport] = useState<ViewportState>({ startFrac: 0, endFrac: 1 });
  const [tooltipInfo, setTooltipInfo] = useState<TooltipInfo | null>(null);

  const startTime = useMemo(() => {
    const now = new Date();
    now.setSeconds(0, 0);
    return now;
  }, []);

  const endTime = useMemo(() => {
    return new Date(startTime.getTime() + hourRange * 60 * 60 * 1000);
  }, [startTime, hourRange]);

  const jobs = useMemo(() => parseCrontab(submittedText), [submittedText]);

  const useAggMode = useMemo(() => {
    const effectiveHours = (viewport.endFrac - viewport.startFrac) * hourRange;
    return effectiveHours > 168;
  }, [viewport, hourRange]);

  const executions = useMemo(() => {
    if (jobs.length === 0 || useAggMode) return [];
    const viewStartMs = startTime.getTime() + viewport.startFrac * hourRange * 3600000;
    const viewEndMs = startTime.getTime() + viewport.endFrac * hourRange * 3600000;
    const marginMs = (viewEndMs - viewStartMs) * 0.1;
    return getExecutions(
      jobs,
      new Date(viewStartMs - marginMs),
      new Date(viewEndMs + marginMs)
    );
  }, [jobs, startTime, hourRange, viewport, useAggMode]);

  const dayBuckets = useMemo(() => {
    if (jobs.length === 0 || !useAggMode) return [];
    return getAggregatedByDay(jobs, startTime, endTime);
  }, [jobs, startTime, endTime, useAggMode]);

  const weekBuckets = useMemo(() => {
    if (jobs.length === 0 || !useAggMode) return [];
    return getAggregatedByWeek(jobs, startTime, endTime);
  }, [jobs, startTime, endTime, useAggMode]);

  const jobExecCounts = useMemo(() => {
    if (useAggMode) {
      return jobs.map((_, ji) => dayBuckets.reduce((s, b) => s + (b.counts[ji] ?? 0), 0));
    }
    const counts = new Array(jobs.length).fill(0);
    for (const ex of executions) counts[ex.jobIndex]++;
    return counts;
  }, [executions, dayBuckets, jobs.length, useAggMode]);

  const handleSubmit = () => {
    setSubmittedText(inputText);
    setSelectedJobIndex(null);
    setViewport({ startFrac: 0, endFrac: 1 });
  };

  const handleRangeChange = (hours: number) => {
    setHourRange(hours);
    setViewport({ startFrac: 0, endFrac: 1 });
    setSelectedJobIndex(null);
  };

  const handleZoomIn = () => {
    const span = viewport.endFrac - viewport.startFrac;
    const center = (viewport.startFrac + viewport.endFrac) / 2;
    const newSpan = Math.max(0.0001, span * 0.5);
    const newStart = Math.max(0, center - newSpan / 2);
    const newEnd = Math.min(1, center + newSpan / 2);
    setViewport({ startFrac: newStart, endFrac: newEnd });
  };

  const handleZoomOut = () => {
    const span = viewport.endFrac - viewport.startFrac;
    const center = (viewport.startFrac + viewport.endFrac) / 2;
    const newSpan = Math.min(1, span * 2);
    const newStart = Math.max(0, center - newSpan / 2);
    const newEnd = Math.min(1, newStart + newSpan);
    setViewport({ startFrac: newStart, endFrac: newEnd });
  };

  const handleReset = () => setViewport({ startFrac: 0, endFrac: 1 });

  const handleFocusJob = (idx: number) => {
    if (selectedJobIndex === idx) {
      setSelectedJobIndex(null);
    } else {
      setSelectedJobIndex(idx);
    }
  };

  const effectiveHours = (viewport.endFrac - viewport.startFrac) * hourRange;
  const viewStartMs = startTime.getTime() + viewport.startFrac * hourRange * 3600000;
  const viewEndMs = startTime.getTime() + viewport.endFrac * hourRange * 3600000;
  const zoomLevel = 1 / (viewport.endFrac - viewport.startFrac);

  const totalExecLabel = useAggMode
    ? `${jobExecCounts.reduce((a, b) => a + b, 0)} exéc. totales (vue complète)`
    : `${executions.length} exéc. dans la vue`;

  const rangeLabel = RANGE_OPTIONS.find((o) => o.hours === hourRange)?.label ?? "";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <div className="max-w-[1600px] mx-auto w-full px-4 py-6 flex-1 flex flex-col">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white tracking-tight">Cron Visualizer</h1>
          <p className="mt-0.5 text-slate-400 text-sm">
            Visualisez graphiquement les exécutions de vos tâches cron.
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-4 gap-5 mb-5">
          <div className="xl:col-span-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Contenu crontab
            </label>
            <Textarea
              className="font-mono text-sm bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-600 resize-none h-40 focus:border-indigo-500"
              placeholder={`*/5 * * * * /usr/bin/mon-script.sh\n0 2 * * * /usr/bin/backup.sh`}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
            />
            <div className="flex gap-2 mt-2">
              <Button
                onClick={handleSubmit}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm h-8"
              >
                Visualiser
              </Button>
              <Button
                variant="outline"
                className="border-slate-700 text-slate-300 hover:bg-slate-800 text-sm h-8"
                onClick={() => { setInputText(EXAMPLE_CRONTAB); setSubmittedText(EXAMPLE_CRONTAB); setViewport({ startFrac: 0, endFrac: 1 }); }}
              >
                Exemple
              </Button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Période totale
            </label>
            <div className="grid grid-cols-5 gap-1">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.hours}
                  onClick={() => handleRangeChange(opt.hours)}
                  className={`px-1.5 py-1.5 rounded text-xs font-medium transition-colors ${
                    hourRange === opt.hours
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {jobs.length > 0 && (
            <div className="bg-slate-900 rounded-lg p-3 border border-slate-800">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">Résumé</p>
              <div className="space-y-1">
                <p className="text-slate-300 text-sm">
                  <span className="text-white font-semibold">{jobs.length}</span>{" "}
                  <span className="text-slate-500">tâche{jobs.length > 1 ? "s" : ""}</span>
                </p>
                <p className="text-slate-300 text-sm">
                  <span className="text-white font-semibold">{totalExecLabel}</span>
                </p>
                <p className="text-slate-300 text-sm">
                  <span className="text-slate-500">Plage :</span>{" "}
                  <span className="text-white font-semibold">{rangeLabel}</span>
                </p>
                {zoomLevel > 1.05 && (
                  <p className="text-slate-300 text-sm">
                    <span className="text-slate-500">Zoom :</span>{" "}
                    <span className="text-indigo-400 font-semibold">×{zoomLevel.toFixed(1)}</span>
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {jobs.length > 0 && (
          <div className="flex-1 bg-slate-900 rounded-xl border border-slate-800 overflow-hidden flex flex-col min-h-[400px]">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-slate-300">Timeline</h2>
                {useAggMode && (
                  <span className="text-[10px] bg-amber-900/50 text-amber-400 border border-amber-800/50 px-2 py-0.5 rounded-full font-medium">
                    Vue agrégée — zoom pour le détail
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-600 font-mono hidden md:block">
                  {new Date(viewStartMs).toLocaleString("fr-FR")} →{" "}
                  {new Date(viewEndMs).toLocaleString("fr-FR")}
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={handleZoomIn}
                    className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                    title="Zoom avant"
                  >
                    <ZoomIn size={14} />
                  </button>
                  <button
                    onClick={handleZoomOut}
                    className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                    title="Zoom arrière"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <button
                    onClick={handleReset}
                    className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                    title="Réinitialiser la vue"
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-1 overflow-hidden">
              <div className="w-60 shrink-0 border-r border-slate-800 overflow-y-auto">
                <div style={{ height: 32 + 12 }} />
                {jobs.map((job, jobIndex) => {
                  const color = JOB_COLORS[jobIndex % JOB_COLORS.length];
                  const isSelected = selectedJobIndex === jobIndex;
                  const isDimmed = selectedJobIndex !== null && !isSelected;
                  return (
                    <div
                      key={jobIndex}
                      onClick={() => handleFocusJob(jobIndex)}
                      className="px-3 flex items-center gap-2 cursor-pointer rounded-lg mx-1 transition-colors"
                      style={{
                        height: 36,
                        marginBottom: 4,
                        backgroundColor: isSelected ? color + "22" : "transparent",
                        opacity: isDimmed ? 0.4 : 1,
                        border: isSelected ? `1px solid ${color}44` : "1px solid transparent",
                      }}
                      title={`${job.expression}\n${job.command}`}
                    >
                      <div
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-[11px] font-mono truncate"
                          style={{ color: "#e2e8f0" }}
                        >
                          {truncateCommand(job.command, 22)}
                        </div>
                        <div className="text-[9px] font-mono text-slate-500 truncate">
                          {job.expression}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isSelected && (
                          <Focus size={10} style={{ color }} />
                        )}
                        <span
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: color + "33",
                            color: "#f8fafc",
                          }}
                        >
                          ×{jobExecCounts[jobIndex]}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex-1 min-w-0 flex flex-col py-3 px-2">
                <TimelineCanvas
                  jobs={jobs}
                  executions={executions}
                  dayBuckets={dayBuckets}
                  weekBuckets={weekBuckets}
                  totalStartMs={startTime.getTime()}
                  totalEndMs={endTime.getTime()}
                  viewport={viewport}
                  selectedJobIndex={selectedJobIndex}
                  hourRange={hourRange}
                  onViewportChange={setViewport}
                  onTooltip={setTooltipInfo}
                  tooltipInfo={tooltipInfo}
                />
              </div>
            </div>

            <div className="px-4 py-2 border-t border-slate-800/50">
              <p className="text-[10px] text-slate-600">
                Molette pour zoomer · Glisser pour naviguer · Cliquer sur une tâche pour la mettre en focus
                {useAggMode && " · Zoomez pour voir les exécutions individuelles"}
              </p>
            </div>
          </div>
        )}

        {jobs.length === 0 && submittedText.trim() && (
          <div className="text-center py-16 text-slate-500">
            <p className="text-base font-semibold">Aucune tâche valide détectée</p>
            <p className="text-sm mt-1">Vérifiez le format (5 champs + commande).</p>
          </div>
        )}
      </div>
    </div>
  );
}
