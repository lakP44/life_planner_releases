import { dateOfDay, formatDate } from "./activity_dialog.js";
import {
  clockMinute, continuesOvernight, currentActivity, dateFromKey, dateKey, dayCode, DAYS, DAY_NAMES, delayActivities, entriesOn, replaceDate,
  resetDate, shiftedDate,
} from "./schedule.js";
import { byId, element, fillSelect, makeButton, openDialog, showError } from "./ui.js";

const KEPT_DAYS_AHEAD = 365;

// Changes for one date. The weekly schedule stays as it is.
export function createDayChange(store) {
  const dialog = byId("day-dialog");
  const dateInput = byId("day-date");
  const error = byId("day-error");

  // Empty while someone is still typing the year.
  function selectedDate() {
    return dateInput.validity.valid ? dateFromKey(dateInput.value) : null;
  }

  function requireDate() {
    const date = selectedDate();
    if (!date) throw new Error("오늘부터 1년 안의 날짜를 고르세요.");
    return date;
  }

  function replace(date, day, label, message) {
    const { overrides, adjusted } = replaceDate(store.plan, date, day);
    const note = adjusted.length ? ` 옆 날 일정과 겹쳐 줄이거나 뺀 활동: ${adjusted.join(", ")}.` : "";
    return store.change({ overrides }, label, `${message}${note}`);
  }

  function reset(date) {
    return store.change({ overrides: resetDate(store.plan, date) }, `${formatDate(date)} 원래대로`, `${formatDate(date)}을 원래 시간표로 돌렸습니다.`);
  }

  async function run(work) {
    showError(error, "");
    try {
      await work();
      dialog.close();
    } catch (failure) {
      showError(error, failure.message);
    }
  }

  function delay(minutes) {
    const now = new Date();
    const { plan } = store;
    const { endOffset, segment } = currentActivity(plan, now);
    // An activity that runs past midnight ends tomorrow, so tomorrow is the day that moves.
    const overnight = endOffset > 0;
    const date = shiftedDate(now, overnight ? 1 : 0);
    const result = delayActivities(entriesOn(plan, date), overnight ? 0 : clockMinute(now), minutes);
    if (!segment.free && !result.extended) throw new Error("자정까지만 미룰 수 있습니다. 더 늘리려면 시계에서 활동을 눌러 종료 시간을 고치세요.");
    if (segment.free && !result.moved && !result.removed.length) throw new Error("오늘은 미룰 일정이 남아 있지 않습니다.");
    const parts = [segment.free ? `다음 일정을 ${minutes}분 미뤘습니다.` : `${segment.activity.trim()} 활동을 ${result.extended}분 늘렸습니다.`];
    if (!segment.free && result.moved) parts.push(`뒤 일정 ${result.moved}개를 옮겼습니다.`);
    if (result.shortened.length) parts.push(`짧아진 일정: ${result.shortened.join(", ")}.`);
    // A night whose evening part is gone still begins at midnight.
    const [tomorrow] = entriesOn(plan, shiftedDate(date, 1));
    const removed = result.removed.filter(entry => !continuesOvernight(entry, tomorrow));
    if (removed.length) parts.push(`빠진 일정: ${removed.map(entry => entry.activity.trim()).join(", ")}.`);
    return store.change({ overrides: { ...plan.overrides, [dateKey(date)]: result.entries } }, `${minutes}분 미루기`, parts.join(" "));
  }

  function render() {
    const { plan } = store;
    const date = selectedDate();
    byId("delay-section").hidden = !date || dateKey(date) !== dateKey(new Date());
    byId("day-reset").hidden = !date || !plan.overrides[dateKey(date)];
    const upcoming = Object.keys(plan.overrides).filter(key => key >= dateKey(new Date())).sort();
    byId("changed-days").hidden = !upcoming.length;
    byId("changed-days-list").replaceChildren(...upcoming.map(key => {
      const item = document.createElement("li");
      const changed = dateFromKey(key);
      const button = makeButton("원래대로", "control quiet", () => run(() => reset(changed)));
      button.setAttribute("aria-label", `${formatDate(changed)} 원래대로`);
      item.append(element("span", "", formatDate(changed)), button);
      return item;
    }));
  }

  dateInput.addEventListener("change", render);
  byId("delay-buttons").addEventListener("click", event => {
    const minutes = Number(event.target.dataset.minutes);
    if (minutes) void run(() => delay(minutes));
  });
  byId("day-copy").addEventListener("click", () => run(() => {
    const date = requireDate();
    const from = byId("day-source").value;
    return replace(date, from, `${formatDate(date)} 변경`, `${formatDate(date)}만 ${DAY_NAMES[from]} 시간표로 바꿨습니다.`);
  }));
  byId("day-clear").addEventListener("click", () => run(() => {
    const date = requireDate();
    return replace(date, null, `${formatDate(date)} 비우기`, `${formatDate(date)} 하루를 비웠습니다.`);
  }));
  byId("day-reset").addEventListener("click", () => run(() => reset(requireDate())));

  function open(day) {
    const today = new Date();
    const date = dateOfDay(day, today);
    dateInput.min = dateKey(today);
    dateInput.max = dateKey(shiftedDate(today, KEPT_DAYS_AHEAD));
    dateInput.value = dateKey(date);
    fillSelect(byId("day-source"), DAYS.map(source => ({ value: source, label: DAY_NAMES[source] })), dayCode(date) === "SUN" ? "SAT" : "SUN");
    showError(error, "");
    render();
    openDialog(dialog);
  }

  return { open };
}
