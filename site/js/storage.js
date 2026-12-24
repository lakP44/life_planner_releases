import {
  dateFromKey, dateKey, DAYS, emptySchedule, isValidDay, isValidSchedule, sameEntries, sameSchedule, shiftedDate, validateActivity,
} from "./schedule.js";

// Keys do not contain the deployed path, so renaming the site keeps everyone's data on the same origin.
const ROOT = "life-planner";
export const USERS_KEY = `${ROOT}:users`;
export const planKey = userId => `${ROOT}:plan:${userId}`;
export const settingsKey = userId => `${ROOT}:settings:${userId}`;
export const damagedKey = userId => `${ROOT}:damaged:${userId}`;
export const syncKey = userId => `${ROOT}:sync:${userId}`;
export const ALERTS_KEY = `${ROOT}:alerts`;
export const LAST_BACKUP_KEY = `${ROOT}:last-backup`;
export const PLAN_VERSION = 2;
const MAX_HISTORY = 20;
const KEEP_PAST_DAYS = 7;
const FIRST_USER_NAME = "나";
const FIRST_PLAN_NAME = "평소";

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "system", keepAwake: false, clockOnly: false, nightDim: false, nightStart: "22:00", nightEnd: "07:00",
  notificationsEnabled: false, startAlert: true, startLeadMinutes: 0, leadMinutes: 5, sound: "chime", volume: 65, voice: false,
});

export function withAppLock(name, callback) {
  return globalThis.window?.navigator.locks?.request(`${ROOT}:${name}`, callback) ?? Promise.resolve().then(callback);
}

export function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

export class ScheduleConflictError extends Error {
  constructor() {
    super("다른 탭에서 시간표가 바뀌었습니다. 최신 시간표를 확인한 뒤 다시 시도하세요.");
  }
}

// Keeps the app usable for one visit when the browser refuses LocalStorage.
export function createMemoryStorage() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
  };
}

function storageKeys(storage) {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(key => key !== null);
}

export function createPlan(name, schedule = emptySchedule(), overrides = {}) {
  return { id: newId(), name, schedule, overrides, changedAt: Date.now() };
}

function createDocument(owner, plans, activePlanId = plans[0].id) {
  return { version: PLAN_VERSION, revision: newId(), savedAt: Date.now(), owner, activePlanId, plans, history: [] };
}

function isValidOverrides(overrides) {
  return !!overrides && typeof overrides === "object" &&
    Object.entries(overrides).every(([key, entries]) => dateFromKey(key) && isValidDay(entries));
}

export function isValidPlans(plans, activePlanId) {
  return Array.isArray(plans) && plans.length > 0 && plans.some(plan => plan?.id === activePlanId) &&
    plans.every(plan => typeof plan?.id === "string" && typeof plan.name === "string" &&
      isValidSchedule(plan.schedule) && isValidOverrides(plan.overrides));
}

function salvageDay(entries) {
  const kept = [];
  const valid = (Array.isArray(entries) ? entries : []).filter(entry => entry && validateActivity(entry).length === 0);
  for (const entry of valid.sort((first, second) => first.start - second.start)) {
    if (!kept.length || kept.at(-1).end <= entry.start) kept.push(entry);
  }
  return kept;
}

function salvageSchedule(schedule) {
  return Object.fromEntries(DAYS.map(day => [day, salvageDay(schedule?.[day])]));
}

function salvagePlans(parsed) {
  if (!Array.isArray(parsed?.plans)) return [];
  return parsed.plans.filter(plan => plan && typeof plan === "object").map((plan, index) => createPlan(
    typeof plan.name === "string" && plan.name.trim() ? plan.name : `시간표 ${index + 1}`,
    salvageSchedule(plan.schedule),
    Object.fromEntries(Object.entries(plan.overrides ?? {}).filter(([key]) => dateFromKey(key)).map(([key, entries]) => [key, salvageDay(entries)])),
  ));
}

export function readDocument(storage, userId) {
  const raw = storage.getItem(planKey(userId));
  if (raw === null) return { status: "missing", raw };
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "damaged", raw, parsed };
  }
  if (Number.isInteger(parsed?.version) && parsed.version > PLAN_VERSION) return { status: "newer", raw };
  if (parsed?.version !== PLAN_VERSION || typeof parsed.revision !== "string" || !isValidPlans(parsed.plans, parsed.activePlanId)) {
    return { status: "damaged", raw, parsed };
  }
  const history = (Array.isArray(parsed.history) ? parsed.history : [])
    .filter(item => typeof item?.id === "string" && isValidPlans(item.plans, item.activePlanId));
  return { status: "ok", raw, document: { ...parsed, history } };
}

// Dates that have passed do not count as a change.
export function pruneOverrides(plan, today = new Date()) {
  const oldest = dateKey(shiftedDate(today, -KEEP_PAST_DAYS));
  return { ...plan, overrides: Object.fromEntries(Object.entries(plan.overrides).filter(([key]) => key >= oldest)) };
}

function writeDocument(storage, userId, document) {
  let { history } = document;
  while (true) {
    try {
      storage.setItem(planKey(userId), JSON.stringify({ ...document, history }));
      return { ...document, history };
    } catch (error) {
      if (!history.length) throw error;
      history = history.slice(0, Math.floor(history.length / 2));
    }
  }
}

export function samePlan(first, second) {
  const dates = Object.keys(first.overrides);
  return first.id === second.id && first.name === second.name && sameSchedule(first.schedule, second.schedule) &&
    dates.length === Object.keys(second.overrides).length &&
    dates.every(key => second.overrides[key] && sameEntries(first.overrides[key], second.overrides[key]));
}

export function samePlanList(first, second) {
  return first.length === second.length && first.every((plan, index) => samePlan(plan, second[index]));
}

function samePlans(first, second) {
  return first.activePlanId === second.activePlanId && samePlanList(first.plans, second.plans);
}

export function saveDocument(storage, userId, { plans, activePlanId }, expectedRevision, label) {
  if (!isValidPlans(plans, activePlanId)) throw new Error("유효하지 않은 시간표입니다.");
  return withAppLock("schedule", () => {
    const current = readDocument(storage, userId);
    if (current.status !== "ok" || current.document.revision !== expectedRevision) throw new ScheduleConflictError();
    const { document } = current;
    const now = Date.now();
    const next = {
      activePlanId,
      plans: plans.map(plan => {
        const pruned = pruneOverrides(plan);
        const before = document.plans.find(item => item.id === plan.id);
        return before && samePlan(pruneOverrides(before), pruned) ? { ...pruned, changedAt: before.changedAt } : { ...pruned, changedAt: now };
      }),
    };
    if (samePlans(document, next)) return document;
    const history = [
      { id: newId(), savedAt: now, label, activePlanId: document.activePlanId, plans: document.plans },
      ...document.history,
    ].slice(0, MAX_HISTORY);
    return writeDocument(storage, userId, { ...document, ...next, revision: newId(), savedAt: now, history });
  });
}

export function recoverDocument(storage, userId, owner) {
  return withAppLock("schedule", () => {
    const current = readDocument(storage, userId);
    if (current.status === "ok") return current.document;
    if (current.raw !== null) storage.setItem(damagedKey(userId), current.raw);
    const plans = salvagePlans(current.parsed);
    return writeDocument(storage, userId, createDocument(owner, plans.length ? plans : [createPlan(FIRST_PLAN_NAME)]));
  });
}

function readUsers(storage) {
  try {
    const { activeId, users } = JSON.parse(storage.getItem(USERS_KEY));
    const valid = users.filter(user => typeof user?.id === "string" && typeof user.name === "string");
    if (!valid.length) return null;
    return { activeId: valid.some(user => user.id === activeId) ? activeId : valid[0].id, users: valid };
  } catch {
    return null;
  }
}

export function writeUsers(storage, { activeId, users }) {
  storage.setItem(USERS_KEY, JSON.stringify({ version: PLAN_VERSION, activeId, users }));
  return { activeId, users };
}

function ownerName(raw) {
  try {
    const { owner } = JSON.parse(raw);
    return typeof owner === "string" && owner.trim() ? owner : FIRST_USER_NAME;
  } catch {
    return FIRST_USER_NAME;
  }
}

// Version 1 stored one schedule per deployed path. It is copied, never changed, so an old tab still works.
function readLegacy(storage, path) {
  const keys = storageKeys(storage).filter(key => /^life-planner:\/.*:schedule$/.test(key));
  const preferred = `${ROOT}:${path}:schedule`;
  const key = keys.includes(preferred) ? preferred : keys[0];
  if (!key) return null;
  const raw = storage.getItem(key);
  const settings = storage.getItem(key.replace(/:schedule$/, ":settings"));
  try {
    const { version, schedule, backup } = JSON.parse(raw);
    if (version === 1 && isValidSchedule(schedule)) {
      return { schedule, backup: backup !== null && isValidSchedule(backup) ? backup : null, settings, raw, damaged: false };
    }
    return { schedule: salvageSchedule(schedule), backup: null, settings, raw, damaged: true };
  } catch {
    return { schedule: emptySchedule(), backup: null, settings, raw, damaged: true };
  }
}

export function addUserDocument(storage, name, plans = [createPlan(FIRST_PLAN_NAME)], activePlanId = plans[0].id) {
  const user = { id: newId(), name };
  writeDocument(storage, user.id, createDocument(name, plans, activePlanId));
  return user;
}

export function openUsers(storage, path = new URL("../", import.meta.url).pathname) {
  return withAppLock("users", () => {
    const saved = readUsers(storage);
    if (saved) return { ...saved, origin: "saved" };

    const planPrefix = planKey("");
    const orphans = storageKeys(storage).filter(key => key.startsWith(planPrefix))
      .map(key => ({ id: key.slice(planPrefix.length), name: ownerName(storage.getItem(key)) }));
    if (orphans.length) return { ...writeUsers(storage, { activeId: orphans[0].id, users: orphans }), origin: "rebuilt" };

    const legacy = readLegacy(storage, path);
    const plan = createPlan(FIRST_PLAN_NAME, legacy?.schedule);
    const document = createDocument(FIRST_USER_NAME, [plan]);
    if (legacy?.backup) {
      document.history = [{ id: newId(), savedAt: Date.now(), label: "이전 버전에서 저장한 시간표", activePlanId: plan.id, plans: [{ ...plan, schedule: legacy.backup }] }];
    }
    const user = { id: newId(), name: FIRST_USER_NAME };
    writeDocument(storage, user.id, document);
    if (legacy?.settings) storage.setItem(settingsKey(user.id), legacy.settings);
    if (legacy?.damaged) storage.setItem(damagedKey(user.id), legacy.raw);
    const origin = !legacy ? "new" : legacy.damaged ? "damaged" : "upgraded";
    return { ...writeUsers(storage, { activeId: user.id, users: [user] }), origin };
  });
}

export function removeUserData(storage, userId) {
  for (const key of [planKey(userId), settingsKey(userId), damagedKey(userId), syncKey(userId)]) storage.removeItem(key);
}

export function normalizeSettings(value) {
  const saved = value && typeof value === "object" ? value : {};
  const settings = { ...DEFAULT_SETTINGS };
  const inRange = (number, limit) => Number.isInteger(number) && number >= 0 && number <= limit;
  for (const key of ["keepAwake", "clockOnly", "nightDim", "notificationsEnabled", "startAlert", "voice"]) {
    if (typeof saved[key] === "boolean") settings[key] = saved[key];
  }
  for (const key of ["startLeadMinutes", "leadMinutes"]) if (inRange(saved[key], 1440)) settings[key] = saved[key];
  for (const key of ["nightStart", "nightEnd"]) if (/^([01]\d|2[0-3]):[0-5]\d$/.test(saved[key])) settings[key] = saved[key];
  if (inRange(saved.volume, 100)) settings.volume = saved.volume;
  if (["system", "light", "dark"].includes(saved.theme)) settings.theme = saved.theme;
  if (["chime", "bell", "silent"].includes(saved.sound)) settings.sound = saved.sound;
  return settings;
}

export function readSettings(storage, userId) {
  try {
    return normalizeSettings(JSON.parse(storage.getItem(settingsKey(userId))));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSetting(storage, userId, key, value) {
  return withAppLock("settings", () => {
    const settings = normalizeSettings({ ...readSettings(storage, userId), [key]: value });
    storage.setItem(settingsKey(userId), JSON.stringify(settings));
    return settings;
  });
}

export function exportBackup(storage, users) {
  const saved = users.map(user => ({ user, result: readDocument(storage, user.id) })).filter(({ result }) => result.status === "ok");
  return JSON.stringify({
    app: ROOT, type: "backup", version: PLAN_VERSION, exportedAt: new Date().toISOString(),
    users: saved.map(({ user, result }) => ({
      name: user.name, activePlanId: result.document.activePlanId, plans: result.document.plans, settings: readSettings(storage, user.id),
    })),
  }, null, 2);
}

export function parseBackup(text) {
  let backup = null;
  try {
    backup = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Life Planner 백업 파일이 아닙니다.");
  }
  if (backup?.app !== ROOT || backup.type !== "backup" || !Array.isArray(backup.users) || !backup.users.length) {
    throw new Error("Life Planner 백업 파일이 아닙니다.");
  }
  if (backup.version > PLAN_VERSION) throw new Error("더 새로운 버전에서 만든 백업입니다. 앱을 새로고침한 뒤 다시 시도하세요.");
  return backup.users.map(user => {
    if (!isValidPlans(user?.plans, user?.activePlanId)) throw new Error("백업 파일의 시간표가 손상되어 불러올 수 없습니다.");
    const name = typeof user.name === "string" && user.name.trim() ? user.name.trim().slice(0, 30) : FIRST_USER_NAME;
    return { name, plans: user.plans, activePlanId: user.activePlanId, settings: normalizeSettings(user.settings) };
  });
}
