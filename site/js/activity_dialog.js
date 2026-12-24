import {
  crossesMidnight, dateKey, dayCode, DAYS, DAY_NAMES, formatDuration, formatTime, joinedActivity, matchingDays, MINUTES_PER_DAY,
  PALETTE, parseTimeInput, putActivity, removeActivity, shiftedDate, suggestColor, weekAround, withDatedChanges,
} from "./schedule.js";
import { ask, byId, describeDays, element, fillDayChecks, fillSelect, notify, openDialog, selectedDays, showError } from "./ui.js";

const START_LEADS = [0, 5, 10, 15, 30, 60];
const END_LEADS = [0, 3, 5, 10, 15, 30];
const dateFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" });

export function formatDate(date) {
  return dateFormatter.format(date);
}

export function startLeadLabel(minutes) {
  return minutes ? `${formatDuration(minutes)} 전` : "시작할 때";
}

export function endLeadLabel(minutes) {
  return minutes ? `${formatDuration(minutes)} 전` : "안 함";
}

export function leadOptions(kind, current) {
  const [leads, label] = kind === "start" ? [START_LEADS, startLeadLabel] : [END_LEADS, endLeadLabel];
  const values = Number.isInteger(current) && !leads.includes(current) ? [...leads, current].sort((first, second) => first - second) : leads;
  return values.map(minutes => ({ value: String(minutes), label: label(minutes) }));
}

// store: { plan, revision, settings, change(changes, label, message, revision) }
export function createActivityDialog(store) {
  const dialog = byId("activity-dialog");
  const error = byId("activity-error");
  const nameInput = byId("activity-name");
  const startInput = byId("start-time");
  const endInput = byId("end-time");
  const customColor = byId("activity-color");
  const palette = byId("activity-palette");
  const notification = byId("activity-notification");
  const startLead = byId("activity-start-lead");
  const endLead = byId("activity-end-lead");
  const scopes = byId("activity-scopes");
  const dayField = byId("activity-day-field");
  const dayChecks = byId("activity-days");
  const deleteButton = byId("delete-activity");
  // Phones get the system time picker. A keyboard is faster with plain text such as 730.
  const picker = matchMedia("(pointer: coarse)").matches;
  let draft = null;
  let colorChosen = false;

  if (picker) for (const input of [startInput, endInput]) input.type = "time";

  function readStart() {
    return parseTimeInput(startInput.value);
  }

  function readEnd() {
    const end = parseTimeInput(endInput.value, true);
    return end === 0 ? MINUTES_PER_DAY : end;
  }

  function writeTime(input, minutes) {
    input.value = minutes === null ? "" : formatTime(picker ? minutes % MINUTES_PER_DAY : minutes);
  }

  function showDuration() {
    const start = readStart();
    const end = readEnd();
    const hint = byId("time-hint");
    if (start === null || end === null) {
      hint.textContent = picker ? "끝나는 시간이 더 이르면 다음 날까지 이어집니다." : "730, 7:30, 오후 7시처럼 적어도 됩니다. 끝나는 시간이 더 이르면 다음 날까지 이어집니다.";
    } else if (start === end) {
      hint.textContent = "시작과 종료 시간이 같습니다.";
    } else {
      const crosses = end < start;
      hint.textContent = `${formatDuration(end - start + (crosses ? MINUTES_PER_DAY : 0))}${crosses ? ` · 다음 날 ${formatTime(end)}에 끝납니다.` : ""}`;
    }
  }

  function setColor(color) {
    customColor.value = color;
    for (const input of palette.querySelectorAll("input")) input.checked = input.value.toUpperCase() === color.toUpperCase();
  }

  palette.append(...PALETTE.map((color, index) => {
    const label = element("label", "palette-color");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "palette";
    input.value = color;
    input.setAttribute("aria-label", `추천 색 ${index + 1}`);
    label.style.setProperty("--activity-color", color);
    label.append(input);
    return label;
  }));

  function scope() {
    return scopes.querySelector("input:checked").value;
  }

  function applyScope() {
    const choice = scope();
    dayField.hidden = choice === "date";
    fillDayChecks(dayChecks, choice === "all" ? draft.sameDays : [draft.day]);
  }

  function open({ day, date = null, entry = null, start = null, end = null }) {
    const { plan, revision } = store;
    const week = date ? weekAround(plan, date) : plan.schedule;
    const joined = entry ? joinedActivity(week, day, entry) : { day, activity: null };
    const ownerDate = date && joined.day !== day ? shiftedDate(date, -1) : date;
    // A changed date no longer follows the weekly plan, so its activities can be edited only there.
    const dated = date !== null && [date, ownerDate, ...(joined.activity && crossesMidnight(joined.activity) ? [shiftedDate(ownerDate, 1)] : [])]
      .some(near => plan.overrides[dateKey(near)] !== undefined);
    const { activity } = joined;
    const sameDays = activity && !dated ? matchingDays(plan.schedule, activity) : [];
    draft = { plan, revision, date: ownerDate, day: joined.day, activity, sameDays, nameValue: activity?.activity ?? "" };
    colorChosen = !!activity;

    byId("activity-dialog-title").textContent = activity ? "활동 수정" : "활동 추가";
    deleteButton.hidden = !activity;
    nameInput.value = draft.nameValue;
    draft.nameValue = nameInput.value;
    writeTime(startInput, activity?.start ?? start);
    writeTime(endInput, activity?.end ?? end);
    setColor(activity?.color ?? suggestColor(plan.schedule));
    notification.checked = activity?.notification ?? true;
    fillSelect(startLead, [{ value: "", label: `기본값 (${startLeadLabel(store.settings.startLeadMinutes)})` }, ...leadOptions("start", activity?.startLead)], String(activity?.startLead ?? ""));
    fillSelect(endLead, [{ value: "", label: `기본값 (${endLeadLabel(store.settings.leadMinutes)})` }, ...leadOptions("end", activity?.endLead)], String(activity?.endLead ?? ""));
    byId("alert-times").hidden = !notification.checked;
    byId("alerts-off-hint").hidden = store.settings.notificationsEnabled;
    byId("activity-names").replaceChildren(...[...new Set(DAYS.flatMap(item => plan.schedule[item].map(item => item.activity.trim())))].map(name => new Option(name)));

    const choices = [];
    if (!dated) choices.push({ value: "day", label: activity ? `매주 ${DAY_NAMES[joined.day]}` : "매주 반복" });
    if (sameDays.length > 1) choices.push({ value: "all", label: `같은 활동 모두 (${describeDays(sameDays)})` });
    if (ownerDate) choices.push({ value: "date", label: `${formatDate(ownerDate)} 하루만` });
    scopes.replaceChildren(...choices.map((choice, index) => {
      const label = element("label", "scope-choice");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "scope";
      input.value = choice.value;
      input.checked = index === 0;
      label.append(input, choice.label);
      return label;
    }));
    byId("activity-scope-field").hidden = choices.length < 2 && !dated;
    applyScope();
    showDuration();
    showError(error, "");
    openDialog(dialog);
    if (activity || picker) byId("activity-dialog-title").focus();
    else nameInput.focus();
  }

  // Another tab may have saved while the form was open. Continue when the activity is still the same there.
  function refreshDraft() {
    const { plan, revision } = store;
    if (draft.revision === revision) return;
    if (draft.plan.id !== plan.id) throw new Error("다른 창에서 다른 시간표로 바꿨습니다. 이 창을 닫고 다시 여세요.");
    const { date, day, activity } = draft;
    if (activity && !matchingDays(scope() === "date" ? weekAround(plan, date) : plan.schedule, activity).includes(day)) {
      throw new Error("다른 창에서 이 활동을 바꾸거나 지웠습니다. 이 창을 닫고 다시 여세요.");
    }
    draft = { ...draft, plan, revision, sameDays: draft.sameDays.length ? matchingDays(plan.schedule, activity) : [] };
  }

  async function save(next, message, datedLabel, label) {
    const { plan, revision, date } = draft;
    if (scope() === "date") await store.change({ overrides: withDatedChanges(plan, date, next) }, datedLabel, message, revision);
    else await store.change({ schedule: next }, label, message, revision);
  }

  scopes.addEventListener("change", applyScope);
  palette.addEventListener("change", event => {
    colorChosen = true;
    setColor(event.target.value);
  });
  customColor.addEventListener("input", () => {
    colorChosen = true;
    setColor(customColor.value);
  });
  nameInput.addEventListener("input", () => {
    if (!colorChosen) setColor(suggestColor(draft.plan.schedule, nameInput.value));
  });
  notification.addEventListener("change", () => { byId("alert-times").hidden = !notification.checked; });
  for (const input of [startInput, endInput]) {
    input.addEventListener("input", showDuration);
    input.addEventListener("change", () => {
      const minutes = parseTimeInput(input.value, input === endInput);
      if (minutes !== null) writeTime(input, minutes);
      showDuration();
    });
  }
  byId("duration-buttons").addEventListener("click", event => {
    const minutes = Number(event.target.dataset.minutes);
    const start = readStart();
    if (!minutes) return;
    if (start === null) {
      startInput.focus();
      return;
    }
    const end = (start + minutes) % MINUTES_PER_DAY;
    writeTime(endInput, end === 0 ? MINUTES_PER_DAY : end);
    showDuration();
  });
  byId("day-shortcuts").addEventListener("click", event => {
    const range = { weekdays: DAYS.slice(0, 5), weekend: DAYS.slice(5), all: DAYS }[event.target.dataset.days];
    if (range) fillDayChecks(dayChecks, range);
  });

  byId("activity-form").addEventListener("submit", async event => {
    event.preventDefault();
    showError(error, "");
    const choice = scope();
    const { activity: original, nameValue } = draft;
    const activity = {
      start: readStart(), end: readEnd(),
      activity: original && nameInput.value === nameValue ? original.activity : nameInput.value.trim(),
      color: original?.color.toUpperCase() === customColor.value.toUpperCase() ? original.color : customColor.value.toUpperCase(),
      notification: notification.checked,
    };
    if (startLead.value) activity.startLead = Number(startLead.value);
    if (endLead.value) activity.endLead = Number(endLead.value);
    try {
      refreshDraft();
      const { plan, date, day, sameDays } = draft;
      const base = choice === "date" ? weekAround(plan, date) : plan.schedule;
      const days = choice === "date" ? [day] : selectedDays(dayChecks);
      const replaced = original && { days: choice === "all" ? sameDays : [day], activity: original };
      const next = putActivity(base, days, activity, replaced);
      const verb = original ? "수정" : "추가";
      await save(next, `${activity.activity} 활동을 ${original ? "고쳤습니다" : "추가했습니다"}.`, `${date ? formatDate(date) : ""} ${activity.activity} ${verb}`, `${activity.activity} ${verb}`);
      dialog.close();
    } catch (failure) {
      showError(error, failure.message);
      error.scrollIntoView({ block: "nearest" });
    }
  });

  async function removeDraft(days, dated) {
    const { plan, date, day, activity, revision } = draft;
    const name = activity.activity.trim();
    const message = `${name} 활동을 삭제했습니다.`;
    if (dated) {
      const overrides = withDatedChanges(plan, date, removeActivity(weekAround(plan, date), [day], activity));
      await store.change({ overrides }, `${formatDate(date)} ${name} 삭제`, message, revision);
    } else {
      await store.change({ schedule: removeActivity(plan.schedule, days, activity) }, `${name} 삭제`, message, revision);
    }
  }

  deleteButton.addEventListener("click", async () => {
    const choice = scope();
    try {
      refreshDraft();
      await removeDraft(choice === "all" ? draft.sameDays : [draft.day], choice === "date");
      dialog.close();
    } catch (failure) {
      showError(error, failure.message);
    }
  });

  // Delete from a list, without opening the form.
  async function remove({ day, entry }) {
    const { plan, revision } = store;
    const { day: owner, activity } = joinedActivity(plan.schedule, day, entry);
    const sameDays = matchingDays(plan.schedule, activity);
    draft = { plan, revision, date: null, day: owner, activity, sameDays };
    let days = [owner];
    if (sameDays.length > 1) {
      const answer = await ask({
        title: "활동 삭제",
        text: `${activity.activity.trim()} 활동이 ${describeDays(sameDays)}에 똑같이 있습니다.`,
        options: [
          { value: "day", label: `${DAY_NAMES[owner]}만 삭제`, className: "danger" },
          { value: "all", label: `${sameDays.length}일 모두 삭제`, className: "danger" },
        ],
      });
      if (!answer) return;
      if (answer.choice === "all") days = sameDays;
    }
    try {
      await removeDraft(days, false);
    } catch (failure) {
      notify(failure.message);
    }
  }

  return { open, remove };
}

export function dateOfDay(day, now = new Date()) {
  const offset = (DAYS.indexOf(day) - DAYS.indexOf(dayCode(now)) + DAYS.length) % DAYS.length;
  return shiftedDate(now, offset);
}
