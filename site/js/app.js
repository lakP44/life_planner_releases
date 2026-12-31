import { createActivityDialog, dateOfDay, endLeadLabel, formatDate, leadOptions, startLeadLabel } from "./activity_dialog.js";
import { createDial } from "./clock.js";
import { GOOGLE_CLIENT_ID, SUPPORT_URL } from "./config.js";
import { createDayChange } from "./day_change.js";
import { bindFullscreen, createWakeLock, registerServiceWorker, setupInstallation } from "./display.js";
import { createDriveSync, createGoogleLogin } from "./drive_sync.js";
import { examples } from "./examples.js";
import { alertsBetween, createNotifier, notificationPermission } from "./notification.js";
import {
  clockMinute, countActivities, currentActivity, dateKey, dayCode, daySegments, DAYS, DAY_NAMES, entriesOn, formatRange,
  formatTime, nextActivity, parseTime, shiftedDate,
} from "./schedule.js";
import { createScheduleEditor } from "./schedule_editor.js";
import { isShareLink, readShareLink } from "./sharing.js";
import {
  addUserDocument, createMemoryStorage, createPlan, damagedKey, DEFAULT_SETTINGS, openUsers, planKey, readDocument, readSettings, recoverDocument,
  removeUserData, saveDocument, saveSetting, ScheduleConflictError, settingsKey, syncKey, USERS_KEY, writeUsers,
} from "./storage.js";
import {
  byId, closeDialogs, describeDays, element, fillSelect, hideToast, makeButton, makeSwatch, notify, openDialog, setText, showError,
} from "./ui.js";
import { createUserPanel } from "./users.js";
import { APP_VERSION } from "./version.js";

const HIDDEN_CHECK_MS = 5000;
const IDLE_MS = 4000;
// A still picture can burn into a screen that stays on, so the clock moves a little every minute.
const PIXEL_SHIFTS = [[0, 0], [4, 2], [7, -3], [3, -6], [-3, -5], [-7, -1], [-5, 4], [-1, 6]];

const root = document.documentElement;
const clockView = byId("clock-view");
const dashboard = clockView.querySelector(".dashboard");
const editorView = byId("editor-view");
const editorButton = byId("editor-button");
const backToClock = byId("back-to-clock");
const todayButton = byId("today-button");
const agendaDialog = byId("agenda-dialog");
const segmentDialog = byId("segment-dialog");
const shareDialog = byId("share-dialog");
const clockOnlyButton = byId("clock-only-button");
const exitClockOnly = byId("exit-clock-only");
const appNotice = byId("app-notice");
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const settingsDialog = byId("settings-dialog");
const settingsControls = settingsDialog.querySelectorAll("[data-setting]");
const settingsError = byId("settings-error");
const testStatus = byId("notification-test-status");
const requestPermissionButton = byId("request-permission");
const planSelects = [byId("plan-select"), byId("editor-plan-select")];
const dateFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long" });
const syncTimeFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const clockButtons = new Map();

let storage = createMemoryStorage();
let temporary = true;
let users = [];
let user = { id: "", name: "" };
let saved = null;
let plan = createPlan("");
let settings = { ...DEFAULT_SETTINGS };
let loaded = false;
let readOnly = false;
let saving = false;
let view = "clock";
let viewedDay = null;
let actualDate = "";
let painted = { plan: null, date: "" };
let blank = false;
let displayedSegments = [];
let shownSegment = null;
let sharedPlan = null;
let idleTimeout;
let keepsData = false;

const store = {
  get storage() { return storage; },
  get users() { return users; },
  get user() { return user; },
  get document() { return saved; },
  get plan() { return plan; },
  get revision() { return saved.revision; },
  get settings() { return settings; },
  save, change, switchUser, addUser, renameUser, deleteUser, importUsers,
};

function notice(message) {
  appNotice.textContent = message;
  appNotice.hidden = !message;
}

const dial = createDial(entry => showSegment(entry));
const notifier = createNotifier({ getStorage: () => storage, getSettings: () => settings, showInApp: notify });
const wakeLock = createWakeLock(message => setText(byId("wake-status"), message));
const activityDialog = createActivityDialog(store);
const dayChange = createDayChange(store);
const userPanel = createUserPanel(store);
const googleLogin = createGoogleLogin(GOOGLE_CLIENT_ID);
const driveSync = createDriveSync(store, { login: googleLogin, onChange: renderSync });
const scheduleEditor = createScheduleEditor(store, { activityDialog, openExamples });

// Saving. Every change goes through save(), which keeps the previous state for undo.

function adopt(document) {
  saved = document;
  plan = saved.plans.find(item => item.id === saved.activePlanId);
  notifier.reset();
  // These show activities of the previous schedule.
  for (const dialog of [segmentDialog, agendaDialog]) {
    if (!dialog.open) continue;
    dialog.close();
    notify("다른 창에서 시간표가 바뀌었습니다. 활동을 다시 눌러 주세요.");
  }
  renderPlans();
  scheduleEditor.render();
  renderSync();
  tick();
}

async function save(next, label, message, revision = saved.revision, undoable = true) {
  if (readOnly) throw new Error("새로고침해서 새 버전으로 바꾼 뒤 다시 시도하세요.");
  if (saving) throw new Error("시간표를 저장하는 중입니다. 잠시 후 다시 시도하세요.");
  saving = true;
  const owner = user.id;
  try {
    const before = saved.revision;
    const result = await saveDocument(storage, owner, next, revision, label);
    if (user.id !== owner) return result;
    if (result.revision === before) {
      if (message) notify("바뀐 내용이 없습니다.");
      return result;
    }
    adopt(result);
    if (message) notify(message, undoable ? { label: "실행 취소", run: () => undo(result.revision) } : null);
    if (before && message) driveSync.schedule();
    if (!temporary && !keepsData) {
      keepsData = true;
      void navigator.storage?.persist?.().catch(() => {});
    }
    return result;
  } catch (error) {
    if (error instanceof ScheduleConflictError && user.id === owner) {
      const latest = readDocument(storage, user.id);
      if (latest.status === "ok") adopt(latest.document);
      throw error;
    }
    if (error.name === "QuotaExceededError") throw new Error("브라우저 저장 공간이 부족해 저장하지 못했습니다.");
    throw error;
  } finally {
    saving = false;
  }
}

function change(changes, label, message, revision) {
  const plans = saved.plans.map(item => item.id === plan.id ? { ...item, ...changes } : item);
  return save({ plans, activePlanId: plan.id }, label, message, revision);
}

async function undo(revision) {
  const [last] = saved.history;
  try {
    if (saved.revision !== revision || !last) throw new Error("그 사이 시간표가 또 바뀌었습니다. 편집 화면의 이전 기록에서 되돌리세요.");
    await save({ plans: last.plans, activePlanId: last.activePlanId }, "실행 취소", "되돌렸습니다.", revision, false);
  } catch (error) {
    notify(error.message);
  }
}

// A new person starts with one blank schedule. Fill it before adding more.
async function addPlans(plans, label, message) {
  const unused = countActivities(plan.schedule) === 0 && !Object.keys(plan.overrides).length;
  const created = plans.map(({ name, schedule }) => createPlan(name, schedule));
  if (unused) created[0] = { ...created[0], id: plan.id, name: plans.length === 1 && saved.plans.length === 1 ? plan.name : created[0].name };
  const kept = unused ? saved.plans.filter(item => item.id !== plan.id) : saved.plans;
  await save({ plans: [...kept, ...created], activePlanId: created[0].id }, label, message);
}

// People who share this browser

async function loadUser(id) {
  user = users.find(item => item.id === id);
  settings = readSettings(storage, user.id);
  readOnly = false;
  hideToast();
  let result = readDocument(storage, user.id);
  if (result.status === "newer") {
    readOnly = true;
    notice("더 새로운 버전에서 저장한 시간표입니다. 새로고침하면 열 수 있습니다.");
    result = { document: { revision: "", activePlanId: "", plans: [], history: [] } };
    const blank = createPlan("");
    result.document.plans = [blank];
    result.document.activePlanId = blank.id;
  } else if (result.status !== "ok") {
    const damaged = result.status === "damaged";
    result = { document: await recoverDocument(storage, user.id, user.name) };
    notice(damaged ? "저장된 시간표 일부가 손상되어 읽을 수 있는 부분만 되살렸습니다. 손상된 원본은 사용자 메뉴에서 받을 수 있습니다." : "");
  } else {
    notice("");
  }
  const [initial] = Array.from(user.name);
  byId("user-initial").textContent = initial;
  byId("user-button").setAttribute("aria-label", `사용자: ${user.name}`);
  viewedDay = null;
  adopt(result.document);
  syncSettings();
}

async function switchUser(id) {
  if (id === user.id) return;
  if (!users.some(item => item.id === id)) throw new Error("다른 창에서 지운 사용자입니다.");
  writeUsers(storage, { activeId: id, users });
  await loadUser(id);
}

async function addUser(name) {
  const added = addUserDocument(storage, name);
  ({ users } = writeUsers(storage, { activeId: added.id, users: [...users, added] }));
  await loadUser(added.id);
}

function renameUser(id, name) {
  ({ users } = writeUsers(storage, { activeId: user.id, users: users.map(item => item.id === id ? { ...item, name } : item) }));
  if (id !== user.id) return;
  user = users.find(item => item.id === id);
  setText(byId("user-initial"), Array.from(name)[0]);
  byId("user-button").setAttribute("aria-label", `사용자: ${name}`);
}

async function deleteUser(id) {
  const remaining = users.filter(item => item.id !== id);
  if (!remaining.length) return;
  const nextId = id === user.id ? remaining[0].id : user.id;
  ({ users } = writeUsers(storage, { activeId: nextId, users: remaining }));
  removeUserData(storage, id);
  if (nextId !== user.id) await loadUser(nextId);
}

async function importUsers(imported) {
  const added = imported.map(item => {
    const created = addUserDocument(storage, item.name, item.plans, item.activePlanId);
    storage.setItem(settingsKey(created.id), JSON.stringify(item.settings));
    return created;
  });
  // A first visit has only a blank person, which the backup replaces. Unreadable data is never blank.
  const unused = !readOnly && storage.getItem(damagedKey(user.id)) === null && users.length === 1 && saved.history.length === 0 && saved.plans.every(item => countActivities(item.schedule) === 0);
  const kept = unused ? [] : users;
  const previous = user.id;
  ({ users } = writeUsers(storage, { activeId: added[0].id, users: [...kept, ...added] }));
  if (unused) removeUserData(storage, previous);
  await loadUser(added[0].id);
}

// Google Drive

function renderSync() {
  const section = byId("sync-section");
  section.hidden = !GOOGLE_CLIENT_ID;
  if (section.hidden || !saved) return;
  const status = driveSync.status();
  byId("sync-connect").hidden = status.connected;
  byId("sync-now").hidden = !status.connected;
  byId("sync-disconnect").hidden = !status.connected;
  for (const id of ["sync-connect", "sync-now", "sync-disconnect"]) byId(id).disabled = status.running;
  byId("user-button").toggleAttribute("data-attention", status.connected && status.needsLogin && status.changed);
  let text = "구글 계정을 연결하면 내 드라이브에 시간표를 저장하고 다른 기기에서 이어 쓸 수 있습니다.";
  if (status.running) text = "동기화하는 중입니다.";
  else if (status.connected) {
    text = `${status.email} · 마지막 동기화 ${syncTimeFormatter.format(status.syncedAt)}`;
    if (status.changed) text += " · 아직 올리지 않은 변경이 있습니다.";
  }
  setText(byId("sync-status"), text);
  showError(byId("sync-error"), status.running ? "" : status.error);
}

async function runSync() {
  try {
    const message = await driveSync.sync(true);
    notify(message || "구글 드라이브와 동기화했습니다.");
  } catch (error) {
    showError(byId("sync-error"), error.message);
  }
}
byId("sync-connect").addEventListener("click", runSync);
byId("sync-now").addEventListener("click", runSync);
byId("sync-disconnect").addEventListener("click", () => {
  driveSync.disconnect();
  notify("연결을 해제했습니다. 이 기기와 드라이브의 시간표는 그대로 남습니다.");
});

// Clock

function formatRemaining(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}시간 ${String(minutes).padStart(2, "0")}분 ${rest}초` : `${minutes}분 ${rest}초`;
}

function displayedDate(now = new Date()) {
  return viewedDay ? dateOfDay(viewedDay, now) : now;
}

function describeAlert(entry) {
  if (!entry.notification) return "이 활동은 알림을 끔";
  if (!settings.notificationsEnabled) return "전체 알림이 꺼져 있어 울리지 않습니다. 설정에서 켤 수 있습니다.";
  const parts = [];
  if (settings.startAlert) parts.push(`시작 알림: ${startLeadLabel(entry.startLead ?? settings.startLeadMinutes)}`);
  parts.push(`종료 알림: ${endLeadLabel(entry.endLead ?? settings.leadMinutes)}`);
  return parts.join(" · ");
}

function showSegment(entry) {
  if (!entry) return;
  const date = shiftedDate(displayedDate(), 0);
  shownSegment = { entry, date };
  byId("segment-day").textContent = dateFormatter.format(date);
  byId("segment-name").textContent = entry.activity;
  byId("segment-range").textContent = formatRange(entry);
  byId("segment-notification").textContent = entry.free ? "" : describeAlert(entry);
  byId("segment-swatch").style.setProperty("--activity-color", entry.color);
  byId("segment-edit").textContent = entry.free ? "이 시간에 활동 추가" : "수정·삭제";
  openDialog(segmentDialog);
}

byId("segment-edit").addEventListener("click", () => {
  const { entry, date } = shownSegment;
  segmentDialog.close();
  const day = dayCode(date);
  if (entry.free) activityDialog.open({ day, date, start: entry.start, end: Math.min(entry.start + 60, entry.end) });
  else activityDialog.open({ day, date, entry });
});

function showAgenda() {
  byId("agenda-title").textContent = byId("clock-day-title").textContent;
  byId("agenda-list").replaceChildren(...displayedSegments.map(entry => {
    const item = document.createElement("li");
    const button = makeButton("", "agenda-entry", () => {
      agendaDialog.close();
      showSegment(entry);
    });
    button.append(makeSwatch(entry.color), element("span", "entry-time", formatRange(entry)), element("span", "entry-name", entry.activity));
    item.append(button);
    return item;
  }));
  openDialog(agendaDialog);
}

function updateWeekButtons(now) {
  const day = dayCode(now);
  for (const [buttonDay, button] of clockButtons) {
    const isToday = buttonDay === day;
    const changed = plan.overrides[dateKey(dateOfDay(buttonDay, now))] !== undefined;
    button.setAttribute("aria-pressed", String(buttonDay === (viewedDay ?? day)));
    button.toggleAttribute("data-today", isToday);
    button.toggleAttribute("data-changed", changed);
    button.setAttribute("aria-label", `${DAY_NAMES[buttonDay]}${isToday ? " (오늘)" : ""}${changed ? " (이 날만 변경됨)" : ""}`);
  }
  todayButton.hidden = viewedDay === null;
  const date = displayedDate(now);
  setText(byId("clock-day-title"), viewedDay ? `${formatDate(date)} 시간표` : "오늘의 시간표");
  byId("changed-badge").hidden = plan.overrides[dateKey(date)] === undefined;
}

function showDay(day) {
  viewedDay = day === dayCode(new Date()) ? null : day;
  painted.plan = null;
  tick();
}

let cachedNext = { plan: null, date: "", key: "", at: 0, value: null };
let lastNextRenderKey = "";
function resolveNextActivity(now) {
  const date = dateKey(now);
  if (cachedNext.plan === plan && cachedNext.date === date && now.getTime() < cachedNext.at) {
    return cachedNext.value;
  }
  const next = nextActivity(plan, now);
  let at = Infinity;
  if (next) {
    const startDate = new Date(next.date.getFullYear(), next.date.getMonth(), next.date.getDate(), 0, next.activity.start, 0, 0);
    at = startDate.getTime();
  }
  cachedNext = { plan, date, at, value: next };
  return next;
}

function renderNext(next) {
  const renderKey = next ? `${dateKey(next.date)}:${next.offset}:${next.day}:${next.activity.start}:${next.activity.activity}:${next.activity.color}` : "";
  if (renderKey === lastNextRenderKey) return;
  lastNextRenderKey = renderKey;
  const swatch = byId("next-swatch");
  const time = byId("next-time");
  setText(byId("next-activity"), next?.activity.activity ?? "예정된 일정 없음");
  swatch.hidden = !next;
  time.hidden = !next;
  if (!next) {
    setText(byId("clock-only-next"), "");
    return;
  }
  const start = formatTime(next.activity.start);
  const day = next.offset === 1 ? "내일 " : next.offset ? `${DAY_NAMES[next.day]} ` : "";
  swatch.style.setProperty("--activity-color", next.activity.color);
  time.dateTime = `${dateKey(next.date)}T${start}`;
  setText(time, `${day}${start}`);
  setText(byId("clock-only-next"), `다음 ${day}${start} ${next.activity.activity}`);
}

function isNight(minute) {
  const start = parseTime(settings.nightStart);
  const end = parseTime(settings.nightEnd);
  return start <= end ? start <= minute && minute < end : minute >= start || minute < end;
}

function tick(now = new Date()) {
  if (document.hidden) {
    if (loaded) void notifier.check(now, plan).catch(() => {});
    return;
  }
  const date = dateKey(now);
  const minute = clockMinute(now);
  const hours = formatTime(Math.floor(minute));
  const seconds = String(now.getSeconds()).padStart(2, "0");
  setText(byId("clock-hours"), hours);
  setText(byId("clock-seconds"), `:${seconds}`);
  const digital = byId("digital-clock");
  digital.dateTime = `${date}T${hours}:${seconds}`;
  digital.setAttribute("aria-label", `현재 시각 ${hours}:${seconds}`);
  if (date !== actualDate) {
    actualDate = date;
    byId("clock-date").dateTime = date;
    setText(byId("clock-date"), dateFormatter.format(now));
    if (viewedDay === dayCode(now)) viewedDay = null;
    painted.plan = null;
  }
  if (!loaded) return;

  const shown = displayedDate(now);
  const shownKey = dateKey(shown);
  if (painted.plan !== plan || painted.date !== shownKey) {
    painted = { plan, date: shownKey };
    displayedSegments = daySegments(entriesOn(plan, shown));
    dial.paint(displayedSegments);
    updateWeekButtons(now);
    blank = countActivities(plan.schedule) === 0 && !Object.keys(plan.overrides).length;
    byId("welcome").hidden = readOnly || !blank;
  }

  const { activity, segment, startOffset, endOffset, progress, remainingSeconds } = currentActivity(plan, now);
  const remaining = formatRemaining(remainingSeconds);
  dial.update(minute, viewedDay === null ? segment.start : null);
  setText(byId("current-activity"), activity.activity);
  setText(byId("current-range"), blank ? "아직 등록한 일정이 없습니다." : `${startOffset ? "전날 " : ""}${formatTime(activity.start)}–${endOffset ? "다음 날 " : ""}${formatTime(activity.end)}`);
  byId("countdown").hidden = blank;
  setText(byId("remaining-time"), remaining);
  byId("activity-progress").value = progress;
  setText(byId("progress-value"), `${Math.floor(progress * 100)}% 진행`);
  setText(byId("clock-only-activity"), activity.activity);
  setText(byId("clock-only-remaining"), blank ? "" : `남은 시간 ${remaining}`);
  renderNext(resolveNextActivity(now));

  if (view === "clock-only") {
    document.body.classList.toggle("night", settings.nightDim && isNight(minute));
    const [x, y] = PIXEL_SHIFTS[Math.floor(minute) % PIXEL_SHIFTS.length];
    dashboard.style.translate = `${x}px ${y}px`;
  }
  void notifier.check(now, plan).catch(() => {});
}

function renderPlans() {
  const options = saved.plans.map(item => ({ value: item.id, label: item.name || "시간표" }));
  for (const select of planSelects) fillSelect(select, options, saved.activePlanId);
  planSelects[0].hidden = options.length < 2;
}
for (const select of planSelects) {
  select.addEventListener("change", async () => {
    const chosen = saved.plans.find(item => item.id === select.value);
    try {
      await save({ plans: saved.plans, activePlanId: chosen.id }, "시간표 바꾸기", `${chosen.name} 시간표로 바꿨습니다.`);
    } catch (error) {
      renderPlans();
      notify(error.message);
    }
  });
}

// Views. The browser's back button returns to the clock instead of closing the app.

function showIdle() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimeout);
  if (view === "clock-only") idleTimeout = setTimeout(() => document.body.classList.add("idle"), IDLE_MS);
}

function showView(next) {
  const previous = view;
  view = next;
  const clockOnly = view === "clock-only";
  const editing = view === "editor";
  closeDialogs();
  document.body.classList.toggle("clock-only", clockOnly);
  document.body.classList.remove("night");
  document.querySelector(".clock-only-live").setAttribute("aria-hidden", String(!clockOnly));
  byId("clock-only-controls").hidden = !clockOnly;
  dashboard.style.translate = "";
  hideToast();
  clockView.hidden = editing;
  editorView.hidden = !editing;
  editorButton.hidden = editing;
  backToClock.hidden = !editing;
  if (clockOnly) viewedDay = null;
  if (editing) scheduleEditor.selectDay(viewedDay ?? dayCode(new Date()));
  painted.plan = null;
  window.scrollTo(0, 0);
  showIdle();
  tick();
  refreshWakeLock();
  if (previous === view) return;
  if (editing) byId("editor-heading").focus();
  else if (clockOnly) exitClockOnly.focus({ focusVisible: false });
  else (previous === "editor" ? editorButton : clockOnlyButton).focus();
}

function openView(next) {
  if (view === next) return;
  if (next === "clock-only") void changeSetting("clockOnly", true);
  if (view === "clock") window.history.pushState({ view: next }, "");
  else window.history.replaceState({ view: next }, "");
  showView(next);
}

function closeView() {
  if (view === "clock-only") void changeSetting("clockOnly", false);
  if (window.history.state?.view) window.history.back();
  else showView("clock");
}

window.addEventListener("popstate", event => {
  const next = event.state?.view ?? "clock";
  if (view === "clock-only" && next !== view) void changeSetting("clockOnly", false);
  if (next !== view) showView(next);
});
for (const event of ["pointermove", "pointerdown", "keydown"]) document.addEventListener(event, showIdle);

// Settings

function refreshTheme() {
  root.dataset.theme = settings.theme === "system" ? (systemTheme.matches ? "dark" : "light") : settings.theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--background").trim();
}

function refreshWakeLock() {
  void wakeLock.refresh(settings.keepAwake || view === "clock-only");
}

function refreshPermission() {
  const permission = notificationPermission();
  const labels = {
    granted: "알림 권한 허용됨", denied: "알림이 차단되어 있습니다. 브라우저의 사이트 설정에서 바꿀 수 있습니다.",
    default: "권한을 허용하면 다른 창을 볼 때도 알림이 보입니다.", unavailable: "이 브라우저에서는 시스템 알림을 쓸 수 없습니다.",
  };
  setText(byId("permission-status"), labels[permission]);
  requestPermissionButton.hidden = permission !== "default";
}

function countAlerts() {
  const start = new Date();
  start.setHours(0, 0, 0, -1);
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  return alertsBetween(plan, start, end, settings).length;
}

function syncSettings() {
  fillSelect(byId("start-lead"), leadOptions("start", settings.startLeadMinutes), String(settings.startLeadMinutes));
  fillSelect(byId("end-lead"), leadOptions("end", settings.leadMinutes), String(settings.leadMinutes));
  for (const control of settingsControls) {
    const value = settings[control.dataset.setting];
    if (control.type === "checkbox") control.checked = value;
    else control.value = String(value);
  }
  byId("volume-value").value = String(settings.volume);
  byId("notification-options").hidden = !settings.notificationsEnabled;
  byId("start-lead-row").hidden = !settings.startAlert;
  byId("night-times").hidden = !settings.nightDim;
  setText(byId("alert-count"), `지금 설정이면 오늘 알림이 ${countAlerts()}번 울립니다.`);
  const voiceStatus = byId("voice-status");
  voiceStatus.hidden = !!globalThis.speechSynthesis && !!globalThis.SpeechSynthesisUtterance;
  settingsDialog.querySelector('[data-setting="voice"]').disabled = !voiceStatus.hidden;
  settingsDialog.querySelector('[data-setting="keepAwake"]').disabled = !navigator.wakeLock;
  refreshTheme();
  refreshPermission();
  refreshWakeLock();
}

async function changeSetting(key, value) {
  const changed = { ...settings, [key]: value };
  settings = changed;
  try {
    settings = await saveSetting(storage, user.id, key, value);
  } catch {
    showError(settingsError, "이 브라우저에 설정을 저장할 수 없습니다. 이번 실행에만 적용합니다.");
  }
  syncSettings();
}

async function requestPermission() {
  try {
    await Notification.requestPermission();
  } catch {
    showError(settingsError, "이 창에서 알림 권한을 요청할 수 없습니다.");
  }
  refreshPermission();
}

for (const day of DAYS) {
  const button = makeButton(DAY_NAMES[day][0], "", () => showDay(day));
  clockButtons.set(day, button);
  byId("clock-week").append(button);
}

todayButton.addEventListener("click", () => {
  const day = dayCode(new Date());
  showDay(day);
  clockButtons.get(day).focus();
});
byId("agenda-button").addEventListener("click", showAgenda);
byId("day-change-button").addEventListener("click", () => dayChange.open(viewedDay ?? dayCode(new Date())));
byId("user-button").addEventListener("click", () => {
  if (GOOGLE_CLIENT_ID) void driveSync.prepare();
  renderSync();
  userPanel.open();
});
editorButton.addEventListener("click", () => openView("editor"));
backToClock.addEventListener("click", closeView);
clockOnlyButton.addEventListener("click", () => openView("clock-only"));
exitClockOnly.addEventListener("click", closeView);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && view === "clock-only" && !document.fullscreenElement && !document.querySelector("dialog[open]")) closeView();
});

byId("settings-button").addEventListener("click", () => {
  syncSettings();
  showError(settingsError, "");
  testStatus.hidden = true;
  openDialog(settingsDialog);
});
byId("help-button").addEventListener("click", () => openDialog(byId("help-dialog")));
byId("app-version").textContent = `버전 ${APP_VERSION}`;
byId("support-link").href = SUPPORT_URL;
systemTheme.addEventListener("change", refreshTheme);
settingsDialog.addEventListener("input", event => {
  if (event.target.dataset.setting === "volume") byId("volume-value").value = event.target.value;
});
settingsDialog.addEventListener("change", async event => {
  const input = event.target;
  const key = input.dataset.setting;
  if (!key) return;
  showError(settingsError, "");
  if (!input.value && input.type === "time") {
    syncSettings();
    return;
  }
  const numeric = typeof DEFAULT_SETTINGS[key] === "number";
  const value = input.type === "checkbox" ? input.checked : numeric ? Number(input.value) : input.value;
  if (key === "notificationsEnabled" && value) {
    void notifier.unlockSound({ ...settings, notificationsEnabled: true });
    if (notificationPermission() === "default") void requestPermission();
  }
  await changeSetting(key, value);
  if (["leadMinutes", "startLeadMinutes", "startAlert", "notificationsEnabled"].includes(key)) notifier.reset();
});
requestPermissionButton.addEventListener("click", requestPermission);

byId("test-notification").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { system, voice, sound } = await notifier.test();
    const results = [system ? "시스템 알림을 보냈습니다." : "시스템 알림은 쓸 수 없어 앱 화면에 표시합니다."];
    if (settings.sound !== "silent" && settings.volume > 0) results.push(sound ? "알림음을 재생했습니다." : "알림음을 재생할 수 없습니다.");
    if (settings.voice) results.push(voice ? "한국어 음성 재생을 요청했습니다." : "음성 안내를 사용할 수 없습니다.");
    testStatus.textContent = results.join(" ");
  } catch {
    testStatus.textContent = "이 창에서 알림 테스트를 실행할 수 없습니다.";
  } finally {
    testStatus.hidden = false;
    button.disabled = false;
  }
});

for (const event of ["click", "keydown"]) {
  document.addEventListener(event, () => {
    if (settings.notificationsEnabled) void notifier.unlockSound(settings);
  });
}

// Starting points: examples, a shared link, a backup

function openExamples() {
  openDialog(byId("examples-dialog"));
}
byId("examples-list").append(...examples.map(({ title, description, plans }) => {
  const item = document.createElement("li");
  const button = makeButton("", "example-choice", async () => {
    try {
      await addPlans(plans, `${title} 예시 추가`, `${title} 예시를 넣었습니다. 원에서 활동을 눌러 내 생활에 맞게 고치세요.`);
      closeDialogs();
    } catch (error) {
      notify(error.message);
    }
  });
  button.append(element("strong", "", title), element("span", "muted", description));
  item.append(button);
  return item;
}));
byId("welcome-examples").addEventListener("click", openExamples);
byId("welcome-add").addEventListener("click", () => {
  const now = new Date();
  const minute = Math.floor(clockMinute(now) / 30) * 30;
  activityDialog.open({ day: viewedDay ?? dayCode(now), start: minute, end: Math.min(minute + 60, 1440) });
});
byId("welcome-ai").addEventListener("click", () => {
  openView("editor");
  scheduleEditor.selectTab("csv");
});
byId("welcome-backup").addEventListener("click", () => {
  userPanel.open();
  byId("backup-file").click();
});

async function openSharedPlan() {
  const { hash, pathname, search } = window.location;
  if (!isShareLink(hash)) return;
  window.history.replaceState(window.history.state, "", pathname + search);
  try {
    sharedPlan = await readShareLink(hash);
  } catch (error) {
    notify(error.message);
    return;
  }
  const names = new Map();
  for (const day of DAYS) {
    for (const entry of sharedPlan.schedule[day]) {
      const name = entry.activity.trim();
      if (!names.has(name)) names.set(name, { color: entry.color, days: new Set() });
      names.get(name).days.add(day);
    }
  }
  byId("shared-name").textContent = sharedPlan.name;
  byId("shared-list").replaceChildren(...[...names].map(([name, { color, days }]) => {
    const item = document.createElement("li");
    item.append(makeSwatch(color), element("span", "entry-name", name), element("span", "muted", describeDays([...days])));
    return item;
  }));
  openDialog(shareDialog);
}
byId("add-shared").addEventListener("click", async () => {
  try {
    await addPlans([sharedPlan], "공유받은 시간표 추가", `${sharedPlan.name} 시간표를 추가했습니다.`);
    shareDialog.close();
  } catch (error) {
    notify(error.message);
  }
});
window.addEventListener("hashchange", openSharedPlan);

// Keep alerts on time while another tab or window covers the app.

let hiddenTimer = null;
try {
  hiddenTimer = new Worker(new URL("./timer_worker.js", import.meta.url));
  hiddenTimer.addEventListener("message", () => tick());
} catch {
  // Without a worker the page timer still checks about once a minute.
}

let tickTimer = 0;
function scheduleNextTick() {
  window.clearTimeout(tickTimer);
  tickTimer = 0;
  if (document.hidden && hiddenTimer) return;
  tickTimer = window.setTimeout(tickAtNextSecond, 1000 - new Date().getMilliseconds());
}

function resume() {
  hiddenTimer?.postMessage(document.hidden ? HIDDEN_CHECK_MS : 0);
  if (document.hidden && hiddenTimer) {
    window.clearTimeout(tickTimer);
    tickTimer = 0;
    return;
  }
  tick();
  scheduleNextTick();
  refreshWakeLock();
  refreshPermission();
}
document.addEventListener("visibilitychange", resume);
window.addEventListener("pageshow", resume);
window.addEventListener("focus", resume);
window.addEventListener("storage", event => {
  if (event.storageArea !== storage || !loaded) return;
  void readOtherTab(event.key);
});

async function readOtherTab(key) {
  if (key === USERS_KEY || key === null) {
    const latest = await openUsers(storage);
    ({ users } = latest);
    if (!users.some(item => item.id === user.id)) {
      await loadUser(latest.activeId);
      userPanel.render();
      return;
    }
    user = users.find(item => item.id === user.id);
    userPanel.render();
  }
  if (key === planKey(user.id) || key === null) {
    const latest = readDocument(storage, user.id);
    if (latest.status === "ok" && latest.document.revision !== saved.revision) adopt(latest.document);
  }
  if (key === settingsKey(user.id) || key === null) {
    settings = readSettings(storage, user.id);
    syncSettings();
  }
  if (key === syncKey(user.id)) renderSync();
}

for (const button of document.querySelectorAll("[data-fullscreen]")) bindFullscreen(button, notify);
setupInstallation(byId("install-button"), byId("install-status"), byId("install-section"));
registerServiceWorker(byId("offline-status"), applyUpdate => {
  byId("update-banner").hidden = false;
  byId("apply-update").addEventListener("click", applyUpdate, { once: true });
});

async function openStorage() {
  try {
    const opened = await openUsers(window.localStorage);
    storage = window.localStorage;
    temporary = false;
    return opened;
  } catch {
    return openUsers(storage);
  }
}

async function initialize() {
  const opened = await openStorage();
  ({ users } = opened);
  loaded = true;
  await loadUser(opened.activeId);
  if (temporary) notice("이 브라우저에 저장할 수 없습니다. 창을 닫으면 시간표가 사라지니 사이트 데이터 저장을 허용하세요.");
  if (opened.origin === "damaged") notice("저장된 시간표 일부가 손상되어 읽을 수 있는 부분만 되살렸습니다. 손상된 원본은 사용자 메뉴에서 받을 수 있습니다.");
  for (const id of ["editor-button", "agenda-button", "day-change-button", "user-button"]) byId(id).disabled = false;
  root.dataset.ready = "";
  const wanted = new URL(window.location.href).searchParams.get("mode") === "clock" ? "clock-only" : window.history.state?.view;
  if (wanted) showView(wanted);
  else if (settings.clockOnly) showView("clock-only");
  await openSharedPlan();
}

function tickAtNextSecond() {
  tick();
  scheduleNextTick();
}

void initialize();
tickAtNextSecond();
