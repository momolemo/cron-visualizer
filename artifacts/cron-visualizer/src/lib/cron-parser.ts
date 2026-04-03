export interface CronJob {
  expression: string;
  command: string;
  rawLine: string;
}

export interface CronExecution {
  time: Date;
  jobIndex: number;
}

export interface AggregateBucket {
  startTime: Date;
  endTime: Date;
  counts: number[];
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
      jobs.push({ expression: match[1], command: match[2], rawLine: line });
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
      let start = min, end = max;
      if (range !== "*") {
        if (range.includes("-")) {
          const [s, e] = range.split("-").map(Number);
          start = s; end = e;
        } else {
          start = parseInt(range, 10);
        }
      }
      for (let i = start; i <= end; i += stepVal) {
        if (i >= min && i <= max) values.add(i);
      }
    } else if (part.includes("-")) {
      const [s, e] = part.split("-").map(Number);
      for (let i = s; i <= e; i++) if (i >= min && i <= max) values.add(i);
    } else {
      const v = parseInt(part, 10);
      if (!isNaN(v) && v >= min && v <= max) values.add(v);
    }
  }
  return Array.from(values).sort((a, b) => a - b);
}

interface ParsedCronFields {
  minutes: number[];
  hours: number[];
  doms: number[];
  months: number[];
  dows: number[];
  domRestricted: boolean;
  dowRestricted: boolean;
}

function parseCronExpression(expression: string): ParsedCronFields | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length < 5) return null;
  const [minuteField, hourField, domField, monthField, dowField] = parts;
  return {
    minutes: parseCronField(minuteField, 0, 59),
    hours: parseCronField(hourField, 0, 23),
    doms: parseCronField(domField, 1, 31),
    months: parseCronField(monthField, 1, 12),
    dows: parseCronField(dowField, 0, 7).map((d) => d % 7),
    domRestricted: domField !== "*",
    dowRestricted: dowField !== "*",
  };
}

function dayMatchesCron(fields: ParsedCronFields, date: Date): boolean {
  const month = date.getMonth() + 1;
  const dom = date.getDate();
  const dow = date.getDay();
  if (!fields.months.includes(month)) return false;
  if (fields.domRestricted && fields.dowRestricted) {
    return fields.doms.includes(dom) || fields.dows.includes(dow);
  } else if (fields.domRestricted) {
    return fields.doms.includes(dom);
  } else if (fields.dowRestricted) {
    return fields.dows.includes(dow);
  }
  return true;
}

function countExecutionsInDay(fields: ParsedCronFields, date: Date): number {
  if (!dayMatchesCron(fields, date)) return 0;
  return fields.hours.length * fields.minutes.length;
}

export function getExecutions(
  jobs: CronJob[],
  startTime: Date,
  endTime: Date
): CronExecution[] {
  const executions: CronExecution[] = [];

  for (let jobIndex = 0; jobIndex < jobs.length; jobIndex++) {
    const fields = parseCronExpression(jobs[jobIndex].expression);
    if (!fields) continue;

    const current = new Date(startTime);
    current.setSeconds(0, 0);

    while (current <= endTime) {
      const month = current.getMonth() + 1;
      const dom = current.getDate();
      const dow = current.getDay();
      const hour = current.getHours();
      const minute = current.getMinutes();

      const monthOk = fields.months.includes(month);
      const hourOk = fields.hours.includes(hour);
      const minuteOk = fields.minutes.includes(minute);

      let dayOk: boolean;
      if (fields.domRestricted && fields.dowRestricted) {
        dayOk = fields.doms.includes(dom) || fields.dows.includes(dow);
      } else if (fields.domRestricted) {
        dayOk = fields.doms.includes(dom);
      } else if (fields.dowRestricted) {
        dayOk = fields.dows.includes(dow);
      } else {
        dayOk = true;
      }

      if (monthOk && dayOk && hourOk && minuteOk) {
        executions.push({ time: new Date(current), jobIndex });
      }

      current.setMinutes(current.getMinutes() + 1);
      if (executions.length > 100000) break;
    }
  }

  return executions;
}

export function getAggregatedByDay(
  jobs: CronJob[],
  startTime: Date,
  endTime: Date
): AggregateBucket[] {
  const parsedFields = jobs.map((job) => parseCronExpression(job.expression));
  const buckets: AggregateBucket[] = [];

  const cursor = new Date(startTime);
  cursor.setHours(0, 0, 0, 0);

  while (cursor <= endTime) {
    const bucketStart = new Date(Math.max(cursor.getTime(), startTime.getTime()));
    const bucketEnd = new Date(cursor);
    bucketEnd.setHours(23, 59, 59, 999);
    const bucketEndClamped = new Date(Math.min(bucketEnd.getTime(), endTime.getTime()));

    const counts = parsedFields.map((fields) => {
      if (!fields) return 0;
      return countExecutionsInDay(fields, cursor);
    });

    buckets.push({
      startTime: bucketStart,
      endTime: bucketEndClamped,
      counts,
    });

    cursor.setDate(cursor.getDate() + 1);
  }

  return buckets;
}

export function getAggregatedByWeek(
  jobs: CronJob[],
  startTime: Date,
  endTime: Date
): AggregateBucket[] {
  const parsedFields = jobs.map((job) => parseCronExpression(job.expression));
  const buckets: AggregateBucket[] = [];

  const cursor = new Date(startTime);
  cursor.setHours(0, 0, 0, 0);
  const dow = cursor.getDay();
  cursor.setDate(cursor.getDate() - dow);

  while (cursor <= endTime) {
    const weekEnd = new Date(cursor);
    weekEnd.setDate(weekEnd.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);

    const bucketStart = new Date(Math.max(cursor.getTime(), startTime.getTime()));
    const bucketEndClamped = new Date(Math.min(weekEnd.getTime(), endTime.getTime()));

    const counts = parsedFields.map((fields) => {
      if (!fields) return 0;
      let total = 0;
      const day = new Date(cursor);
      for (let d = 0; d < 7; d++) {
        if (day >= startTime && day <= endTime) {
          total += countExecutionsInDay(fields, day);
        }
        day.setDate(day.getDate() + 1);
      }
      return total;
    });

    buckets.push({ startTime: bucketStart, endTime: bucketEndClamped, counts });
    cursor.setDate(cursor.getDate() + 7);
  }

  return buckets;
}
