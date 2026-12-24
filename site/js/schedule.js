export const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
export const DAY_NAMES = {
  MON: "월요일", TUE: "화요일", WED: "수요일", THU: "목요일",
  FRI: "금요일", SAT: "토요일", SUN: "일요일",
};
export const MINUTES_PER_DAY = 1440;
export const PALETTE = [
  "#8797BC", "#DF9376", "#87B59A", "#DEC28B", "#A09BC7",
  "#92B4C0", "#D6A6B3", "#A8C8A4", "#C9A68B", "#B0C3CE",
];

export function emptySchedule() {
  return Object.fromEntries(DAYS.map(day => [day, []]));
}

export function parseTime(value, allowEndOfDay = false) {
  if (allowEndOfDay && value === "24:00") return MINUTES_PER_DAY;
  if (typeof value !== "string" || value.length !== 5 || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

// People type 7:00, 0700, 오후 7시 30분 and so on. Files and saved data keep the strict HH:mm form.
export function parseTimeInput(value, allowEndOfDay = false) {
  if (typeof value !== "string") return null;
  let text = value.normalize("NFKC").trim().toLowerCase();
  const period = /오전|am/.test(text) ? "am" : /오후|pm/.test(text) ? "pm" : "";
  text = text.replace(/오전|오후|am|pm/g, "").replace(/\s+/g, "");
  const match = /^(\d{1,2})(?::(\d{2})(?::00)?)?$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text) ??
    /^(\d{1,2})시(?:(\d{1,2})분|(반))?$/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[3] ? 30 : Number(match[2] ?? 0);
  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (period === "pm" ? 12 : 0);
  }
  return parseTime(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, allowEndOfDay);
}

export function formatTime(minutes) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  const remainder = String(minutes % 60).padStart(2, "0");
  return `${hours}:${remainder}`;
}

export function formatRange({ start, end }) {
  return `${formatTime(start)}–${formatTime(end)}`;
}

export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}분`;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

export function dayCode(date) {
  return DAYS[(date.getDay() + 6) % DAYS.length];
}

export function shiftedDay(day, offset) {
  return DAYS[(DAYS.indexOf(day) + offset + DAYS.length) % DAYS.length];
}

export function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function dateFromKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? "");
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return dateKey(date) === key ? date : null;
}

export function shiftedDate(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

export function clockMinute(date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60000;
}

function sameContent(first, second) {
  return first.activity === second.activity && first.color === second.color && first.notification === second.notification &&
    (first.startLead ?? null) === (second.startLead ?? null) && (first.endLead ?? null) === (second.endLead ?? null);
}

export function sameActivity(first, second) {
  if (!first || !second) return first === second;
  return first.start === second.start && first.end === second.end && sameContent(first, second);
}

export function sameEntries(first, second) {
  return first.length === second.length && first.every((activity, index) => sameActivity(activity, second[index]));
}

export function sameSchedule(first, second) {
  return DAYS.every(day => sameEntries(first[day], second[day]));
}

function validLead(value) {
  return value === undefined || value === null || (Number.isInteger(value) && value >= 0 && value <= MINUTES_PER_DAY);
}

export function validateActivity({ start, end, activity, color, notification, startLead, endLead }) {
  const errors = [];
  const validStart = Number.isInteger(start) && start >= 0 && start < MINUTES_PER_DAY;
  const validEnd = Number.isInteger(end) && end >= 0 && end <= MINUTES_PER_DAY;
  if (!validStart) errors.push("시작 시간을 07:00처럼 00:00~23:59 사이로 입력하세요.");
  if (!validEnd) errors.push("종료 시간을 07:30처럼 00:00~24:00 사이로 입력하세요.");
  if (validStart && validEnd && end <= start) errors.push("종료 시간은 시작 시간보다 늦어야 합니다.");
  if (typeof activity !== "string" || !activity.trim()) errors.push("활동 이름을 입력하세요.");
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) errors.push("색상은 #RRGGBB 형식이어야 합니다.");
  if (typeof notification !== "boolean") errors.push("알림은 true 또는 false여야 합니다.");
  if (!validLead(startLead) || !validLead(endLead)) errors.push("알림 시간은 0~1440 사이의 정수(분)로 입력하세요.");
  return errors;
}

// Keep the longest preceding interval so nested overlaps are reported too.
export function overlapsInDay(activities) {
  const overlaps = [];
  let previous = null;
  for (const activity of activities) {
    if (previous && activity.start < previous.end) overlaps.push([previous, activity]);
    if (!previous || activity.end > previous.end) previous = activity;
  }
  return overlaps;
}

export function isValidDay(activities) {
  return Array.isArray(activities) && activities.every((activity, index) =>
    activity && validateActivity(activity).length === 0 &&
    (index === 0 || activities[index - 1].end <= activity.start));
}

export function isValidSchedule(schedule) {
  return !!schedule && DAYS.every(day => isValidDay(schedule[day]));
}

export function countActivities(schedule) {
  return DAYS.reduce((total, day) => total + schedule[day].length, 0);
}

export function crossesMidnight({ start, end }) {
  return Number.isInteger(start) && Number.isInteger(end) && end >= 0 && end < start;
}

// Days are stored separately, so one overnight activity is two entries that touch at midnight.
export function continuesOvernight(last, first) {
  return !!last && !!first && last.end === MINUTES_PER_DAY && first.start === 0 && sameContent(last, first);
}

export function splitActivity(day, activity) {
  if (!crossesMidnight(activity)) return [{ day, entry: activity }];
  const parts = [{ day, entry: { ...activity, end: MINUTES_PER_DAY } }];
  if (activity.end > 0) parts.push({ day: shiftedDay(day, 1), entry: { ...activity, start: 0 } });
  return parts;
}

// Find the activity a person sees behind one stored entry. An end before the start means the next day.
export function joinedActivity(schedule, day, entry) {
  if (entry.start === 0 && entry.end < MINUTES_PER_DAY) {
    const previousDay = shiftedDay(day, -1);
    const last = schedule[previousDay].at(-1);
    if (continuesOvernight(last, entry) && last.start > entry.end) return { day: previousDay, activity: { ...last, end: entry.end } };
  }
  if (entry.end === MINUTES_PER_DAY && entry.start > 0) {
    const [first] = schedule[shiftedDay(day, 1)];
    if (continuesOvernight(entry, first) && first.end < entry.start) return { day, activity: { ...entry, end: first.end } };
  }
  return { day, activity: entry };
}

// List what a person sees, once per activity, with every weekday it repeats on.
export function logicalActivities(schedule) {
  const groups = new Map();
  for (const day of DAYS) {
    for (const entry of schedule[day]) {
      const joined = joinedActivity(schedule, day, entry);
      if (joined.day !== day) continue;
      const { start, end, activity, color, notification, startLead = null, endLead = null } = joined.activity;
      const key = JSON.stringify([start, end, activity, color, notification, startLead, endLead]);
      if (!groups.has(key)) groups.set(key, { days: [], activity: joined.activity });
      groups.get(key).days.push(day);
    }
  }
  return [...groups.values()].sort((first, second) => first.activity.start - second.activity.start);
}

// Activities that begin on a day, without the end of the previous night.
function startingOn(schedule, day) {
  return schedule[day].map(entry => joinedActivity(schedule, day, entry)).filter(joined => joined.day === day).map(joined => joined.activity);
}

function hasActivity(schedule, day, activity) {
  return startingOn(schedule, day).some(entry => sameActivity(entry, activity));
}

export function matchingDays(schedule, activity) {
  return DAYS.filter(day => hasActivity(schedule, day, activity));
}

export function removeActivity(schedule, days, activity) {
  const removed = days.filter(day => hasActivity(schedule, day, activity)).flatMap(day => splitActivity(day, activity));
  return Object.fromEntries(DAYS.map(day => [day, schedule[day].filter(entry =>
    !removed.some(part => part.day === day && sameActivity(part.entry, entry)))]));
}

export function putActivity(schedule, days, activity, original = null) {
  if (!days.length || days.some(day => !DAYS.includes(day)) || new Set(days).size !== days.length) {
    throw new Error("활동을 적용할 요일을 선택하세요.");
  }
  const errors = validateActivity({ ...activity, end: crossesMidnight(activity) ? MINUTES_PER_DAY : activity.end });
  if (errors.length) throw new Error(errors.join(" "));

  const base = original ? removeActivity(schedule, [...new Set([...original.days, ...days])], original.activity) : schedule;
  const updated = Object.fromEntries(DAYS.map(day => [day, [...base[day]]]));
  for (const part of days.flatMap(day => splitActivity(day, activity))) updated[part.day].push(part.entry);
  for (const day of DAYS) {
    updated[day].sort((first, second) => first.start - second.start);
    const [overlap] = overlapsInDay(updated[day]);
    if (overlap) {
      const [first, second] = overlap;
      throw new Error(`${DAY_NAMES[day]} ${formatRange(first)} ${first.activity} 및 ${formatRange(second)} ${second.activity} 일정이 겹칩니다.`);
    }
  }
  return updated;
}

// Add an activity in the time that is still free. It gives way to what continues from the night before or begins the next day.
function fitActivity(schedule, day, activity) {
  const next = shiftedDay(day, 1);
  const taken = [
    ...schedule[day].map(entry => [entry.start, entry.end]),
    ...schedule[next].map(entry => [entry.start + MINUTES_PER_DAY, entry.end + MINUTES_PER_DAY]),
  ];
  const wantedEnd = activity.end + (crossesMidnight(activity) ? MINUTES_PER_DAY : 0);
  let { start } = activity;
  for (const [from, to] of taken) if (from <= start && start < to) start = to;
  const end = Math.min(wantedEnd, ...taken.filter(([from]) => from > start).map(([from]) => from));
  const changed = start !== activity.start || end !== wantedEnd;
  if (start >= Math.min(end, MINUTES_PER_DAY)) return { schedule, changed };
  const fitted = { ...activity, start, end: end > MINUTES_PER_DAY ? end - MINUTES_PER_DAY : end };
  return { schedule: putActivity(schedule, [day], fitted), changed };
}

// Replace what begins on the given days. A night that began the day before stays whole.
export function replaceDays(schedule, days, activities) {
  let result = schedule;
  const adjusted = new Set();
  for (const day of days) {
    for (const activity of startingOn(schedule, day)) result = removeActivity(result, [day], activity);
  }
  for (const day of days) {
    for (const activity of activities) {
      const fitted = fitActivity(result, day, activity);
      result = fitted.schedule;
      if (fitted.changed) adjusted.add(activity.activity.trim());
    }
  }
  return { schedule: result, adjusted: [...adjusted] };
}

export function copyDay(schedule, from, targets) {
  return replaceDays(schedule, targets, startingOn(schedule, from));
}

export function suggestColor(schedule, name = "") {
  const entries = DAYS.flatMap(day => schedule[day]);
  const known = entries.find(entry => entry.activity.trim() === name.trim());
  if (name.trim() && known) return known.color;
  const uses = PALETTE.map(color => new Set(entries.filter(entry => entry.color.toUpperCase() === color).map(entry => entry.activity)).size);
  return PALETTE[uses.indexOf(Math.min(...uses))];
}

function freeTime(start, end) {
  return { start, end, activity: "자유시간", color: null, notification: false, free: true };
}

export function daySegments(entries) {
  const segments = [];
  let previousEnd = 0;
  for (const activity of entries) {
    if (activity.start > previousEnd) segments.push(freeTime(previousEnd, activity.start));
    segments.push(activity);
    previousEnd = activity.end;
  }
  if (previousEnd < MINUTES_PER_DAY) segments.push(freeTime(previousEnd, MINUTES_PER_DAY));
  return segments;
}

// A plan is a weekly schedule plus the entries that replace it on single dates.
export function entriesOn(plan, date) {
  return plan.overrides?.[dateKey(date)] ?? plan.schedule[dayCode(date)];
}

function joinsNextDay(last, first) {
  if (last.free && first.free) return last.start > 0 && first.end < MINUTES_PER_DAY;
  return !last.free && !first.free && continuesOvernight(last, first);
}

export function currentActivity(plan, now) {
  const minute = clockMinute(now);
  const segmentsAt = offset => daySegments(entriesOn(plan, shiftedDate(now, offset)));
  const segment = segmentsAt(0).find(({ start, end }) => start <= minute && minute < end);
  let first = segment;
  let last = segment;
  let startOffset = 0;
  let endOffset = 0;
  while (first.start === 0 && startOffset > -DAYS.length) {
    const previous = segmentsAt(startOffset - 1).at(-1);
    if (!joinsNextDay(previous, first)) break;
    first = previous;
    startOffset--;
  }
  while (last.end === MINUTES_PER_DAY && endOffset < DAYS.length) {
    const [next] = segmentsAt(endOffset + 1);
    if (!joinsNextDay(last, next)) break;
    last = next;
    endOffset++;
  }
  const start = startOffset * MINUTES_PER_DAY + first.start;
  const end = endOffset * MINUTES_PER_DAY + last.end;
  return {
    activity: { ...segment, start: first.start, end: last.end },
    segment, startOffset, endOffset,
    progress: (minute - start) / (end - start),
    remainingSeconds: Math.ceil((end - minute) * 60 - 1e-9),
  };
}

export function nextActivity(plan, now) {
  const minute = clockMinute(now);
  for (let offset = 0; offset <= DAYS.length; offset++) {
    const date = shiftedDate(now, offset);
    const entries = entriesOn(plan, date);
    const last = entriesOn(plan, shiftedDate(now, offset - 1)).at(-1);
    const activity = entries.find(entry => (offset > 0 || entry.start > minute) && !continuesOvernight(last, entry));
    if (activity) return { activity, day: dayCode(date), offset, date };
  }
  return null;
}

function timeOn(date, minute) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minute);
}

// Activities that begin on a date, with the real end time even when they run past midnight.
export function occurrencesOn(plan, date) {
  const before = entriesOn(plan, shiftedDate(date, -1)).at(-1);
  return entriesOn(plan, date).filter(entry => !continuesOvernight(before, entry)).map(entry => {
    let last = entry;
    let offset = 0;
    while (offset < DAYS.length) {
      const [next] = entriesOn(plan, shiftedDate(date, offset + 1));
      if (!continuesOvernight(last, next)) break;
      last = next;
      offset++;
    }
    return { activity: entry, start: timeOn(date, entry.start), end: timeOn(shiftedDate(date, offset), last.end) };
  });
}

// Edit single dates with the weekly functions: a date and its neighbours never share a weekday.
export function weekAround(plan, date) {
  return Object.fromEntries([-3, -2, -1, 0, 1, 2, 3].map(offset => {
    const near = shiftedDate(date, offset);
    return [dayCode(near), entriesOn(plan, near)];
  }));
}

export function withDatedChanges(plan, date, week) {
  const overrides = { ...plan.overrides };
  for (const offset of [-3, -2, -1, 0, 1, 2, 3]) {
    const near = shiftedDate(date, offset);
    const day = dayCode(near);
    if (sameEntries(week[day], entriesOn(plan, near))) continue;
    if (sameEntries(week[day], plan.schedule[day])) delete overrides[dateKey(near)];
    else overrides[dateKey(near)] = week[day];
  }
  return overrides;
}

// Change what begins on one date. The end of its last night is kept on the next date.
export function replaceDate(plan, date, day) {
  const { schedule, adjusted } = replaceDays(weekAround(plan, date), [dayCode(date)], day ? startingOn(plan.schedule, day) : []);
  return { overrides: withDatedChanges(plan, date, schedule), adjusted };
}

export function resetDate(plan, date) {
  const day = dayCode(date);
  const next = shiftedDay(day, 1);
  const week = replaceDays(weekAround(plan, date), [day], []).schedule;
  const weekly = plan.schedule[day];
  const last = weekly.length ? joinedActivity(plan.schedule, day, weekly.at(-1)) : null;
  if (!last || last.day !== day || !crossesMidnight(last.activity)) return withDatedChanges(plan, date, { ...week, [day]: weekly });
  const { schedule } = fitActivity({ ...week, [day]: weekly.slice(0, -1) }, day, last.activity);
  return withDatedChanges(plan, date, { ...schedule, [day]: weekly, [next]: schedule[next] });
}

// Extend the current activity (or the wait for the next one). Free time absorbs the delay before later activities move.
export function delayActivities(entries, minute, delay) {
  const later = entries.filter(entry => entry.start > minute);
  const result = entries.filter(entry => entry.end <= minute);
  const current = entries.find(entry => entry.start <= minute && minute < entry.end);
  const removed = [];
  const shortened = [];
  let moved = 0;
  let edge = later.length ? later[0].start + delay : 0;
  if (current) {
    edge = Math.min(MINUTES_PER_DAY, current.end + delay);
    result.push({ ...current, end: edge });
  }
  for (const entry of later) {
    if (entry.start >= edge) {
      result.push(entry);
      edge = entry.end;
      continue;
    }
    const length = entry.end - entry.start;
    const end = entry.end === MINUTES_PER_DAY ? MINUTES_PER_DAY : Math.min(MINUTES_PER_DAY, edge + length);
    if (edge >= end) {
      removed.push(entry);
      continue;
    }
    moved++;
    if (end - edge < length) shortened.push(entry.activity);
    result.push({ ...entry, start: edge, end });
    edge = end;
  }
  return { entries: result, moved, removed, shortened, extended: current ? result.find(entry => entry.start === current.start).end - current.end : 0 };
}

export function weeklyTotals(schedule) {
  const totals = new Map();
  let used = 0;
  for (const entry of DAYS.flatMap(day => schedule[day])) {
    const name = entry.activity.trim();
    const minutes = entry.end - entry.start;
    used += minutes;
    if (!totals.has(name)) totals.set(name, { name, color: entry.color, minutes: 0 });
    totals.get(name).minutes += minutes;
  }
  return {
    activities: [...totals.values()].sort((first, second) => second.minutes - first.minutes),
    free: DAYS.length * MINUTES_PER_DAY - used,
  };
}

export function scheduleChanges(previous, next) {
  const changes = [];
  for (const day of DAYS) {
    const before = new Map(previous[day].map(activity => [activity.start, activity]));
    const after = new Map(next[day].map(activity => [activity.start, activity]));
    const starts = [...new Set([...before.keys(), ...after.keys()])].sort((first, second) => first - second);
    for (const start of starts) {
      const oldActivity = before.get(start);
      const newActivity = after.get(start);
      if (sameActivity(oldActivity, newActivity)) continue;
      changes.push({ day, before: oldActivity, after: newActivity });
    }
  }
  return changes;
}
