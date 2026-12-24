import { exportScheduleCsv, parseScheduleCsv } from "./csv_handler.js";
import { crossesMidnight, dayCode, logicalActivities, shiftedDate } from "./schedule.js";

const MAX_SHARED_BYTES = 300000;
const SHARE_PREFIX = "#share=";

async function transform(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
    size += value.length;
    if (size > MAX_SHARED_BYTES) throw new Error("공유 링크의 시간표가 너무 큽니다.");
    chunks.push(value);
  }
}

function toBase64Url(bytes) {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), character => character.charCodeAt(0));
}

// The schedule travels after the # mark, which browsers do not send to the server.
export async function createShareLink({ name, schedule }, pageUrl) {
  const bytes = new TextEncoder().encode(JSON.stringify({ name, csv: exportScheduleCsv(schedule) }));
  const packed = globalThis.CompressionStream ? `z${toBase64Url(await transform(bytes, new CompressionStream("deflate-raw")))}` : `t${toBase64Url(bytes)}`;
  const url = new URL(pageUrl);
  url.search = "";
  url.hash = "";
  return `${url.href}${SHARE_PREFIX}${packed}`;
}

export function isShareLink(hash) {
  return hash.startsWith(SHARE_PREFIX);
}

export async function readShareLink(hash) {
  const packed = hash.slice(SHARE_PREFIX.length);
  let shared = null;
  try {
    let bytes = fromBase64Url(packed.slice(1));
    if (packed[0] === "z") bytes = await transform(bytes, new DecompressionStream("deflate-raw"));
    shared = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("공유 링크를 읽을 수 없습니다. 링크가 잘렸거나 브라우저가 오래되었을 수 있습니다.");
  }
  const { schedule } = parseScheduleCsv(String(shared?.csv ?? ""));
  if (!schedule) throw new Error("공유 링크의 시간표가 올바르지 않습니다.");
  const name = typeof shared.name === "string" && shared.name.trim() ? shared.name.trim().slice(0, 30) : "공유받은 시간표";
  return { name, schedule };
}

function escapeText(text) {
  return text.replace(/[\\;,]/g, character => `\\${character}`).replace(/\r\n|\r|\n/g, "\\n");
}

// Calendar files limit a line to 75 bytes. Continuation lines start with a space.
function foldLine(line) {
  const encoder = new TextEncoder();
  let folded = "";
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 74) {
      folded += "\r\n ";
      size = 1;
    }
    folded += character;
    size += bytes;
  }
  return folded;
}

function stableId(text) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

export function exportCalendar({ name, schedule }, startLeadMinutes, now = new Date()) {
  const pad = value => String(value).padStart(2, "0");
  const localTime = (date, minute) => {
    const time = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minute);
    return `${time.getFullYear()}${pad(time.getMonth() + 1)}${pad(time.getDate())}T${pad(time.getHours())}${pad(time.getMinutes())}00`;
  };
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Life Planner//KO", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeText(name)}`];
  for (const { days, activity } of logicalActivities(schedule)) {
    const first = [0, 1, 2, 3, 4, 5, 6].map(offset => shiftedDate(now, offset)).find(date => days.includes(dayCode(date)));
    const lastDay = crossesMidnight(activity) ? shiftedDate(first, 1) : first;
    const title = escapeText(activity.activity.trim());
    lines.push(
      "BEGIN:VEVENT", `UID:${stableId([name, days, activity.start, activity.end, title].join("|"))}@life-planner`, `DTSTAMP:${stamp}`,
      `DTSTART:${localTime(first, activity.start)}`, `DTEND:${localTime(lastDay, activity.end)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${days.map(day => day.slice(0, 2)).join(",")}`, `SUMMARY:${title}`, "TRANSP:TRANSPARENT",
    );
    if (activity.notification) {
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, `TRIGGER:-PT${activity.startLead ?? startLeadMinutes}M`, "END:VALARM");
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
