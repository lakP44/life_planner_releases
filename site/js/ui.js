import { DAYS, DAY_NAMES } from "./schedule.js";

export const byId = id => document.getElementById(id);
const toast = byId("toast");
const toastText = byId("toast-text");
const toastAction = byId("toast-action");
const openDialogs = [];
let toastTimeout;
let runToastAction = null;
let answer = null;

export function element(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function makeButton(text, className, onClick) {
  const button = element("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

export function makeSwatch(color) {
  const swatch = element("span", "swatch");
  swatch.setAttribute("aria-hidden", "true");
  swatch.style.setProperty("--activity-color", color);
  return swatch;
}

export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function showError(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

// Everything outside an open dialog is covered and inert, so the toast moves into the top one.
function placeToast() {
  const parent = openDialogs.at(-1) ?? document.body;
  if (toast.parentElement !== parent) parent.append(toast);
}

export function openDialog(dialog) {
  if (dialog.open) return;
  hideToast();
  dialog.showModal();
  if (!openDialogs.includes(dialog)) openDialogs.push(dialog);
  placeToast();
}

export function closeDialogs() {
  for (const dialog of [...openDialogs].reverse()) dialog.close();
}

// The close event comes a moment later, when the same dialog may be open again.
document.addEventListener("close", event => {
  if (event.target.open) return;
  const index = openDialogs.indexOf(event.target);
  if (index < 0) return;
  openDialogs.splice(index, 1);
  placeToast();
}, true);

for (const button of document.querySelectorAll("[data-close-dialog]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}

export function hideToast() {
  window.clearTimeout(toastTimeout);
  toast.hidden = true;
  runToastAction = null;
}

export function notify(message, action = null) {
  window.clearTimeout(toastTimeout);
  placeToast();
  toastText.textContent = message;
  toastAction.hidden = !action;
  toastAction.textContent = action?.label ?? "";
  runToastAction = action?.run ?? null;
  toast.hidden = false;
  toastTimeout = window.setTimeout(hideToast, action ? 12000 : 6500);
}
toastAction.addEventListener("click", () => {
  const run = runToastAction;
  hideToast();
  run?.();
});

byId("toast-close").addEventListener("click", hideToast);

// Resolves to { choice, text }, or null when the person cancels.
export function ask({ title, text = "", field = null, value = "", options }) {
  const dialog = byId("ask-dialog");
  const input = byId("ask-input");
  answer?.(null);
  byId("ask-title").textContent = title;
  byId("ask-text").textContent = text;
  byId("ask-text").hidden = !text;
  byId("ask-field").hidden = !field;
  byId("ask-label").textContent = field ?? "";
  input.required = !!field;
  input.value = value;
  input.setCustomValidity("");
  byId("ask-actions").replaceChildren(
    makeButton("취소", "control", () => dialog.close("")),
    ...options.map(option => {
      const button = element("button", `control ${option.className ?? "primary"}`, option.label);
      button.type = "submit";
      button.value = option.value;
      return button;
    }),
  );
  dialog.returnValue = "";
  openDialog(dialog);
  if (field) input.select();
  return new Promise(resolve => { answer = resolve; });
}
byId("ask-dialog").addEventListener("close", ({ target }) => {
  if (target.open) return;
  answer?.(target.returnValue ? { choice: target.returnValue, text: byId("ask-input").value.trim() } : null);
  answer = null;
});
byId("ask-input").addEventListener("input", event => {
  event.target.setCustomValidity(event.target.value && !event.target.value.trim() ? "이름을 입력하세요." : "");
});

export function fillDayChecks(container, checkedDays, excludedDay = null) {
  container.replaceChildren(...DAYS.map(day => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = day;
    input.checked = checkedDays.includes(day);
    input.disabled = day === excludedDay;
    input.setAttribute("aria-label", DAY_NAMES[day]);
    label.append(input, DAY_NAMES[day][0]);
    return label;
  }));
}

export function selectedDays(container) {
  return Array.from(container.querySelectorAll("input:checked:not(:disabled)"), input => input.value);
}

export function fillSelect(select, options, value) {
  select.replaceChildren(...options.map(option => new Option(option.label, option.value, false, option.value === value)));
}

export function downloadFile(name, content, type) {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    notify(message);
    return true;
  } catch {
    return false;
  }
}

export function describeDays(days) {
  const key = days.join("|");
  if (days.length === DAYS.length) return "매일";
  if (key === DAYS.slice(0, 5).join("|")) return "평일";
  if (key === DAYS.slice(5).join("|")) return "주말";
  return days.map(day => DAY_NAMES[day][0]).join("·");
}
