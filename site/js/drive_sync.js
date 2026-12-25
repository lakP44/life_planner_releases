import { countActivities } from "./schedule.js";
import { isValidPlans, PLAN_VERSION, pruneOverrides, samePlan, samePlanList, ScheduleConflictError, syncKey } from "./storage.js";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const LOGIN_SCRIPT = "https://accounts.google.com/gsi/client";
const FOLDER_NAME = "Life Planner";
const FILE_NAME = "life-planner.json";
const FILE_TYPE = "schedule";
const FILE_FIELDS = "id,modifiedTime,trashed";
const DEBOUNCE_MS = 5000;

export class DriveError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function httpError(status, body) {
  const reason = body?.error?.errors?.[0]?.reason ?? "";
  const disabled = reason === "accessNotConfigured" || body?.error?.details?.some(detail => detail?.reason === "SERVICE_DISABLED");
  if (status === 401) return new DriveError("구글 로그인이 만료되었습니다. 다시 동기화를 눌러 주세요.", status);
  if (status === 403 && disabled) return new DriveError("이 앱의 Google Drive API가 꺼져 있습니다. 운영자에게 알려 주세요.", status);
  if (reason === "storageQuotaExceeded") return new DriveError("구글 드라이브 저장 공간이 부족합니다.", status);
  if (status === 429 || /rateLimitExceeded/i.test(reason)) return new DriveError("구글 드라이브 요청이 많습니다. 잠시 후 다시 시도하세요.", status);
  if (status === 403) return new DriveError("구글 드라이브 권한이 없습니다. 연결을 해제한 뒤 다시 연결하세요.", status);
  if (status === 404) return new DriveError("구글 드라이브에서 파일을 찾지 못했습니다.", status);
  return new DriveError("구글 드라이브에 연결하지 못했습니다. 잠시 후 다시 시도하세요.", status);
}

// Compare each schedule with the copy from the last sync, so changes on two devices do not erase each other.
export function mergePlans(local, remote, base) {
  const plans = [];
  const other = [];
  const conflicts = [];
  for (const id of new Set([...local.plans, ...remote.plans].map(plan => plan.id))) {
    const [mine, theirs, old] = [local.plans, remote.plans, base].map(list => list.find(plan => plan.id === id));
    if (!mine || !theirs) {
      const only = mine ?? theirs;
      // Gone on one side and unchanged on the other means that it was deleted.
      if (old && samePlan(only, old)) continue;
      plans.push(only);
      other.push(only);
    } else if (samePlan(mine, theirs) || (old && samePlan(theirs, old))) {
      plans.push(mine);
      other.push(mine);
    } else if (old && samePlan(mine, old)) {
      plans.push(theirs);
      other.push(theirs);
    } else {
      const remoteWins = (theirs.changedAt ?? remote.savedAt) > (mine.changedAt ?? local.savedAt);
      conflicts.push(mine.name);
      plans.push(remoteWins ? theirs : mine);
      other.push(remoteWins ? mine : theirs);
    }
  }
  return plans.length ? { plans, other, conflicts } : { plans: local.plans, other: local.plans, conflicts };
}

function readRemote(text) {
  let remote = null;
  try {
    remote = JSON.parse(text);
  } catch {
    // Reported below with the other format problems.
  }
  if (remote?.version > PLAN_VERSION) throw new DriveError("더 새로운 버전에서 저장한 시간표입니다. 앱을 새로고침한 뒤 다시 시도하세요.");
  if (remote?.app !== "life-planner" || !isValidPlans(remote.plans, remote.activePlanId)) {
    throw new DriveError("구글 드라이브의 시간표 파일이 손상되었습니다. 드라이브에서 파일을 지우면 이 기기의 시간표로 다시 만듭니다.");
  }
  return { plans: remote.plans, activePlanId: remote.activePlanId, savedAt: Number(remote.savedAt) || 0 };
}

export function createDriveClient(token, fetchImpl = (...args) => fetch(...args)) {
  async function request(url, options = {}) {
    let response;
    try {
      response = await fetchImpl(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
    } catch {
      throw new DriveError("인터넷 연결을 확인하세요. 구글 드라이브에 연결하지 못했습니다.");
    }
    if (!response.ok) throw httpError(response.status, await response.json().catch(() => null));
    return response;
  }

  async function json(url, options) {
    return (await request(url, options)).json();
  }

  async function findFile(fileId) {
    if (fileId) {
      try {
        const file = await json(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}`);
        if (!file.trashed) return file;
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    const params = new URLSearchParams({
      q: `appProperties has { key='lifePlannerType' and value='${FILE_TYPE}' } and trashed = false`,
      orderBy: "modifiedTime desc", fields: `files(${FILE_FIELDS})`, pageSize: "10", spaces: "drive",
    });
    const { files } = await json(`${DRIVE_API}/files?${params}`);
    return files[0] ?? null;
  }

  async function findFolder() {
    const params = new URLSearchParams({
      q: `name = '${FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id)", pageSize: "10", spaces: "drive",
    });
    const { files } = await json(`${DRIVE_API}/files?${params}`);
    if (files.length) return files[0].id;
    const folder = await json(`${DRIVE_API}/files?fields=id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
    });
    return folder.id;
  }

  async function create(content) {
    const metadata = { name: FILE_NAME, mimeType: "application/json", parents: [await findFolder()], appProperties: { lifePlannerType: FILE_TYPE } };
    const boundary = `life-planner-${Date.now()}`;
    const body = [
      `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(metadata),
      `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", content, `--${boundary}--`, "",
    ].join("\r\n");
    return json(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
    });
  }

  return {
    findFile, create,
    read: async fileId => (await request(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`)).text(),
    update: (fileId, content) => json(`${DRIVE_UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FILE_FIELDS}`, {
      method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: content,
    }),
    email: async () => (await json(`${DRIVE_API}/about?fields=user(emailAddress)`)).user?.emailAddress ?? "",
  };
}

// The login script is loaded only when someone opens the sync settings, so other visitors never contact Google.
export function createGoogleLogin(clientId) {
  let script = null;

  function load() {
    script ??= new Promise((resolve, reject) => {
      const node = document.createElement("script");
      node.src = LOGIN_SCRIPT;
      node.addEventListener("load", resolve);
      node.addEventListener("error", () => {
        script = null;
        node.remove();
        reject(new DriveError("구글 로그인을 불러오지 못했습니다. 인터넷 연결이나 광고 차단 설정을 확인하세요."));
      });
      document.head.append(node);
    });
    return script;
  }

  async function login(email) {
    await load();
    return new Promise((resolve, reject) => {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        callback: response => {
          if (response.error || !window.google.accounts.oauth2.hasGrantedAllScopes(response, DRIVE_SCOPE)) {
            reject(new DriveError("구글 드라이브 권한을 허용해야 동기화할 수 있습니다."));
          } else {
            resolve({ token: response.access_token, expiresAt: Date.now() + (Number(response.expires_in) - 60) * 1000 });
          }
        },
        error_callback: ({ type }) => reject(new DriveError(type === "popup_failed_to_open"
          ? "로그인 창이 차단되었습니다. 이 사이트의 팝업을 허용하세요." : "구글 로그인을 취소했습니다.")),
      });
      client.requestAccessToken(email ? { prompt: "", login_hint: email } : { prompt: "select_account" });
    });
  }

  return { load, login, revoke: token => window.google?.accounts.oauth2.revoke(token) };
}

const isUsed = plan => countActivities(plan.schedule) > 0 || Object.keys(plan.overrides).length > 0;
const withoutPastDates = plans => plans.map(plan => pruneOverrides(plan));

// store: { storage, users, user, document, save(next, label, message, revision) }
export function createDriveSync(store, { login, fetchImpl, onChange, tokens = globalThis.sessionStorage }) {
  let timer;
  let running = null;
  const tokenKey = () => `life-planner:drive-token:${store.user.id}`;

  function readRecord(userId = store.user.id) {
    try {
      return JSON.parse(store.storage.getItem(syncKey(userId)));
    } catch {
      return null;
    }
  }

  function writeRecord(userId, record) {
    store.storage.setItem(syncKey(userId), JSON.stringify(record));
    onChange();
  }

  function savedToken() {
    try {
      const saved = JSON.parse(tokens.getItem(tokenKey()));
      return saved?.expiresAt > Date.now() ? saved.token : null;
    } catch {
      return null;
    }
  }

  async function getToken(email) {
    const saved = savedToken();
    if (saved) return saved;
    const key = tokenKey();
    const granted = await login.login(email);
    tokens.setItem(key, JSON.stringify(granted));
    return granted.token;
  }

  async function exchange(userId, token) {
    const client = createDriveClient(token, fetchImpl);
    const record = readRecord() ?? {};
    const email = record.email || await client.email();
    const other = store.users.find(user => user.id !== userId && readRecord(user.id)?.email === email);
    if (!record.email && other) {
      tokens.removeItem(`life-planner:drive-token:${userId}`);
      throw new DriveError(`${other.name} 사용자가 이미 이 구글 계정을 쓰고 있습니다. 시간표가 섞이지 않게 다른 계정으로 연결하세요.`);
    }
    const file = await client.findFile(record.fileId);
    const { document: saved } = store;
    const local = { plans: withoutPastDates(saved.plans), savedAt: saved.savedAt };
    const base = file && record.fileId === file.id ? withoutPastDates(record.base) : [];
    let remote = null;
    if (file) remote = file.modifiedTime === record.modifiedTime ? { plans: base, savedAt: 0 } : readRemote(await client.read(file.id));
    if (remote) remote.plans = withoutPastDates(remote.plans);
    // On the first sync of a device, a blank schedule on either side must not end up beside the real one.
    let shared = remote;
    if (remote && !base.length) {
      local.plans = local.plans.filter(isUsed);
      if (local.plans.length) shared = { ...remote, plans: remote.plans.filter(isUsed) };
    }
    const { plans, other: unused, conflicts } = remote ? mergePlans(local, shared, base) : { plans: local.plans, other: [], conflicts: [] };
    if (store.user.id !== userId) return null;

    let message = "";
    if (!samePlanList(plans, withoutPastDates(saved.plans))) {
      const activePlanId = [saved.activePlanId, remote.activePlanId].find(id => plans.some(plan => plan.id === id)) ?? plans[0].id;
      await store.save({ plans, activePlanId }, "구글 드라이브 동기화", null, saved.revision);
      message = "구글 드라이브의 시간표를 가져왔습니다.";
    }
    if (conflicts.length) {
      // Keep the version that was not chosen in the history of this device.
      const { revision, activePlanId } = store.document;
      if (!samePlanList(unused, withoutPastDates(saved.plans))) {
        await store.save({ plans: unused, activePlanId }, "구글 드라이브 동기화", null, revision);
        await store.save({ plans, activePlanId }, "이 기기의 시간표 유지", null);
      }
      message = `두 기기에서 바뀐 ${conflicts.join(", ")} 시간표는 나중에 고친 쪽을 썼습니다. 다른 쪽은 이전 기록에 있습니다.`;
    }

    let current = file;
    if (!file || !samePlanList(plans, remote.plans)) {
      const { activePlanId, savedAt } = store.document;
      const content = JSON.stringify({ app: "life-planner", type: "sync", version: PLAN_VERSION, savedAt, activePlanId, plans });
      current = file ? await client.update(file.id, content) : await client.create(content);
    }
    writeRecord(userId, { fileId: current.id, modifiedTime: current.modifiedTime, email, base: plans, syncedAt: Date.now(), error: "" });
    return message;
  }

  async function exchangeOrRetry(userId, email, interactive) {
    const token = await getToken(email);
    try {
      return await exchange(userId, token);
    } catch (error) {
      // Someone edited the schedule meanwhile, so merge once more with the new version.
      if (error instanceof ScheduleConflictError) return exchange(userId, token);
      if (error.status === 401) tokens.removeItem(`life-planner:drive-token:${userId}`);
      if (error.status !== 401 || !interactive) throw error;
      return exchange(userId, await getToken(email));
    }
  }

  // interactive: a person pressed a button, so a login window may open.
  function sync(interactive) {
    if (running) return running;
    const userId = store.user.id;
    const record = readRecord();
    if (!interactive && (!record || !savedToken())) return Promise.resolve(null);
    running = (async () => {
      try {
        const message = await exchangeOrRetry(userId, record?.email, interactive);
        // An edit during the upload is not in Drive yet.
        if (store.user.id === userId && status().changed) schedule();
        return message;
      } catch (error) {
        const latest = readRecord();
        if (latest && store.user.id === userId) writeRecord(userId, { ...latest, error: error.message });
        throw error;
      } finally {
        running = null;
        onChange();
      }
    })();
    onChange();
    return running;
  }

  function schedule() {
    clearTimeout(timer);
    if (readRecord() && savedToken()) timer = setTimeout(() => { void sync(false).catch(() => {}); }, DEBOUNCE_MS);
  }

  function disconnect() {
    const token = savedToken();
    if (token) login.revoke(token);
    tokens.removeItem(tokenKey());
    store.storage.removeItem(syncKey(store.user.id));
    onChange();
  }

  function status() {
    const record = readRecord();
    return {
      connected: !!record, email: record?.email ?? "", syncedAt: record?.syncedAt ?? 0, error: record?.error ?? "",
      running: !!running, needsLogin: !!record && !savedToken(),
      changed: !!record && !samePlanList(withoutPastDates(record.base), withoutPastDates(store.document.plans)),
    };
  }

  return { sync, schedule, disconnect, status, prepare: () => login.load().catch(() => {}) };
}
