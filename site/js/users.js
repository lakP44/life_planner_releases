import { countActivities } from "./schedule.js";
import { damagedKey, exportBackup, LAST_BACKUP_KEY, parseBackup } from "./storage.js";
import { ask, byId, downloadFile, element, makeButton, notify, openDialog, showError } from "./ui.js";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" });

// store: { users, user, storage, switchUser(id), addUser(name), renameUser(id, name), deleteUser(id), importUsers(users) }
export function createUserPanel(store) {
  const dialog = byId("users-dialog");
  const error = byId("users-error");
  const backupFile = byId("backup-file");

  async function run(work) {
    showError(error, "");
    try {
      await work();
      render();
    } catch (failure) {
      showError(error, failure.message);
    }
  }

  function render() {
    const { users, user: active, storage } = store;
    byId("user-list").replaceChildren(...users.map(user => {
      const row = document.createElement("li");
      const isActive = user.id === active.id;
      const select = makeButton("", "user-choice", () => run(async () => {
        await store.switchUser(user.id);
        dialog.close();
      }));
      select.append(element("span", "avatar", Array.from(user.name)[0]), element("strong", "entry-name", user.name));
      if (isActive) select.append(element("span", "badge", "사용 중"));
      select.setAttribute("aria-pressed", String(isActive));
      const rename = makeButton("이름 변경", "control quiet", async () => {
        const answer = await ask({ title: "사용자 이름 바꾸기", field: "이름", value: user.name, options: [{ value: "save", label: "저장" }] });
        if (answer) await run(() => store.renameUser(user.id, answer.text));
      });
      rename.setAttribute("aria-label", `${user.name} 이름 변경`);
      const remove = makeButton("삭제", "control quiet danger", async () => {
        const answer = await ask({
          title: "사용자 삭제", text: `${user.name} 사용자의 시간표와 설정을 모두 지웁니다. 되돌릴 수 없으니 필요하면 먼저 백업 파일을 받으세요.`,
          options: [{ value: "delete", label: "완전히 삭제", className: "danger" }],
        });
        if (answer) await run(() => store.deleteUser(user.id));
      });
      remove.setAttribute("aria-label", `${user.name} 삭제`);
      remove.disabled = users.length < 2;
      const actions = element("div", "entry-buttons");
      actions.append(rename, remove);
      row.append(select, actions);
      return row;
    }));
    const lastBackup = Number(storage.getItem(LAST_BACKUP_KEY));
    byId("backup-status").textContent = lastBackup ? `마지막 백업: ${dateFormatter.format(lastBackup)}` : "아직 받은 백업이 없습니다.";
    byId("download-damaged").hidden = storage.getItem(damagedKey(active.id)) === null;
  }

  byId("add-user").addEventListener("click", async () => {
    const answer = await ask({ title: "사용자 추가", field: "이름", options: [{ value: "add", label: "추가" }] });
    if (!answer) return;
    await run(async () => {
      await store.addUser(answer.text);
      dialog.close();
      notify(`${answer.text} 사용자로 바꿨습니다.`);
    });
  });

  byId("download-backup").addEventListener("click", () => run(() => {
    const now = new Date();
    downloadFile(`life-planner-backup-${now.toISOString().slice(0, 10)}.json`, exportBackup(store.storage, store.users), "application/json");
    store.storage.setItem(LAST_BACKUP_KEY, String(now.getTime()));
  }));
  byId("open-backup").addEventListener("click", () => backupFile.click());
  backupFile.addEventListener("change", async () => {
    const [file] = backupFile.files;
    backupFile.value = "";
    if (!file) return;
    await run(async () => {
      const users = parseBackup(await file.text());
      const count = users.reduce((total, user) => total + user.plans.reduce((sum, plan) => sum + countActivities(plan.schedule), 0), 0);
      const answer = await ask({
        title: "백업 불러오기", text: `${users.map(user => user.name).join(", ")} · 요일별 활동 ${count}개를 새 사용자로 추가합니다. 지금 있는 시간표는 그대로 남습니다.`,
        options: [{ value: "import", label: "불러오기" }],
      });
      if (!answer) return;
      await store.importUsers(users);
      notify("백업을 불러왔습니다.");
    });
  });
  byId("download-damaged").addEventListener("click", () => {
    downloadFile("life-planner-damaged.txt", store.storage.getItem(damagedKey(store.user.id)), "text/plain");
  });

  function open() {
    showError(error, "");
    render();
    openDialog(dialog);
  }

  return { open, render };
}
