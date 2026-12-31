export function createWakeLock(report) {
  let activeLock = null;
  let pending = false;
  let desired = false;
  let dirty = false;

  async function refresh(enabled = desired) {
    desired = enabled;
    if (!navigator.wakeLock) {
      report("이 브라우저에서는 화면 꺼짐 방지를 사용할 수 없습니다.");
      return;
    }
    if (pending) {
      dirty = true;
      return;
    }
    if (!desired || document.hidden) {
      const lock = activeLock;
      activeLock = null;
      report(desired ? "화면이 활성화되면 다시 요청합니다." : "화면 꺼짐 방지가 꺼져 있습니다.");
      if (lock && !lock.released) await lock.release().catch(() => {});
      return;
    }
    if (activeLock && !activeLock.released) return;
    pending = true;
    dirty = false;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!desired || document.hidden) {
        if (!lock.released) await lock.release();
        return;
      }
      activeLock = lock;
      lock.addEventListener("release", () => {
        if (activeLock !== lock) return;
        activeLock = null;
        report("브라우저가 화면 꺼짐 방지를 해제했습니다. 화면이 다시 활성화되면 요청합니다.");
      });
      report(lock.released ? "기기에서 화면 꺼짐 방지를 허용하지 않았습니다." : "화면 꺼짐 방지가 켜져 있습니다.");
    } catch {
      if (desired && !document.hidden) report("화면 꺼짐 방지를 켤 수 없습니다. 절전 설정과 브라우저 권한을 확인하세요.");
    } finally {
      pending = false;
      if (dirty) {
        dirty = false;
        void refresh(desired);
      }
    }
  }

  return { refresh };
}

export function bindFullscreen(button, notify) {
  function fullscreenElement() {
    return document.fullscreenElement ?? document.webkitFullscreenElement;
  }

  function update() {
    const fullscreen = !!fullscreenElement();
    const label = fullscreen ? "전체 화면 종료" : "전체 화면";
    button.setAttribute("aria-pressed", String(fullscreen));
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  button.addEventListener("click", async () => {
    try {
      if (fullscreenElement()) {
        const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
        await exit.call(document);
      } else {
        const root = document.documentElement;
        const enter = root.requestFullscreen ?? root.webkitRequestFullscreen;
        if (!enter) {
          notify("이 브라우저에서는 전체 화면을 사용할 수 없습니다.");
          return;
        }
        await enter.call(root);
      }
    } catch {
      notify("이 창에서는 전체 화면을 켜거나 끌 수 없습니다.");
    }
  });
  document.addEventListener("fullscreenchange", update);
  document.addEventListener("webkitfullscreenchange", update);
  update();
}

export function setupInstallation(button, status, section) {
  let installPrompt = null;
  const standalone = matchMedia("(display-mode: standalone)");

  function update() {
    section.querySelector("h3").hidden = standalone.matches || !!navigator.standalone;
    status.hidden = standalone.matches || !!navigator.standalone || !!installPrompt;
    button.hidden = standalone.matches || !!navigator.standalone || !installPrompt;
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
    update();
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    status.textContent = "Life Planner가 설치되었습니다.";
    update();
  });
  standalone.addEventListener("change", update);
  button.addEventListener("click", async () => {
    const prompt = installPrompt;
    installPrompt = null;
    update();
    try {
      await prompt?.prompt();
    } catch {
      status.hidden = false;
    }
  });
  update();
}

const UPDATE_CHECK_MS = 60 * 60 * 1000;

// onUpdate receives a function that switches to the downloaded version.
export function registerServiceWorker(offlineStatus, onUpdate) {
  if (!("serviceWorker" in navigator)) {
    offlineStatus.textContent = "오프라인 사용은 HTTPS 또는 로컬 호스트에서 지원됩니다.";
    return;
  }
  const { serviceWorker } = navigator;
  let offered = null;
  let reloading = false;

  function offer(registration) {
    const worker = registration.waiting;
    if (!worker || !serviceWorker.controller || offered === worker) return;
    offered = worker;
    onUpdate(() => {
      // Another tab may have switched already. Then this one only has to load the new files.
      if (!registration.waiting) {
        window.location.reload();
        return;
      }
      serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });
      registration.waiting.postMessage("skip-waiting");
    });
  }

  function watch(registration, worker) {
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed") offer(registration);
      if (worker.state === "activated") offlineStatus.textContent = "오프라인 사용을 준비했습니다.";
      if (worker.state === "redundant" && !registration.active) offlineStatus.textContent = "오프라인 저장에 실패했습니다. 연결 후 새로고침하세요.";
    });
  }

  serviceWorker.register(new URL("../service_worker.js", import.meta.url), { updateViaCache: "none" }).then(registration => {
    if (registration.active) offlineStatus.textContent = "오프라인 사용을 준비했습니다.";
    offer(registration);
    watch(registration, registration.installing);
    registration.addEventListener("updatefound", () => watch(registration, registration.installing));
    // A clock that stays open for days never reloads, so look for a new version by itself.
    let lastCheck = Date.now();
    function check() {
      if (Date.now() - lastCheck < UPDATE_CHECK_MS) return;
      lastCheck = Date.now();
      registration.update().catch(() => {});
    }
    setInterval(check, UPDATE_CHECK_MS);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
  }).catch(() => {
    offlineStatus.textContent = "오프라인 저장을 시작할 수 없습니다. 연결 후 새로고침하세요.";
  });
}
