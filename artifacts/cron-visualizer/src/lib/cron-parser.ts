export interface CronJob {
  expression: string;
  command: string;
  rawLine: string;
}

export interface ParsedField {
  values: number[];
  isAny: boolean;
}

export function parseCrontab(input: string): CronJob[] {
  const lines = input.split("\n");
  const jobs: CronJob[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) continue;

    if (line.startsWith("@")) {
      const parts = line.split(/\s+/);
      const macro = parts[0];
      const command = parts.slice(1).join(" ");

      let expression = "";
      switch (macro) {
        case "@yearly":
        case "@annually":
          expression = "0 0 1 1 *";
          break;
        case "@monthly":
          expression = "0 0 1 * *";
          break;
        case "@weekly":
          expression = "0 0 * * 0";
          break;
        case "@daily":
        case "@midnight":
          expression = "0 0 * * *";
          break;
        case "@hourly":
          expression = "0 * * * *";
          break;
        case "@reboot":
          continue;
        default:
          continue;
      }

      jobs.push({ expression, command, rawLine: line });
      continue;
    }

    const match = line.match(/^([^\s]+\s+[^\s]+\s+[^\s]+\s+[^\s]+\s+[^\s]+)\s+(.+)$/);
    if (match) {
      jobs.push({
        expression: match[1],
        command: match[2],
        rawLine: line,
      });
    }
  }

  return jobs;
}

function parseCronField(field: string, min: number, max: number): number[] {
  if (field === "*") {
    const values: number[] = [];
    for (let i = min; i <= max; i++) values.push(i);
    return values;
  }

  const values = new Set<number>();

  for (const part of field.split(",")) {
    if (part.includes("/")) {
      const [range, step] = part.split("/");
      const stepVal = parseInt(step, 10);
      if (isNaN(stepVal) || stepVal <= 0) continue;

      let start = min;
      let end = max;

      if (range !== "*") {
        if (range.includes("-")) {
          const [s, e] = range.split("-").map(Number);
          start = s;
          end = e;
        } else {
          start = parseInt(range, 10);
        }
      }

      for (let i = start; i <= end; i += stepVal) {
        if (i >= min && i <= max) values.add(i);
      }
    } else if (part.includes("-")) {
      const [s, e] = part.split("-").map(Number);
      for (let i = s; i <= e; i++) {
        if (i >= min && i <= max) values.add(i);
      }
    } else {
      const v = parseInt(part, 10);
      if (!isNaN(v) && v >= min && v <= max) values.add(v);
    }
  }

  return Array.from(values).sort((a, b) => a - b);
}

export interface CronExecution {
  time: Date;
  jobIndex: number;
}

export function getExecutions(
  jobs: CronJob[],
  startTime: Date,
  endTime: Date
): CronExecution[] {
  const executions: CronExecution[] = [];

  for (let jobIndex = 0; jobIndex < jobs.length; jobIndex++) {
    const job = jobs[jobIndex];
    const parts = job.expression.trim().split(/\s+/);
    if (parts.length < 5) continue;

    const [minuteField, hourField, domField, monthField, dowField] = parts;

    const minutes = parseCronField(minuteField, 0, 59);
    const hours = parseCronField(hourField, 0, 23);
    const doms = parseCronField(domField, 1, 31);
    const months = parseCronField(monthField, 1, 12);
    const dows = parseCronField(dowField, 0, 7).map((d) => d % 7);

    const domRestricted = domField !== "*";
    const dowRestricted = dowField !== "*";

    const current = new Date(startTime);
    current.setSeconds(0, 0);

    while (current <= endTime) {
      const month = current.getMonth() + 1;
      const dom = current.getDate();
      const dow = current.getDay();
      const hour = current.getHours();
      const minute = current.getMinutes();

      const monthOk = months.includes(month);
      const hourOk = hours.includes(hour);
      const minuteOk = minutes.includes(minute);

      let dayOk: boolean;
      if (domRestricted && dowRestricted) {
        dayOk = doms.includes(dom) || dows.includes(dow);
      } else if (domRestricted) {
        dayOk = doms.includes(dom);
      } else if (dowRestricted) {
        dayOk = dows.includes(dow);
      } else {
        dayOk = true;
      }

      if (monthOk && dayOk && hourOk && minuteOk) {
        executions.push({ time: new Date(current), jobIndex });
        current.setMinutes(current.getMinutes() + 1);
      } else {
        current.setMinutes(current.getMinutes() + 1);
      }

      if (executions.length > 50000) break;
    }
  }

  return executions;
}
