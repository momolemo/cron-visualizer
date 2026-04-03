import { useState, useMemo, useRef } from "react";
import { parseCrontab, getExecutions, CronJob, CronExecution } from "@/lib/cron-parser";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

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
  { bg: "#6366f1", light: "#e0e7ff" },
  { bg: "#10b981", light: "#d1fae5" },
  { bg: "#f59e0b", light: "#fef3c7" },
  { bg: "#ef4444", light: "#fee2e2" },
  { bg: "#8b5cf6", light: "#ede9fe" },
  { bg: "#06b6d4", light: "#cffafe" },
  { bg: "#f97316", light: "#ffedd5" },
  { bg: "#ec4899", light: "#fce7f3" },
  { bg: "#14b8a6", light: "#ccfbf1" },
  { bg: "#64748b", light: "#f1f5f9" },
];

const RANGE_OPTIONS = [
  { label: "1 heure", hours: 1 },
  { label: "6 heures", hours: 6 },
  { label: "12 heures", hours: 12 },
  { label: "24 heures", hours: 24 },
  { label: "3 jours", hours: 72 },
  { label: "7 jours", hours: 168 },
];

function formatTime(d: Date, hourRange: number): string {
  if (hourRange <= 24) {
    return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function truncateCommand(cmd: string, max = 40): string {
  return cmd.length > max ? cmd.slice(0, max) + "…" : cmd;
}

interface TimelineProps {
  jobs: CronJob[];
  executions: CronExecution[];
  startTime: Date;
  endTime: Date;
  hourRange: number;
}

function Timeline({ jobs, executions, startTime, endTime, hourRange }: TimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const totalMs = endTime.getTime() - startTime.getTime();

  const tickCount = hourRange <= 1 ? 12 : hourRange <= 6 ? 12 : hourRange <= 24 ? 24 : hourRange <= 72 ? 18 : 14;
  const ticks = useMemo(() => {
    const ts: Date[] = [];
    for (let i = 0; i <= tickCount; i++) {
      const t = new Date(startTime.getTime() + (totalMs * i) / tickCount);
      ts.push(t);
    }
    return ts;
  }, [startTime, endTime, tickCount]);

  const executionsByJob = useMemo(() => {
    const map = new Map<number, CronExecution[]>();
    for (const ex of executions) {
      if (!map.has(ex.jobIndex)) map.set(ex.jobIndex, []);
      map.get(ex.jobIndex)!.push(ex);
    }
    return map;
  }, [executions]);

  const getLeftPercent = (t: Date) => {
    return ((t.getTime() - startTime.getTime()) / totalMs) * 100;
  };

  if (jobs.length === 0) return null;

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[600px]" ref={containerRef}>
        <div className="relative mb-2" style={{ height: 28 }}>
          {ticks.map((tick, i) => {
            const left = (i / tickCount) * 100;
            return (
              <div
                key={i}
                className="absolute flex flex-col items-center"
                style={{ left: `${left}%`, transform: "translateX(-50%)" }}
              >
                <span className="text-[10px] text-slate-400 whitespace-nowrap font-mono">
                  {formatTime(tick, hourRange)}
                </span>
              </div>
            );
          })}
        </div>

        <div className="relative">
          {ticks.map((_, i) => {
            const left = (i / tickCount) * 100;
            return (
              <div
                key={i}
                className="absolute top-0 bottom-0 w-px bg-slate-700/30"
                style={{ left: `${left}%` }}
              />
            );
          })}

          {jobs.map((job, jobIndex) => {
            const color = JOB_COLORS[jobIndex % JOB_COLORS.length];
            const jobExecs = executionsByJob.get(jobIndex) || [];

            return (
              <div key={jobIndex} className="relative mb-1 group" style={{ height: 32 }}>
                <div
                  className="absolute inset-0 rounded"
                  style={{ backgroundColor: color.light + "44" }}
                />

                {jobExecs.map((ex, i) => {
                  const left = getLeftPercent(ex.time);
                  if (left < 0 || left > 100) return null;
                  return (
                    <TooltipProvider key={i}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div
                            className="absolute top-1/2 -translate-y-1/2 cursor-pointer transition-transform hover:scale-150 z-10"
                            style={{
                              left: `${left}%`,
                              transform: `translateX(-50%) translateY(-50%)`,
                            }}
                          >
                            <div
                              className="rounded-full"
                              style={{
                                width: hourRange <= 6 ? 8 : hourRange <= 24 ? 5 : 4,
                                height: hourRange <= 6 ? 8 : hourRange <= 24 ? 5 : 4,
                                backgroundColor: color.bg,
                                opacity: 0.9,
                              }}
                            />
                          </div>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          <p className="font-semibold">{formatTime(ex.time, hourRange)}</p>
                          <p className="text-slate-400 font-mono">{truncateCommand(job.command, 50)}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  const [inputText, setInputText] = useState(EXAMPLE_CRONTAB);
  const [submittedText, setSubmittedText] = useState(EXAMPLE_CRONTAB);
  const [hourRange, setHourRange] = useState(24);
  const [startOffset, setStartOffset] = useState(0);

  const startTime = useMemo(() => {
    const now = new Date();
    now.setSeconds(0, 0);
    now.setTime(now.getTime() + startOffset * 60 * 60 * 1000);
    return now;
  }, [startOffset]);

  const endTime = useMemo(() => {
    return new Date(startTime.getTime() + hourRange * 60 * 60 * 1000);
  }, [startTime, hourRange]);

  const jobs = useMemo(() => parseCrontab(submittedText), [submittedText]);

  const executions = useMemo(() => {
    if (jobs.length === 0) return [];
    return getExecutions(jobs, startTime, endTime);
  }, [jobs, startTime, endTime]);

  const jobExecCounts = useMemo(() => {
    const counts = new Array(jobs.length).fill(0);
    for (const ex of executions) {
      counts[ex.jobIndex]++;
    }
    return counts;
  }, [executions, jobs.length]);

  const handleSubmit = () => {
    setSubmittedText(inputText);
    setStartOffset(0);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-white tracking-tight">Cron Visualizer</h1>
          <p className="mt-1 text-slate-400 text-sm">
            Visualisez graphiquement les exécutions de vos tâches cron sur une timeline interactive.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Contenu de votre crontab
            </label>
            <Textarea
              className="font-mono text-sm bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-600 resize-none min-h-[200px] focus:border-indigo-500 focus:ring-indigo-500"
              placeholder={`# Collez ici la sortie de votre crontab -l\n*/5 * * * * /usr/bin/mon-script.sh\n0 2 * * * /usr/bin/backup.sh`}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
            />
            <div className="flex gap-2 mt-2">
              <Button
                onClick={handleSubmit}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
              >
                Visualiser
              </Button>
              <Button
                variant="outline"
                className="border-slate-700 text-slate-300 hover:bg-slate-800"
                onClick={() => {
                  setInputText(EXAMPLE_CRONTAB);
                  setSubmittedText(EXAMPLE_CRONTAB);
                }}
              >
                Exemple
              </Button>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Période affichée
              </label>
              <div className="grid grid-cols-3 gap-1">
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.hours}
                    onClick={() => setHourRange(opt.hours)}
                    className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                      hourRange === opt.hours
                        ? "bg-indigo-600 text-white"
                        : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Point de départ
              </label>
              <div className="flex gap-1">
                {[0, 1, 6, 12, 24, 48].map((offset) => (
                  <button
                    key={offset}
                    onClick={() => setStartOffset(offset)}
                    className={`flex-1 px-1 py-1.5 rounded text-xs font-medium transition-colors ${
                      startOffset === offset
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                    }`}
                  >
                    {offset === 0 ? "Now" : `+${offset}h`}
                  </button>
                ))}
              </div>
            </div>

            {jobs.length > 0 && (
              <div className="bg-slate-900 rounded-lg p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">Résumé</p>
                <p className="text-slate-300 text-sm">
                  <span className="text-white font-semibold">{jobs.length}</span> tâche{jobs.length > 1 ? "s" : ""}
                </p>
                <p className="text-slate-300 text-sm">
                  <span className="text-white font-semibold">{executions.length}</span> exécution{executions.length > 1 ? "s" : ""} sur {RANGE_OPTIONS.find(o => o.hours === hourRange)?.label}
                </p>
              </div>
            )}
          </div>
        </div>

        {jobs.length > 0 && (
          <div className="bg-slate-900 rounded-xl border border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-300">Timeline des exécutions</h2>
              <span className="text-xs text-slate-500 font-mono">
                {startTime.toLocaleString("fr-FR")} → {endTime.toLocaleString("fr-FR")}
              </span>
            </div>

            <div className="flex">
              <div className="w-64 shrink-0 border-r border-slate-800 py-4">
                {jobs.map((job, jobIndex) => {
                  const color = JOB_COLORS[jobIndex % JOB_COLORS.length];
                  return (
                    <div key={jobIndex} className="px-4 mb-1 flex items-center gap-2" style={{ height: 32 }}>
                      <div
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: color.bg }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs text-slate-300 font-mono truncate" title={job.command}>
                          {truncateCommand(job.command, 24)}
                        </div>
                        <div className="text-[10px] text-slate-600 font-mono">{job.expression}</div>
                      </div>
                      <span className="ml-auto shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded" style={{ backgroundColor: color.bg + "22", color: color.bg }}>
                        ×{jobExecCounts[jobIndex]}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex-1 min-w-0 py-4 px-3">
                <Timeline
                  jobs={jobs}
                  executions={executions}
                  startTime={startTime}
                  endTime={endTime}
                  hourRange={hourRange}
                />
              </div>
            </div>
          </div>
        )}

        {jobs.length === 0 && submittedText.trim() && (
          <div className="text-center py-12 text-slate-500">
            <p className="text-lg font-semibold">Aucune tâche valide détectée</p>
            <p className="text-sm mt-1">Vérifiez le format de votre crontab (5 champs + commande).</p>
          </div>
        )}
      </div>
    </div>
  );
}
