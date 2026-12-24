import { aiInstructions, decodeCsvFile, exportScheduleCsv, parseScheduleCsv } from "./csv_handler.js";
import { drawPoster } from "./clock.js";
import {
  copyDay, countActivities, DAYS, DAY_NAMES, daySegments, emptySchedule, formatDuration, formatRange, scheduleChanges, weeklyTotals,
} from "./schedule.js";
import { createShareLink, exportCalendar } from "./sharing.js";
import { createPlan } from "./storage.js";
import {
  ask, byId, copyText, downloadFile, element, fillDayChecks, makeButton, makeSwatch, notify, openDialog, selectedDays, showError,
} from "./ui.js";

const timeFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

function fileName(name, extension) {
  return `life-planner-${name.replace(/[\\/:*?"<>|\s]+/g, "-")}.${extension}`;
}

function appendChangeEntry(item, label, entry) {
  const description = element("div", "csv-change-entry", `${label}  ${formatRange(entry)} · ${entry.activity} `);
  description.append(element("small", "csv-color", `· ${entry.color} · 알림 ${entry.notification ? "켬" : "끔"}`));
  item.append(description);
}

export function createScheduleEditor(store, { activityDialog, openExamples }) {
  const weeklyButtons = new Map();
  const copyDialog = byId("copy-dialog");
  const copyError = byId("copy-error");
  const copyDays = byId("copy-days");
  const csvText = byId("csv-text");
  const csvFile = byId("csv-file");
  const previewPanel = byId("csv-preview");
  const previewSummary = byId("preview-summary");
  const previewResults = byId("preview-results");
  const applyCsv = byId("apply-csv");
  const historyDialog = byId("history-dialog");
  const shareLink = byId("share-link");
  let day = "MON";
  let csvDraftText = null;
  let csvDraftDirty = false;
  let csvEditVersion = 0;
  let preview = null;

  async function attempt(work) {
    try {
      return await work();
    } catch (error) {
      notify(error.message);
      return null;
    }
  }

  function hidePreview() {
    preview = null;
    previewPanel.hidden = true;
    applyCsv.hidden = true;
  }

  function writeCsvText(text) {
    csvText.value = text;
    csvDraftText = text;
  }

  function renderDay() {
    const { plan } = store;
    for (const [buttonDay, button] of weeklyButtons) button.setAttribute("aria-pressed", String(buttonDay === day));
    byId("editor-day-title").textContent = `${DAY_NAMES[day]} 시간표`;
    const entries = plan.schedule[day];
    const entryDay = day;
    byId("editor-list").replaceChildren(...entries.map(entry => {
      const item = document.createElement("li");
      const actions = element("div", "entry-buttons");
      const edit = makeButton("수정", "control quiet", () => activityDialog.open({ day: entryDay, entry }));
      const remove = makeButton("삭제", "control quiet danger", () => activityDialog.remove({ day: entryDay, entry }));
      edit.setAttribute("aria-label", `${entry.activity} 수정`);
      remove.setAttribute("aria-label", `${entry.activity} 삭제`);
      actions.append(edit, remove);
      item.append(makeSwatch(entry.color), element("span", "entry-time", formatRange(entry)), element("span", "entry-name", entry.activity), actions);
      return item;
    }));
    byId("editor-empty").hidden = entries.length > 0;
  }

  function renderTotals() {
    const { activities, free } = weeklyTotals(store.plan.schedule);
    const rows = [...activities, { name: "자유시간", color: null, minutes: free }];
    const longest = Math.max(...rows.map(row => row.minutes));
    byId("totals-list").replaceChildren(...rows.map(({ name, color, minutes }) => {
      const row = element("tr", color ? "" : "total-free");
      const label = element("th", "");
      label.scope = "row";
      label.append(makeSwatch(color), element("span", "entry-name", name));
      const bar = element("td", "total-bar");
      const fill = element("span", "");
      fill.style.width = `${minutes / longest * 100}%`;
      bar.append(fill);
      row.append(label, bar, element("td", "total-value", formatDuration(minutes)),
        element("td", "total-average", formatDuration(Math.round(minutes / DAYS.length))));
      return row;
    }));
  }

  function renderPlans() {
    const { document: saved, plan } = store;
    byId("plan-count").textContent = saved.plans.length > 1 ? `시간표 ${saved.plans.length}개` : "";
    byId("delete-plan").disabled = saved.plans.length < 2;
    byId("clear-schedule").disabled = countActivities(plan.schedule) === 0;
    byId("open-history").disabled = saved.history.length === 0;
  }

  function render() {
    const { plan, revision } = store;
    renderPlans();
    renderDay();
    renderTotals();
    byId("share-link-field").hidden = true;
    if (!csvDraftDirty) writeCsvText(exportScheduleCsv(plan.schedule));
    if (preview && preview.revision !== revision) {
      preview = null;
      applyCsv.hidden = true;
      previewResults.replaceChildren();
      previewSummary.textContent = "저장된 시간표가 바뀌었습니다. 변경 미리보기를 다시 실행하세요.";
    }
  }

  for (const buttonDay of DAYS) {
    const button = makeButton(DAY_NAMES[buttonDay][0], "", () => selectDay(buttonDay));
    button.setAttribute("aria-label", DAY_NAMES[buttonDay]);
    weeklyButtons.set(buttonDay, button);
    byId("editor-week").append(button);
  }

  function selectDay(newDay) {
    day = newDay;
    renderDay();
  }

  const tabs = [...document.querySelectorAll("[data-editor-tab]")];
  function selectTab(name) {
    for (const tab of tabs) {
      const selected = tab.dataset.editorTab === name;
      tab.setAttribute("aria-pressed", String(selected));
      byId(`${tab.dataset.editorTab}-panel`).hidden = !selected;
    }
  }
  for (const tab of tabs) tab.addEventListener("click", () => selectTab(tab.dataset.editorTab));

  byId("add-activity").addEventListener("click", () => {
    const entries = store.plan.schedule[day];
    activityDialog.open({ day, start: entries.length && entries.at(-1).end < 1440 ? entries.at(-1).end : null });
  });

  byId("copy-day-button").addEventListener("click", () => {
    fillDayChecks(copyDays, [], day);
    byId("copy-description").textContent = `선택한 요일의 시간표를 ${DAY_NAMES[day]} 시간표로 바꿉니다.`;
    showError(copyError, "");
    openDialog(copyDialog);
  });
  byId("copy-form").addEventListener("submit", async event => {
    event.preventDefault();
    const targets = selectedDays(copyDays);
    try {
      if (!targets.length) throw new Error("복사할 요일을 선택하세요.");
      const { schedule, adjusted } = copyDay(store.plan.schedule, day, targets);
      const note = adjusted.length ? ` 옆 날 일정과 겹쳐 줄이거나 뺀 활동: ${adjusted.join(", ")}.` : "";
      await store.change({ schedule }, `${DAY_NAMES[day]} 시간표 복사`, `시간표를 복사했습니다.${note}`);
      copyDialog.close();
    } catch (error) {
      showError(copyError, error.message);
    }
  });

  // Several schedules per person

  byId("new-plan").addEventListener("click", async () => {
    const answer = await ask({
      title: "새 시간표", field: "시간표 이름", value: "",
      options: [{ value: "copy", label: "지금 시간표 복사", className: "" }, { value: "empty", label: "빈 시간표" }],
    });
    if (!answer) return;
    const { plan, document: saved, revision } = store;
    const created = createPlan(answer.text, answer.choice === "copy" ? plan.schedule : emptySchedule());
    await attempt(() => store.save({ plans: [...saved.plans, created], activePlanId: created.id }, `${answer.text} 시간표 추가`, `${answer.text} 시간표를 만들었습니다.`, revision));
  });
  byId("rename-plan").addEventListener("click", async () => {
    const answer = await ask({
      title: "시간표 이름 바꾸기", field: "시간표 이름", value: store.plan.name, options: [{ value: "save", label: "저장" }],
    });
    if (answer) await attempt(() => store.change({ name: answer.text }, "시간표 이름 변경", "이름을 바꿨습니다."));
  });
  byId("delete-plan").addEventListener("click", async () => {
    const { plan } = store;
    const answer = await ask({
      title: "시간표 삭제", text: `${plan.name} 시간표를 삭제할까요?`, options: [{ value: "delete", label: "삭제", className: "danger" }],
    });
    if (!answer) return;
    const plans = store.document.plans.filter(item => item.id !== plan.id);
    await attempt(() => store.save({ plans, activePlanId: plans[0].id }, `${plan.name} 시간표 삭제`, `${plan.name} 시간표를 삭제했습니다.`));
  });
  byId("open-examples").addEventListener("click", openExamples);
  byId("clear-schedule").addEventListener("click", async () => {
    const answer = await ask({
      title: "전체 삭제", text: `${store.plan.name} 시간표의 모든 요일을 비울까요?`, options: [{ value: "clear", label: "모두 삭제", className: "danger" }],
    });
    if (answer) await attempt(() => store.change({ schedule: emptySchedule(), overrides: {} }, "주간 전체 삭제", "시간표를 비웠습니다."));
  });

  function renderHistory() {
    byId("history-list").replaceChildren(...store.document.history.map(item => {
      const row = document.createElement("li");
      const count = item.plans.reduce((total, plan) => total + countActivities(plan.schedule), 0);
      const label = element("div", "history-label");
      label.append(element("strong", "", `${item.label} 전`), element("span", "muted", `${timeFormatter.format(item.savedAt)} · 시간표 ${item.plans.length}개, 요일별 활동 ${count}개`));
      const restore = makeButton("되돌리기", "control", async () => {
        const saved = await attempt(() => store.save({ plans: item.plans, activePlanId: item.activePlanId }, "이전 기록으로 되돌리기", "이전 시간표로 되돌렸습니다."));
        if (saved) historyDialog.close();
      });
      restore.setAttribute("aria-label", `${item.label} 전으로 되돌리기`);
      row.append(label, restore);
      return row;
    }));
  }
  byId("open-history").addEventListener("click", () => {
    renderHistory();
    openDialog(historyDialog);
  });

  // CSV and AI

  function showPreview(text) {
    hidePreview();
    const { plan, revision } = store;
    const { schedule, errors } = parseScheduleCsv(text);
    previewPanel.hidden = false;
    if (errors.length) {
      previewSummary.textContent = "가져올 수 없습니다. 다음 행을 수정하세요.";
      previewResults.replaceChildren(...errors.map(({ line, message }) => element("li", "form-error", `${line}행 · ${message}`)));
    } else {
      const changes = scheduleChanges(plan.schedule, schedule);
      const added = changes.filter(change => !change.before).length;
      const removed = changes.filter(change => !change.after).length;
      previewSummary.textContent = changes.length
        ? `추가 ${added}개 · 수정 ${changes.length - added - removed}개 · 삭제 ${removed}개`
        : "현재 시간표와 같습니다.";
      previewResults.replaceChildren(...changes.map(({ day: changeDay, before, after }) => {
        const item = document.createElement("li");
        item.append(element("strong", "", `${DAY_NAMES[changeDay]} · ${!before ? "추가" : !after ? "삭제" : "수정"}`));
        if (before) appendChangeEntry(item, "이전", before);
        if (after) appendChangeEntry(item, "변경", after);
        return item;
      }));
      if (changes.length) {
        preview = { schedule, revision };
        applyCsv.hidden = false;
      }
    }
    byId("preview-title").focus();
  }

  csvText.addEventListener("input", () => {
    csvEditVersion++;
    csvDraftDirty = true;
    csvDraftText = null;
    hidePreview();
  });
  byId("preview-csv").addEventListener("click", () => showPreview(csvDraftText ?? csvText.value));
  byId("open-csv-file").addEventListener("click", () => csvFile.click());
  csvFile.addEventListener("change", async () => {
    const [file] = csvFile.files;
    csvFile.value = "";
    if (!file) return;
    const version = ++csvEditVersion;
    hidePreview();
    try {
      const text = decodeCsvFile(await file.arrayBuffer());
      if (version !== csvEditVersion) return;
      csvDraftDirty = true;
      writeCsvText(text);
      showPreview(text);
    } catch {
      if (version === csvEditVersion) notify("CSV 파일을 읽을 수 없습니다. 엑셀이라면 CSV UTF-8 형식으로 저장하세요.");
    }
  });
  byId("reload-csv").addEventListener("click", () => {
    csvEditVersion++;
    csvDraftDirty = false;
    writeCsvText(exportScheduleCsv(store.plan.schedule));
    hidePreview();
  });
  applyCsv.addEventListener("click", async () => {
    if (!preview || applyCsv.disabled) return;
    const { schedule, revision } = preview;
    applyCsv.disabled = true;
    try {
      csvDraftDirty = false;
      await store.change({ schedule }, "CSV 적용", "CSV 시간표를 저장했습니다.", revision);
      hidePreview();
    } catch (error) {
      csvDraftDirty = true;
      previewSummary.textContent = error.message;
    } finally {
      applyCsv.disabled = false;
    }
  });
  byId("download-csv").addEventListener("click", () => {
    downloadFile(fileName(store.plan.name, "csv"), `\uFEFF${exportScheduleCsv(store.plan.schedule)}`, "text/csv;charset=utf-8");
  });
  const clipboardError = "클립보드에 접근할 수 없습니다. 아래 원문을 직접 선택해 복사하세요.";
  byId("copy-ai").addEventListener("click", async () => {
    if (!await copyText(aiInstructions(store.plan.schedule), "AI에게 줄 설명을 복사했습니다. AI에 붙여넣고 맨 끝에 바꿀 내용을 적으세요.")) notify(clipboardError);
  });
  byId("copy-csv").addEventListener("click", async () => {
    if (!await copyText(exportScheduleCsv(store.plan.schedule), "현재 시간표를 CSV로 복사했습니다.")) notify(clipboardError);
  });

  // Sharing

  byId("copy-link").addEventListener("click", () => attempt(async () => {
    const link = await createShareLink(store.plan, window.location.href);
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: `${store.plan.name} 시간표`, url: link });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    byId("share-link-field").hidden = false;
    shareLink.value = link;
    if (!await copyText(link, "공유 링크를 복사했습니다.")) {
      shareLink.select();
      notify("아래 링크를 직접 복사하세요.");
    }
  }));
  byId("download-image").addEventListener("click", () => attempt(async () => {
    const canvas = document.createElement("canvas");
    drawPoster(canvas, { title: `${DAY_NAMES[day]} 시간표`, subtitle: store.plan.name, segments: daySegments(store.plan.schedule[day]) });
    const image = await new Promise(resolve => { canvas.toBlob(resolve, "image/png"); });
    if (!image) throw new Error("이 브라우저에서는 이미지를 만들 수 없습니다.");
    downloadFile(fileName(`${store.plan.name}-${DAY_NAMES[day]}`, "png"), image);
  }));
  byId("download-calendar").addEventListener("click", () => {
    if (!countActivities(store.plan.schedule)) {
      notify("내보낼 활동이 없습니다.");
      return;
    }
    downloadFile(fileName(store.plan.name, "ics"), exportCalendar(store.plan, store.settings.startLeadMinutes), "text/calendar;charset=utf-8");
  });

  return { render, selectDay, selectTab };
}
