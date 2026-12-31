import { dateKey, DAYS, occurrencesOn, shiftedDate } from "./schedule.js";
import { ALERTS_KEY, withAppLock } from "./storage.js";

// Browsers may wake a hidden tab only once a minute, so an alert can still be useful this late.
const MAX_DELAY_MS = 90000;
const RECENT_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const MINUTE_MS = 60000;

export function alertsBetween(plan, from, to, settings) {
  const events = [];
  // Look back for an activity that runs past midnight and ahead for a reminder that rings the day before.
  for (let date = shiftedDate(from, -DAYS.length); date <= shiftedDate(to, 1); date = shiftedDate(date, 1)) {
    for (const { activity, start, end } of occurrencesOn(plan, date)) {
      if (!activity.notification) continue;
      const name = activity.activity;
      const length = Math.round((end - start) / MINUTE_MS);
      const startLead = activity.startLead ?? settings.startLeadMinutes;
      const endLead = activity.endLead ?? settings.leadMinutes;
      const joinedWarning = endLead > 0 && endLead >= length;
      const add = (type, time, text) => {
        if (time <= from || time > to) return;
        events.push({ key: `${plan.id ?? ""}:${dateKey(date)}:${activity.start}-${end.getTime()}:${type}`, time: time.getTime(), text });
      };
      if (settings.startAlert) {
        const text = startLead ? `${startLead}분 뒤 ${name} 시간입니다.` : `${name} 시간입니다.`;
        add("start", new Date(start - startLead * MINUTE_MS), joinedWarning && !startLead ? `${text} 종료까지 ${length}분 남았습니다.` : text);
      }
      if (endLead > 0 && !joinedWarning) add("ending", new Date(end - endLead * MINUTE_MS), `${name} 종료까지 ${endLead}분 남았습니다.`);
    }
  }
  return events.sort((first, second) => first.time - second.time);
}

export function dueNotifications(plan, previous, now, settings) {
  const elapsed = now - previous;
  if (elapsed <= 0 || elapsed > MAX_DELAY_MS) return [];
  // All scheduled alerts fall on whole-minute boundaries; skip scanning when still within the same minute.
  if (Math.floor(previous.getTime() / MINUTE_MS) === Math.floor(now.getTime() / MINUTE_MS)) return [];
  return alertsBetween(plan, previous, now, settings);
}

export function notificationPermission() {
  return globalThis.Notification?.permission ?? "unavailable";
}

async function systemNotification(text, tag, silent) {
  if (notificationPermission() !== "granted") return false;
  const options = { body: text, tag, icon: new URL("../assets/icons/icon-192.png", import.meta.url).href, silent };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.active) await registration.showNotification("Life Planner", options);
    else new Notification("Life Planner", options);
    return true;
  } catch {
    return false;
  }
}

export function createNotifier({ getStorage, getSettings, showInApp }) {
  let previous = new Date();
  let audioContext;
  const shown = new Map();

  function claim(event) {
    return withAppLock("notifications", () => {
      if (shown.has(event.key)) return false;
      const cutoff = event.time - RECENT_WINDOW_MS;
      for (const [key, time] of shown) {
        if (time < cutoff) shown.delete(key);
      }
      shown.set(event.key, event.time);
      try {
        const storage = getStorage();
        const saved = JSON.parse(storage?.getItem(ALERTS_KEY) ?? "{}");
        if (Object.hasOwn(saved, event.key)) return false;
        const recent = Object.fromEntries(Object.entries(saved).filter(([, time]) => time >= cutoff));
        recent[event.key] = event.time;
        storage?.setItem(ALERTS_KEY, JSON.stringify(recent));
      } catch {
        // The current tab still remembers the event if storage is unavailable.
      }
      return true;
    });
  }

  async function unlockSound(settings) {
    if (settings.sound === "silent" || settings.volume === 0) return false;
    const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Audio) return false;
    try {
      audioContext ??= new Audio();
      if (audioContext.state !== "running") await audioContext.resume();
      return audioContext.state === "running";
    } catch {
      return false;
    }
  }

  function playSound(settings) {
    if (settings.sound === "silent" || settings.volume === 0 || audioContext?.state !== "running") return false;
    const notes = settings.sound === "bell" ? [880, 1174.66, 1318.51] : [523.25, 659.25];
    const volume = settings.volume / 100 * 0.18;
    const time = audioContext.currentTime;
    for (const [index, frequency] of notes.entries()) {
      const start = time + index * 0.13;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.34);
    }
    return true;
  }

  let cachedKoreanVoice = null;
  function resolveKoreanVoice() {
    if (cachedKoreanVoice) return cachedKoreanVoice;
    const voices = globalThis.speechSynthesis?.getVoices?.() ?? [];
    cachedKoreanVoice = voices.find(voice => voice.lang.toLowerCase().startsWith("ko")) ?? null;
    return cachedKoreanVoice;
  }
  if (globalThis.speechSynthesis?.addEventListener) {
    resolveKoreanVoice();
    globalThis.speechSynthesis.addEventListener("voiceschanged", () => {
      cachedKoreanVoice = null;
      resolveKoreanVoice();
    });
  }

  function speak(text, settings) {
    if (!settings.voice || !globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return false;
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "ko-KR";
      const koreanVoice = resolveKoreanVoice();
      if (koreanVoice) utterance.voice = koreanVoice;
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }

  async function check(now, plan) {
    const from = previous;
    previous = now;
    const settings = getSettings();
    if (!settings.notificationsEnabled) return;
    for (const event of dueNotifications(plan, from, now, settings)) {
      if (!getSettings().notificationsEnabled || Date.now() - event.time > MAX_DELAY_MS) break;
      if (!await claim(event)) continue;
      const currentSettings = getSettings();
      if (!currentSettings.notificationsEnabled) continue;
      if (currentSettings.sound !== "silent" && currentSettings.volume > 0 && audioContext?.state !== "running") {
        await Promise.race([unlockSound(currentSettings), new Promise(resolve => setTimeout(() => resolve(false), 300))]);
      }
      const played = playSound(currentSettings);
      speak(event.text, currentSettings);
      if (!await systemNotification(event.text, event.key, played || currentSettings.sound === "silent")) showInApp(event.text);
    }
  }

  async function test() {
    const settings = getSettings();
    const text = "생활계획표 알림 테스트입니다.";
    const voice = speak(text, settings);
    const ready = await Promise.race([unlockSound(settings), new Promise(resolve => setTimeout(() => resolve(false), 600))]);
    const sound = ready && playSound(settings);
    const system = await systemNotification(text, "life-planner-test", sound || settings.sound === "silent");
    return { system, voice, sound };
  }

  function reset(now = new Date()) {
    previous = now;
  }

  return { check, reset, test, unlockSound };
}
