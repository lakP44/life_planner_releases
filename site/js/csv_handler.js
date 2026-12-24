import {
  crossesMidnight, DAYS, DAY_NAMES, emptySchedule, formatTime, logicalActivities, MINUTES_PER_DAY,
  overlapsInDay, parseTimeInput, PALETTE, splitActivity, validateActivity,
} from "./schedule.js";

export const CSV_HEADER = "days,start_time,end_time,activity,color,notification";
const LEAD_COLUMNS = ["start_alert", "end_alert"];
const REQUIRED_COLUMNS = ["days", "start_time", "end_time", "activity"];
const DAY_GROUPS = { 평일: DAYS.slice(0, 5), 주말: DAYS.slice(5), 매일: DAYS, WEEKDAYS: DAYS.slice(0, 5), WEEKENDS: DAYS.slice(5), DAILY: DAYS };
const TRUE_WORDS = ["true", "yes", "y", "1", "o", "on", "켬", "켜짐", "예"];
const FALSE_WORDS = ["false", "no", "n", "0", "x", "off", "끔", "꺼짐", "아니오"];

function readRecords(text, delimiter, firstLine) {
  const records = [];
  let line = firstLine;
  let recordLine = firstLine;
  let fields = [];
  let value = "";
  let state = "field";

  function finishField() {
    fields.push(state === "closed" ? value : value.trim());
    value = "";
    state = "field";
  }

  function finishRecord() {
    finishField();
    if (fields.some(field => field)) records.push({ line: recordLine, fields });
    fields = [];
  }

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === "\r" || character === "\n") {
      const newline = character === "\r" && text[index + 1] === "\n" ? "\r\n" : character;
      index += newline.length - 1;
      line++;
      if (state === "quoted") {
        value += newline;
      } else {
        finishRecord();
        recordLine = line;
      }
    } else if (state === "quoted") {
      if (character !== '"') {
        value += character;
      } else if (text[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        state = "closed";
      }
    } else if (character === delimiter) {
      finishField();
    } else if (state === "closed") {
      if (character.trim()) return { error: { line: recordLine, message: "닫는 큰따옴표 뒤에는 쉼표나 줄바꿈이 와야 합니다." } };
    } else if (character === '"') {
      if (value.trim()) return { error: { line: recordLine, message: "따옴표가 있는 필드는 전체를 큰따옴표로 감싸세요." } };
      value = "";
      state = "quoted";
    } else {
      value += character;
    }
  }
  if (state === "quoted") return { error: { line: recordLine, message: "닫는 큰따옴표가 없습니다." } };
  finishRecord();
  return { records };
}

// AI answers often wrap the table in a code block with an explanation around it.
function findTable(text) {
  const header = /^[^\S\r\n]*"?days"?[^\S\r\n]*([,;\t])/im.exec(text);
  if (!header) return null;
  const table = text.slice(header.index);
  const fence = table.search(/^[^\S\r\n]*```/m);
  return {
    table: fence < 0 ? table : table.slice(0, fence),
    delimiter: header[1],
    line: text.slice(0, header.index).split(/\r\n|\r|\n/).length,
  };
}

function parseDay(text) {
  const code = text.trim().toUpperCase().replace(/요일$/, "");
  if (DAYS.includes(code.slice(0, 3)) && /^...(S|R|RS|DAY|SDAY|NESDAY|RSDAY|URDAY)?$/.test(code)) return code.slice(0, 3);
  return DAYS.find(day => DAY_NAMES[day][0] === code) ?? null;
}

function parseDays(text) {
  const days = new Set();
  for (const part of text.split(/[|,/·+\s]+/).filter(Boolean)) {
    const group = DAY_GROUPS[part.toUpperCase()];
    const range = part.split(/[-~–]/).map(parseDay);
    if (group) {
      group.forEach(day => days.add(day));
    } else if (range.length === 2 && range.every(Boolean)) {
      const length = (DAYS.indexOf(range[1]) - DAYS.indexOf(range[0]) + DAYS.length) % DAYS.length;
      for (let offset = 0; offset <= length; offset++) days.add(DAYS[(DAYS.indexOf(range[0]) + offset) % DAYS.length]);
    } else if (range.length === 1 && range[0]) {
      days.add(range[0]);
    } else {
      return null;
    }
  }
  return days.size ? DAYS.filter(day => days.has(day)) : null;
}

function parseFlag(text) {
  const word = text.toLowerCase();
  if (!word || TRUE_WORDS.includes(word)) return true;
  return FALSE_WORDS.includes(word) ? false : null;
}

function parseLead(text) {
  if (!text) return null;
  return /^\d+$/.test(text) ? Number(text) : NaN;
}

export function parseScheduleCsv(text) {
  const found = findTable(text.replace(/^\uFEFF/, ""));
  if (!found) return { schedule: null, errors: [{ line: 1, message: `첫 줄에 ${CSV_HEADER} 헤더가 있어야 합니다.` }] };
  const { records, error } = readRecords(found.table, found.delimiter, found.line);
  if (error) return { schedule: null, errors: [error] };

  const [header, ...rows] = records;
  const columns = header.fields.map(field => field.toLowerCase());
  const missing = REQUIRED_COLUMNS.filter(column => !columns.includes(column));
  if (missing.length) return { schedule: null, errors: [{ line: header.line, message: `헤더에 ${missing.join(", ")} 항목이 없습니다.` }] };

  const schedule = emptySchedule();
  const errors = [];
  const lines = new Map();
  const colors = new Map();
  for (const { line, fields } of rows) {
    if (fields.length < columns.length && fields.length !== columns.filter(Boolean).length || fields.slice(columns.length).some(Boolean)) {
      errors.push({ line, message: `필드가 ${columns.length}개여야 합니다. 활동 이름에 쉼표가 있으면 큰따옴표로 감싸세요.` });
      continue;
    }
    const row = Object.fromEntries(columns.map((column, index) => [column, fields[index] ?? ""]));
    const days = parseDays(row.days);
    let color = row.color ?? "";
    if (/^[0-9a-f]{6}$/i.test(color)) color = `#${color}`;
    if (!color) {
      if (!colors.has(row.activity)) colors.set(row.activity, PALETTE[colors.size % PALETTE.length]);
      color = colors.get(row.activity);
    }
    const start = parseTimeInput(row.start_time);
    const endTime = parseTimeInput(row.end_time, true);
    const entry = {
      start, end: endTime === 0 ? MINUTES_PER_DAY : endTime, activity: row.activity, color, notification: parseFlag(row.notification ?? ""),
    };
    const startLead = parseLead(row.start_alert);
    const endLead = parseLead(row.end_alert);
    if (startLead !== null) entry.startLead = startLead;
    if (endLead !== null) entry.endLead = endLead;
    const messages = validateActivity({ ...entry, end: crossesMidnight(entry) ? MINUTES_PER_DAY : entry.end });
    if (!days) messages.unshift("요일은 MON~SUN 코드나 월~일로 입력하세요.");
    if (messages.length) {
      errors.push(...messages.map(message => ({ line, message })));
      continue;
    }
    for (const part of days.flatMap(day => splitActivity(day, entry))) {
      schedule[part.day].push(part.entry);
      lines.set(part.entry, line);
    }
  }

  for (const day of DAYS) {
    schedule[day].sort((first, second) => first.start - second.start);
    for (const [first, second] of overlapsInDay(schedule[day])) {
      errors.push({ line: lines.get(second), message: `${DAY_NAMES[day]} 일정이 ${lines.get(first)}행과 겹칩니다.` });
    }
  }
  return errors.length ? { schedule: null, errors: errors.sort((first, second) => first.line - second.line) } : { schedule, errors };
}

function escapeField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replaceAll('"', '""')}"` : text;
}

export function exportScheduleCsv(schedule) {
  const rows = logicalActivities(schedule);
  const hasLeads = rows.some(({ activity }) => (activity.startLead ?? activity.endLead ?? null) !== null);
  const lines = rows.map(({ days, activity }) => [
    days.join("|"), formatTime(activity.start), formatTime(activity.end), activity.activity, activity.color, activity.notification,
    ...(hasLeads ? [activity.startLead ?? "", activity.endLead ?? ""] : []),
  ].map(escapeField).join(","));
  const header = hasLeads ? [CSV_HEADER, ...LEAD_COLUMNS].join(",") : CSV_HEADER;
  return [header, ...lines].join("\r\n") + "\r\n";
}

// Korean Excel saves CSV files in its own encoding unless UTF-8 is chosen.
export function decodeCsvFile(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("euc-kr", { fatal: true }).decode(buffer);
  }
}

export function aiInstructions(schedule) {
  return `아래는 매주 반복되는 내 생활 시간표입니다. 맨 아래에 적은 요청대로 고쳐서 전체 시간표를 CSV 코드블록 하나로 돌려주세요.

규칙
- 첫 줄은 ${CSV_HEADER} 헤더입니다.
- days: MON, TUE, WED, THU, FRI, SAT, SUN. 여러 요일은 MON|WED|FRI처럼 이어 씁니다.
- start_time, end_time: 24시간제 HH:mm. 하루의 끝은 24:00입니다. 자정을 넘기는 활동은 23:00,07:00처럼 한 줄로 쓰고, days에는 시작하는 요일을 적습니다.
- activity: 활동 이름. 쉼표가 들어가면 큰따옴표로 감쌉니다.
- color: #RRGGBB. 활동마다 다른 색을 쓰고, 같은 활동은 색을 통일합니다.
- notification: 알림을 받을 활동은 true, 아니면 false.
- 같은 요일에서 시간이 겹치면 안 됩니다. 비워 둔 시간은 자유시간으로 표시됩니다.
- 바꾸지 않는 활동도 빠짐없이 포함합니다.

현재 시간표
\`\`\`csv
${exportScheduleCsv(schedule).replaceAll("\r\n", "\n")}\`\`\`

요청:
`;
}
