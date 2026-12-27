import { closeChoice } from "./choice.js";
import {
  wide,
  workspacePanels,
  splitDiary,
  tabletStart,
  standaloneSection,
} from "./workspace.js";
import { openOnboarding } from "./onboarding.js";
import { recipients, recipientValues, teacherRecipient } from "./recipients.js";
import {
  importantConfirmationsEnabled,
  setImportantConfirmations,
} from "./confirmation-preference.js";
import { clearLaboratoryReads } from "./laboratory-cache.js";
import { createLessonSheet } from "./lesson-sheet.js";
import { otherSectionState } from "./other-availability.js";
import {
  renderMobile,
  updateDaybook,
  renderLesson,
  layoutDaybook,
  refreshHomeworkUI,
} from "./mobile.js";
import { resolveGradeLink } from "./grade-links.js";
import { createAttachments } from "./attachments.js";
import { inlineAttachments, legacyHomework } from "./attachment-model.js";
import { settingsChannel } from "./settings-sync.js";
import { mountPushSettings, syncPushAccount, clearPushDevice } from "./push.js";
import { settingsTitles, mountSettings } from "./settings.js";
import { activitySession } from "./activity.js";
import {
  DiaryWeeks,
  diaryWeekKey,
  weekContext,
  modelWeek,
  weekPreview,
  launchDay,
  diaryWeekTarget,
} from "./diary-weeks.js";
import {
  loadPersonal,
  resetPersonal,
  openPersonalEditor,
  personalWeekModel,
  peekPersonal,
  primePersonal,
  homeworkState,
  toggleHomework,
  flushHomework,
} from "./personal.js";
import {
  mergePersonal,
  weekStart,
  validDate,
  plusDays,
} from "./personal-model.js";
import {
  pageOffset,
  restorePage,
  pinDiaryDates,
  ViewMemory,
  routeKey,
  motion,
  keyboardViewport,
  hasDraft,
  resetReadFilters,
} from "./experience.js";
import {
  bottomNav,
  updateBottomNav,
  navigationStyle,
  primaryFor,
  labels,
  icon,
  el,
  button,
  selectedDay,
  defaultValues,
  todayISO,
  calendarDays,
} from "./ui.js";
import {
  saveView,
  getView,
  offlineScope,
  clearCachedViews,
  clearOffline,
  getPreferences,
  getPushPreferences,
  savePushPreferences,
  savePreferences,
  saveRoute,
} from "./offline.js";
const $ = (id) => document.getElementById(id);
const boot = JSON.parse($("bootstrap").textContent);
// Browser/PWA restoration can retain our own #profile/#diary URL. It is not
// an explicit link. A newly opened URL has no application history target.
// The laboratory's explicit nested link also survives a reload of that page.
const urlHash = location.hash.slice(1);
const launchHash = ["laboratory", "profile/laboratory"].includes(urlHash)
  ? urlHash
  : window.history.state?.target
    ? ""
    : urlHash;
let clientToken = boot.clientToken || sessionStorage.getItem("vtodayClient");
let csrf = boot.csrf;
let session;
let current;
const historyId = window.history.state?.appHistory || crypto.randomUUID();
// iOS WebKit uses this capability and has the touch snapshot scroll check.
const swipeSnapshots = CSS.supports("-webkit-touch-callout", "none");
if ("scrollRestoration" in window.history)
  window.history.scrollRestoration = swipeSnapshots ? "auto" : "manual";
let historyBranch = window.history.state?.branch || 0;
let visibleEntry;
let historyJump;
let buttonBack = false;
let shellReloadAfter = 0;
let suspendedPage;
function deferShellReload() {
  shellReloadAfter = performance.now() + 1000;
}
function ownedEntry(state = window.history.state) {
  return state?.appHistory === historyId &&
    Number.isSafeInteger(state.depth) &&
    state.depth >= 0 &&
    state.target
    ? state
    : null;
}
function appEntry(state) {
  const entry = ownedEntry(state);
  return entry?.scope === session?.cacheScope ? entry : null;
}
function moveHistory(delta) {
  if (!delta) return Promise.resolve();
  if (historyJump) return historyJump.promise;
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  historyJump = { promise, resolve };
  window.history.go(delta);
  return promise;
}
async function resetHistory(version) {
  if (historyJump) await historyJump.promise;
  const depth = ownedEntry()?.depth || 0;
  // Replace the shared root only after leaving this tab's detail entries.
  if (depth) await moveHistory(-depth);
  if (version !== navigationVersion) return false;
  historyBranch++;
  return true;
}
function writeHistory({ push = false, scroll } = {}) {
  if (!current || historyJump) return;
  const previous = appEntry();
  const entry = {
    appHistory: historyId,
    branch: historyBranch,
    depth: (previous?.depth || 0) + (push ? 1 : 0),
    scope: session.cacheScope,
    target: { ...current },
    scroll: scroll ?? pageOffset(),
  };
  window.history[push ? "pushState" : "replaceState"](
    entry,
    "",
    current.id === "laboratory"
      ? "#profile/laboratory"
      : "#" + primaryFor(current),
  );
  adoptHistoryEntry(entry);
}
function adoptHistoryEntry(entry) {
  visibleEntry = entry;
  updateBack();
}
function updateBack() {
  // A wide selection replaces the right panel. If the window narrows,
  // expose an exit even when the selection did not push a phone history entry.
  const grades = lastResult?.value.kind === "performance";
  const compactDetail =
    !wide.matches &&
    ((current.id === "profile" && current.localView) ||
      (grades && current.subject) ||
      (current.primary === "other" && current.id !== "other"));
  const gradesWorkspace =
    wide.matches && grades && !current.gradeTarget && !current.fromLesson;
  $("back").hidden =
    !!current.lesson ||
    gradesWorkspace ||
    !(
      visibleEntry?.depth ||
      compactDetail ||
      (current.primary === "other" && standaloneSection(current))
    );
}
function saveHistoryPosition() {
  const entry = appEntry();
  const scroll = readingPosition();
  if (
    lastResult &&
    entry &&
    entry.branch === visibleEntry?.branch &&
    entry.depth === visibleEntry.depth &&
    Math.abs(entry.scroll - scroll) > 0.5
  )
    writeHistory({ scroll });
}
let offline = false;
let pendingConfirmation = null;
let actionBusy = false;
if (clientToken) sessionStorage.setItem("vtodayClient", clientToken);
let navigationVersion = 0;
let pendingTabIntent = null;
let authenticatedScope = null;
let syncing = false;
let pendingPush = new URL(location.href).searchParams.get("push");
let lastResult;
let diaryTemplate;
let accountClass = "";
let preferences = { showWeekends: false };
let validatingSession = false;
const attachmentFiles = createAttachments({
  api,
  getScope: () => session?.cacheScope,
  online: () => navigator.onLine && !offline && !!session?.authenticated,
  showNextHomework: () => preferences.showNextHomework !== false,
});
const reads = new Map();
let availability = { scope: null, records: {}, cursor: 0 },
  availabilityLoading,
  availabilityBusy = false,
  availabilityTimer;
const availabilityIds = [
  "workshops",
  "polls",
  "my-library",
  "meals",
  "points",
  "news",
  "evaluation",
];
function refreshOtherMenus() {
  for (const view of memory.views.values()) view.node.refreshAvailability?.();
  $("view")?.firstElementChild?.refreshAvailability?.();
  panes.refresh();
}
function availabilityScope() {
  if (availability.scope !== session?.cacheScope)
    availability = { scope: session?.cacheScope, records: {}, cursor: 0 };
  return availability;
}
function noteOther(scope, target, result, error = false) {
  if (
    scope !== session?.cacheScope ||
    target.type !== "section" ||
    !Object.hasOwn(labels, target.id) ||
    ["daybook", "diary", "profile", "tasks", "lessons", "timetable"].includes(
      target.id,
    ) ||
    target.classId ||
    target.date
  )
    return;
  const state = availabilityScope();
  state.records[target.id] = {
    version: 2,
    state:
      error || result?.stale ? "unknown" : otherSectionState(result?.value),
    at: Date.now(),
  };
  saveView(scope, "other-availability-v1", {
    records: state.records,
    cursor: state.cursor,
  }).catch(() => {});
  refreshOtherMenus();
}
function otherIndexOpen() {
  return (
    current?.id === "other" ||
    document.documentElement.dataset.panes === "other"
  );
}
async function warmOther() {
  const scope = session?.cacheScope;
  if (!scope || !otherIndexOpen() || availabilityBusy) return;
  availabilityBusy = true;
  try {
    const state = availabilityScope();
    if (availabilityLoading !== scope) {
      availabilityLoading = scope;
      const saved = await getView(scope, "other-availability-v1").catch(
        () => null,
      );
      if (scope !== session?.cacheScope) return;
      for (const [id, record] of Object.entries(saved?.records || {}))
        if (
          Object.hasOwn(labels, id) &&
          record &&
          record.version === 2 &&
          ["empty", "nonempty", "unknown"].includes(record.state) &&
          Number.isFinite(record.at) &&
          (!state.records[id] || state.records[id].at < record.at)
        )
          state.records[id] = record;
      state.cursor =
        Number.isSafeInteger(saved?.cursor) && saved.cursor >= 0
          ? saved.cursor
          : 0;
      refreshOtherMenus();
    }
    await new Promise((resolve) => setTimeout(resolve, 650));
    const candidates = [
      ...new Set([
        ...availabilityIds,
        ...Object.keys(state.records).filter(
          (id) => state.records[id]?.state === "empty",
        ),
      ]),
    ];
    for (
      let count = 0, checked = 0;
      count < candidates.length && checked < 2;
      count++
    ) {
      if (
        scope !== session?.cacheScope ||
        !otherIndexOpen() ||
        !navigator.onLine ||
        !session.authenticated
      )
        return;
      const id = candidates[state.cursor++ % candidates.length];
      if (
        !session.sections?.some((s) => s.id === id && s.available) ||
        (Date.now() - (state.records[id]?.at || 0) >= 0 &&
          Date.now() - (state.records[id]?.at || 0) < 300_000)
      )
        continue;
      checked++;
      await readTarget(
        { type: "section", id, primary: "other" },
        state.records[id]?.state === "empty",
        { background: true },
      ).catch(() => {});
    }
    if (scope === session?.cacheScope)
      saveView(scope, "other-availability-v1", {
        records: state.records,
        cursor: state.cursor,
      }).catch(() => {});
  } finally {
    availabilityBusy = false;
    clearTimeout(availabilityTimer);
    availabilityTimer = setTimeout(() => warmOther().catch(() => {}), 300_000);
  }
}
let backgroundTimer;
let personalRefreshTimer;
const neighborSnapshots = new Set();
const sectionKey = (target) =>
  target.type +
  ":" +
  target.id +
  (target.classId ? ":class:" + target.classId : "") +
  (target.week ? ":week:" + target.week : "") +
  (target.date ? ":" + target.date : "");
function readTarget(target, refresh = false, { background = false } = {}) {
  const scope = session.cacheScope;
  const query = new URLSearchParams();
  if (refresh) query.set("refresh", "1");
  if (target.date) query.set("date", target.date);
  if (target.classId) query.set("classId", target.classId);
  const path =
    "/api/" +
    (target.type === "section" ? "sections/" : "resources/") +
    encodeURIComponent(target.id) +
    (query.size ? "?" + query : "");
  const key = scope + "|" + path;
  if (reads.has(key)) return reads.get(key);
  const task = api(path, { background })
    .then((result) => {
      if (session?.authenticated && session.cacheScope === scope) {
        memory.put(target, result, false);
        saveView(scope, sectionKey(target), result).catch(() => {});
        noteOther(scope, target, result);
      }
      return result;
    })
    .catch((error) => {
      noteOther(scope, target, null, true);
      throw error;
    })
    .finally(() => {
      if (reads.get(key) === task) reads.delete(key);
    });
  reads.set(key, task);
  return task;
}
function pendingView(target) {
  // Keep the visible pane interactive until the requested destination is ready.
  // Navigation versions still reject late replies.
  if (
    wide.matches &&
    lastResult &&
    current &&
    primaryFor(target) === "other" &&
    primaryFor(current) === "other"
  )
    return;
  closeChoice();
  positionPeriods(null);
  panes.clear();
  saveHistoryPosition();
  stashView();
  closeLessonPanel();
  lastResult = null;
  pinDiaryDates(null);
  document.documentElement.classList.remove("diary-screen", "chat-screen");
  $("app-header").hidden = false;
  $("view-title").textContent = labels[target.id] || "Завантаження";
  headerTools.append(refreshButton);
  $("main-content").prepend(syncStatus);
  syncStatus.hidden = true;
  bellButton.hidden = true;
  const node = el("div", undefined, "empty-state");
  node.dataset.loadingPrimary = primaryFor(target);
  node.setAttribute("role", "status");
  node.setAttribute("aria-busy", "true");
  node.textContent = "Завантаження…";
  $("view").replaceChildren(node);
}
function updatePersonalInBackground() {
  if (!session?.authenticated || offline) return;
  clearTimeout(personalRefreshTimer);
  const scope = session.cacheScope;
  personalRefreshTimer = setTimeout(() => {
    if (
      !session?.authenticated ||
      session.cacheScope !== scope ||
      document.hidden ||
      offline
    )
      return;
    if (pendingTabIntent || refreshButton.disabled) {
      updatePersonalInBackground();
      return;
    }
    loadPersonal(api, scope, { background: true })
      .then((state) => {
        if (session?.authenticated && session.cacheScope === scope)
          flushHomework(api, scope).catch(showError);
        if (
          !session?.authenticated ||
          session.cacheScope !== scope ||
          lastResult?.value.kind !== "daybook" ||
          hasDraft($("view"))
        )
          return;
        const value = mergePersonal(lastResult.value, state);
        if (value === lastResult.value) return;
        const result = { ...lastResult, value };
        memory.put(current, result, false);
        display(result, { scroll: pageOffset() });
      })
      .catch(() => {
        if (
          session?.authenticated &&
          session.cacheScope === scope &&
          lastResult?.value.kind === "daybook" &&
          !$("notice").textContent
        )
          message(
            "Власні записи тимчасово не синхронізовано. Спробуй оновити щоденник.",
          );
      });
  }, 350);
}
function warmNeighborSnapshots(result) {
  const scope = session.cacheScope;
  const model = result.value,
    context = weekContext(model),
    week = modelWeek(model);
  const key = scope + context + week;
  if (neighborSnapshots.has(key)) return;
  neighborSnapshots.add(key);
  if (neighborSnapshots.size > 16)
    neighborSnapshots.delete(neighborSnapshots.values().next().value);
  const at = model.weeks.findIndex((w) => w.date === week);
  for (const neighbor of [model.weeks[at - 1], model.weeks[at + 1]]) {
    if (
      !neighbor?.date ||
      neighbor.otherPeriod ||
      diaryWeeks.get(context, neighbor.date)
    )
      continue;
    getView(scope, diaryWeekKey(context, neighbor.date))
      .then((saved) => {
        if (
          session?.cacheScope !== scope ||
          !session.authenticated ||
          !saved?.value ||
          modelWeek(saved.value) !== neighbor.date ||
          weekContext(saved.value) !== context
        )
          return;
        diaryWeeks.remember(context, neighbor.date, saved);
      })
      .catch(() => {});
  }
}
function warmSections(scope) {
  // Two common roots only, one at a time, once per document. No messages,
  // files, arbitrary resource handles or whole-year crawl.
  let index = 0;
  const next = async () => {
    if (
      !session?.authenticated ||
      session.cacheScope !== scope ||
      offline ||
      !navigator.onLine ||
      document.hidden ||
      navigator.connection?.saveData
    )
      return;
    if (pendingTabIntent || refreshButton.disabled) {
      backgroundTimer = setTimeout(next, 1000);
      return;
    }
    const id = ["diary", "profile"][index++];
    if (!id) return;
    const target = rootTarget(id);
    if (!memory.get(target)) {
      const result = await readTarget(target, false, {
        background: true,
      }).catch(() => null);
      // The subjects overview is small and has no network/mount side effects.
      // Profile avatars and detail pages are deliberately not prepared offscreen.
      if (
        result?.value.kind === "performance" &&
        session?.cacheScope === scope &&
        !pendingTabIntent &&
        primaryFor(current || {}) !== id
      ) {
        const node = renderMobile(result.value, actions, {
          session,
          accountClass,
        });
        memory.remember(target, node, result, 0);
      }
    }
    backgroundTimer = setTimeout(next, 500);
  };
  backgroundTimer = setTimeout(next, 1200);
}
let settingsAccount;
function accountSettings() {
  const scope = session.cacheScope;
  if (settingsAccount?.scope === scope) return settingsAccount;
  const account = { scope };
  settingsAccount = account;
  const active = () =>
    settingsAccount === account &&
    session?.authenticated &&
    session.cacheScope === scope;
  account.calendar = settingsChannel({
    active,
    read: () => api("/api/settings", { background: true }),
    write: (changes) =>
      api("/api/settings", {
        method: "POST",
        data: { action: "preferences", ...changes },
      }),
    values: (state) => ({
      showWeekends: state.showWeekends === true,
      markHomework: state.markHomework !== false,
      showNextHomework: state.showNextHomework !== false,
    }),
    persist: (value) => savePreferences(scope, value).catch(() => {}),
    apply: applyPreferences,
  });
  account.push = settingsChannel({
    active,
    read: () => api("/api/push/status", { background: true }),
    // "enabled" is the server binding. Pausing notifications only changes
    // categories, so resuming never needs another permission prompt.
    write: (_, { enabled, ...categories }) =>
      api("/api/push/preferences", { method: "POST", data: { categories } }),
    values: (state) => ({ ...state.categories, enabled: state.enabled }),
    showLastKnown: true,
    persist: (value) => savePushPreferences(scope, value).catch(() => {}),
  });
  return account;
}
function mountAccountSettings(node) {
  if (node.dataset.settings === "settings-push")
    mountPushSettings(node, api, accountSettings().push).catch(showError);
  else
    mountSettings(node, api, {
      calendar: accountSettings().calendar,
      onLogout: logout,
    }).catch(showError);
}
function applyPreferences(next) {
  const weekendsChanged = preferences.showWeekends !== next.showWeekends;
  const changed =
    weekendsChanged ||
    (preferences.showNextHomework !== false) !== next.showNextHomework;
  const marksChanged =
    (preferences.markHomework !== false) !== next.markHomework;
  preferences = next;
  if (marksChanged) refreshHomeworkUI(document, actions);
  if (!changed) return;
  for (const [key, entry] of memory.views)
    if (entry.result.value.kind === "daybook") memory.views.delete(key);
  attachmentFiles.planDays([]);
  if (weekendsChanged && !next.showWeekends) {
    const remembered = memory.tabs.get("daybook");
    if (
      remembered?.day &&
      [0, 6].includes(new Date(remembered.day + "T12:00:00Z").getUTCDay())
    )
      delete remembered.day;
  }
  if (
    lastResult?.value.kind === "daybook" &&
    !pendingTabIntent &&
    $("view").firstElementChild?.matches(".daybook-view")
  ) {
    if (weekendsChanged) display(lastResult, { scroll: pageOffset() });
    else {
      updateDaybook(
        $("view").firstElementChild,
        lastResult.value,
        actions,
        current.day,
      );
      scheduleAttachments();
    }
  }
}
async function syncPreferences() {
  if (session?.authenticated && navigator.onLine)
    await accountSettings().calendar.refresh();
}
const memory = new ViewMemory();
const diaryWeeks = new DiaryWeeks();
const sectionHeader = $("app-header");
// A long title can wrap after rotation, text zoom or a local view change.
// Reserve its height before restoring history, then only on actual resizes.
function reserveHeader(height) {
  if (!height) return;
  const style = document.documentElement.style;
  const value = height + "px";
  if (style.getPropertyValue("--section-height") !== value)
    style.setProperty("--section-height", value);
}
new ResizeObserver(([entry]) =>
  reserveHeader(
    entry.borderBoxSize?.[0]?.blockSize ?? sectionHeader.offsetHeight,
  ),
).observe(sectionHeader, { box: "border-box" });
const headerTools = document.querySelector(".header-actions");
const syncStatus = $("sync-status");
const refreshButton = $("refresh");
const bellButton = el("button", undefined, "icon-button");
bellButton.type = "button";
bellButton.dataset.read = "true";
bellButton.setAttribute("aria-label", "Сповіщення School Today");
bellButton.append(icon("bell"));
bellButton.hidden = true;
bellButton.addEventListener("click", () => actions.section("notifications"));
headerTools.append(bellButton);
refreshButton.dataset.read = "true";
const lessonSheet = $("lesson-sheet");
// Use viewport space, including Split View, rather than a tablet user agent.
const panes = workspacePanels();
const dockedLesson = () =>
  lessonSheet.open && lessonSheet.hasAttribute("data-docked");
// Move the same controls, keeping one form and one selection per page.
let hostedPeriods;
function positionPeriods(screen) {
  const host =
    wide.matches && screen?.periodFilters?.childElementCount ? screen : null;
  if (host === hostedPeriods) return;
  closeChoice();
  if (hostedPeriods) {
    const controls = hostedPeriods.periodFilters;
    controls
      .querySelectorAll(".choice-trigger")
      .forEach((n) => n.classList.remove("glass-control"));
    hostedPeriods.prepend(controls);
  }
  hostedPeriods = host;
  if (host) {
    host.periodFilters
      .querySelectorAll(".choice-trigger")
      .forEach((n) => n.classList.add("glass-control"));
    sectionHeader.insertBefore(host.periodFilters, headerTools);
  }
}
function syncWorkspaceWidth() {
  document.documentElement.classList.toggle("wide-workspace", wide.matches);
  const screen = $("view").firstElementChild;
  if (current && screen && lastResult) {
    updateBack();
    positionPeriods(screen);
    if (
      wide.matches &&
      ["settings", "other"].includes(current.id) &&
      tabletStart(current, session.sections, actions) !== current
    ) {
      navigate(current, { back: true }).catch(showError);
      return;
    }
    if (screen.matches(".performance-view"))
      $("view-title").textContent = wide.matches
        ? labels.diary
        : current.subject === "statistics"
          ? "Загальна статистика"
          : lastResult.value.subjects.find((s) => s.key === current.subject)
              ?.name || labels.diary;
    const course = screen.matches(".course-browser")
      ? screen
      : screen.querySelector(".course-browser");
    course?.restoreLocalView?.(current.localView);
    const chat = screen.matches(".messenger")
      ? screen
      : screen.querySelector(".messenger");
    if (wide.matches) {
      screen.mountWide?.();
      if (chat && chat !== screen) chat.mountWide?.();
    }
    panes.mount(current, lastResult.value, screen, actions, session.sections);
    if (chat) actions.messengerView(chat);
    if (screen.matches(".daybook-view")) {
      pinDiaryDates(screen);
      layoutDaybook(screen);
    }
  } else panes.clear();
  if (
    !lessonSheet.open ||
    wide.matches === dockedLesson() ||
    lessonMotion.closing
  )
    return;
  // A modal and a non-modal dialog cannot change modality in place. Reuse
  // the content and its attachment nodes, including their scroll position.
  if (document.querySelector("dialog[open]:not(#lesson-sheet)")) return;
  const offset = $("lesson-content").scrollTop;
  const focus = document.activeElement;
  if (dockedLesson()) panelScroll = pageOffset();
  lessonSheet.close();
  presentLesson(true);
  if (wide.matches) restorePage(panelScroll);
  $("lesson-content").scrollTop = offset;
  if (lessonSheet.contains(focus)) focus.focus({ preventScroll: true });
}
wide.addEventListener("change", syncWorkspaceWidth);
document.addEventListener(
  "close",
  () => {
    if (lessonSheet.open && wide.matches !== dockedLesson())
      syncWorkspaceWidth();
  },
  true,
);
document.documentElement.classList.toggle("wide-workspace", wide.matches);
function presentLesson(resizing = false) {
  const travel = splitDiary(wide.matches, resizing);
  lessonSheet.toggleAttribute("data-docked", wide.matches);
  document.documentElement.classList.toggle("sheet-open", !wide.matches);
  document.documentElement.style.setProperty(
    "--locked-top",
    -panelScroll + "px",
  );
  lessonMotion.open({ docked: wide.matches, resizing, travel });
}
const readingPosition = () =>
  lessonSheet.open && !dockedLesson() ? panelScroll : pageOffset();
let panelKey;
let lessonDismissal = null;
let panelScroll = 0;
const rootTarget = (id) => ({
  type: ["other", "laboratory"].includes(id) ? "local" : "section",
  id,
  primary: id === "laboratory" ? "profile" : id,
});
function stashView() {
  if (!current || !lastResult || !$("view").firstElementChild) return;
  memory.remember(
    current,
    $("view").firstElementChild,
    lastResult,
    readingPosition(),
  );
  if (current.fromLesson) return;
  const target = { ...current };
  delete target.lesson;
  delete target.lessonOffset;
  memory.tabs.set(primaryFor(current), target);
}
function offlineControls(root, disabled) {
  if (root === $("view") && hostedPeriods)
    offlineControls(hostedPeriods.periodFilters, disabled);
  for (const b of root.querySelectorAll("button,input,select,textarea")) {
    if (b.dataset.offlineDisabled === "true" && !disabled) {
      b.disabled = false;
      delete b.dataset.offlineDisabled;
    }
    if (disabled && !b.disabled && b.dataset.read !== "true") {
      b.disabled = true;
      b.dataset.offlineDisabled = "true";
    }
  }
}
const lessonMotion = createLessonSheet(
  lessonSheet,
  () => {
    attachmentFiles.closeDetail();
    document.documentElement.classList.remove("sheet-open");
    if (!lessonSheet.hasAttribute("data-docked")) restorePage(panelScroll);
    if (lessonSheet.hasAttribute("data-docked")) splitDiary(false);
    lessonSheet.removeAttribute("data-docked");
    $("view")
      .querySelector(".lesson-tap[aria-current]")
      ?.removeAttribute("aria-current");
    $("lesson-content").replaceChildren();
    panelKey = null;
  },
  { onDismiss: (gesture) => actions.closeLesson({ drag: gesture }) },
);
function closeLessonPanel(options) {
  return lessonMotion.close(options);
}
function focusLessonTrigger(key) {
  $("view")
    .querySelector(`.lesson-tap[data-lesson-key="${CSS.escape(key)}"]`)
    ?.focus({ preventScroll: true });
}
function openLessonPanel(lesson) {
  if (panelKey === lesson.key && lessonSheet.open) return;
  $("lesson-title").textContent = lesson.subject;
  $("lesson-content").replaceChildren(
    renderLesson(lesson, actions, {
      detail: true,
      date: current.day,
      legacyHomework:
        lastResult?.value.kind === "daybook" &&
        legacyHomework(lastResult.value),
    }),
  );
  offlineControls($("lesson-content"), offline);
  if (!lessonSheet.open) {
    panelScroll = pageOffset();
    presentLesson();
  }
  $("view")
    .querySelector(".lesson-tap[aria-current]")
    ?.removeAttribute("aria-current");
  $("view")
    .querySelector(`.lesson-tap[data-lesson-key="${CSS.escape(lesson.key)}"]`)
    ?.setAttribute("aria-current", "true");
  attachmentFiles.mount($("lesson-content"), { detail: true });
  panelKey = lesson.key;
  $("lesson-content").scrollTop = current.lessonOffset || 0;
}
const message = (value) => {
  const guest = !$("login").hidden;
  $("notice").textContent = guest ? "" : value || "";
  $("login-notice").textContent = guest ? value || "" : "";
};
const errors = {
  "source-session-verification-unavailable":
    "Не вдалося перевірити сеанс School Today. Дані входу збережено; спробуй ще раз трохи пізніше.",
  "source-account-changed":
    "School Today повернув інший акаунт. Для безпеки потрібен новий вхід.",
  "source-authentication-response-unexpected":
    "School Today повернув неочікувану сторінку авторизації. Спробуй ще раз пізніше.",
  "source-report-response-unexpected":
    "School Today не повернув очікуваних даних для формування звіту. Спробуй оновити розділ.",
  "source-report-failed":
    "School Today не зміг сформувати документ. Спробуй пізніше або перевір доступність звіту в оригінальному сервісі.",
  "source-report-year-unexpected":
    "School Today повернув інший навчальний рік. Запитаний табель не показано; спробуй оновити розділ.",
  "timetable-access-restricted":
    "School Today обмежує доступ до цього розкладу для твого акаунта.",
  "calendar-class-selector-unresolved":
    "School Today не надав доступного класу для календаря.",
  "calendar-class-not-offered":
    "Цей клас зараз недоступний у календарі твого акаунта.",
  "source-document-format-unexpected":
    "School Today повернув неочікуваний формат сторінки. Спробуй оновити розділ.",
  "source-json-format-unexpected":
    "Не вдалося прочитати дані School Today. Спробуй оновити розділ.",
  "unclassified-source-route":
    "Цей перехід поки не підтримується у SchoolToday+. Він може бути доступний в оригінальному School Today.",
  "unsupported-write-operation":
    "Ця дія поки доступна лише в оригінальному School Today.",
  "source-form-outdated":
    "Форму оновлено на сервері. Відкрий її знову перед надсиланням.",
  "other-message-sender-not-allowed":
    "Відправник цієї розмови не відповідає твоєму акаунту.",
  "attachment-link-expired":
    "Посилання на вкладення застаріло. Онови розділ із School Today.",
  "session-expired": "Сесія School Today завершилася. Увійди знову.",
  "school-session-required": "Потрібен вхід до School Today.",
  "personal-login-required":
    "Для синхронізації позначок ДЗ вийди зі SchoolToday+ й увійди знову.",
  "personal-unavailable":
    "Позначки виконаного ДЗ доступні у хмарній версії SchoolToday+.",
  "personal-storage-limit":
    "Досягнуто ліміту особистих записів. Синхронізуй відкладені зміни або видали непотрібні власні записи.",
  "local-session-required": "Локальна сесія відсутня. Онови сторінку.",
  "vtoday-access-blocked":
    "Доступ цього акаунта до SchoolToday+ заблоковано. До School Today можна входити окремо.",
  "admin-reauthentication-required":
    "Для підтвердження e-mail вийди з SchoolToday+ й увійди знову.",
  "required-upload-missing":
    "Вибери потрібний файл перед підготовкою операції.",
  offline: "Немає з’єднання. Для цього розділу ще немає збережених даних.",
  "access-denied": "School Today не дозволив доступ до цього джерела.",
  "section-not-in-account-menu": "Цей розділ відсутній у меню твого акаунта.",
  "captcha-manual-step-required":
    "School Today вимагає CAPTCHA. Автоматичний вхід зупинено.",
  "upstream-network-unavailable": "School Today тимчасово недоступний.",
  "confirmation-expired": "Підтвердження застаріло. Підготуй дію знову.",
  "messages-schema-unexpected":
    "Не вдалося прочитати розмови School Today. Спробуй оновити.",
  "action-result-unknown":
    "Не вдалося перевірити результат. Онови дані перед повторною дією.",
  "csrf-validation-failed": "Сторінка застаріла. Онови її перед входом.",
  "already-authenticated":
    "У цьому браузері вже виконано вхід. Для зміни акаунта спочатку вийди.",
  "own-pupil-selection-unresolved":
    "Не вдалося визначити власного учня. Ця версія підтримує перевірений формат учнівського кабінету.",
  "cloud-rate-limited":
    "Забагато спроб або запитів. Зачекай і спробуй пізніше.",
  "cloud-state-unavailable":
    "Сервер тимчасово недоступний. Спробуй ще раз пізніше.",
  "source-week-unexpected":
    "School Today повернув інший тиждень або період. Онови щоденник перед повторною спробою.",
};
let writesInFlight = 0;
export function canReloadShell() {
  if (
    writesInFlight ||
    historyJump ||
    buttonBack ||
    suspendedPage ||
    performance.now() < shellReloadAfter ||
    hasDraft(document) ||
    document.querySelector("dialog[open]")
  )
    return false;
  if (
    document.activeElement?.matches?.("input,textarea,[contenteditable=true]")
  )
    return false;
  return ![...document.querySelectorAll("input,textarea")].some(
    (f) =>
      f.getClientRects().length &&
      f.type !== "search" &&
      !["hidden", "checkbox", "radio", "file"].includes(f.type) &&
      f.value !== f.defaultValue,
  );
}
export function shellUpdateNotice(text) {
  message(text);
}
async function api(path, options = {}) {
  const write = (options.method || "GET") !== "GET";
  if (write) writesInFlight++;
  try {
    return await performApi(path, options);
  } finally {
    if (write) writesInFlight--;
  }
}
async function performApi(
  path,
  {
    method = "GET",
    data,
    form,
    binary = false,
    localRetry = false,
    background = false,
    signal,
  } = {},
) {
  const requestScope = session?.cacheScope;
  const requestToken = clientToken;
  const headers = { "X-vToday-Session": clientToken || "" };
  if (
    [
      "/api/session",
      "/api/auth/login",
      "/api/activity",
      "/api/settings",
    ].includes(path)
  ) {
    const standalone =
      navigator.standalone === true ||
      matchMedia("(display-mode: standalone), (display-mode: minimal-ui)")
        .matches;
    const tablet =
      navigator.platform === "iPad" ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    headers["X-vToday-Display"] =
      (standalone ? "pwa" : "browser") + (tablet ? "-ipad" : "");
  }
  if (background) headers["X-vToday-Priority"] = "background";
  if (method !== "GET") headers["X-CSRF-Token"] = csrf || "";
  let body;
  if (form) body = form;
  else if (data !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(data);
  }
  let r;
  try {
    r = await fetch(path, {
      method,
      headers,
      body,
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch {
    throw { code: "offline", network: true };
  }
  if (!r.ok) {
    let e;
    try {
      e = await r.json();
    } catch {
      e = { code: "request-failed" };
    }
    if (
      e.code === "local-session-required" &&
      !localRetry &&
      ["/api/auth/prepare", "/api/auth/login"].includes(path)
    ) {
      const page = await fetch("/", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const doc = new DOMParser().parseFromString(
        await page.text(),
        "text/html",
      );
      const fresh = JSON.parse(doc.getElementById("bootstrap").textContent);
      clientToken = fresh.clientToken;
      csrf = fresh.csrf;
      sessionStorage.setItem("vtodayClient", clientToken);
      return api(path, { method, data, form, binary, localRetry: true });
    }
    if (
      (r.status === 401 || e.code === "vtoday-access-blocked") &&
      path !== "/api/session" &&
      session?.authenticated &&
      session.cacheScope === requestScope &&
      clientToken === requestToken
    ) {
      session.authenticated = false;
      await showSession();
    }
    throw { ...e, status: r.status };
  }
  if (binary) return r.blob();
  const result = await r.json();
  if (result.clientToken) {
    clientToken = result.clientToken;
    csrf = result.csrf;
    sessionStorage.setItem("vtodayClient", clientToken);
  }
  return result;
}
function showError(e) {
  const loading = $("view").querySelector("[data-loading-primary]");
  if (loading) {
    loading.setAttribute("aria-busy", "false");
    loading.textContent =
      "Не вдалося завантажити розділ. Спробуй відкрити його ще раз.";
  }
  message(
    errors[e.code] || "Не вдалося виконати запит: " + (e.code || "unknown"),
  );
}
function restorePrivacyTransition() {
  try {
    if (sessionStorage.getItem("vtoday-privacy-return")) {
      sessionStorage.removeItem("vtoday-privacy-return");
      $("login").classList.add("login-from-privacy");
    }
  } catch {}
}
async function showSession({ manualLogin = false } = {}) {
  if (!session.authenticated || authenticatedScope !== session.cacheScope) {
    closeChoice();
    positionPeriods(null);
    panes.clear();
    document.getElementById("onboarding")?.close();
  }
  if (!session.authenticated) clearLaboratoryReads(session);
  document.documentElement.classList.remove("chat-screen");
  clearTimeout(backgroundTimer);
  clearTimeout(personalRefreshTimer);
  if (!session.authenticated) activitySession(api, null);
  csrf = session.csrf;
  offline = false;
  const arriving = session.authenticated && !$("login").hidden;
  const login = $("login");
  login.hidden = session.authenticated;
  window.vTodayAppearance?.syncChrome?.();
  if (session.authenticated) login.classList.remove("login-from-privacy");
  else restorePrivacyTransition();
  document.querySelector(".skip-link").href = session.authenticated
    ? "#view"
    : "#login-title";
  if (arriving) message("");
  $("workspace").hidden = !session.authenticated;
  $("app-header").hidden = !session.authenticated;
  if (!session.authenticated) {
    pinDiaryDates(null);
    authenticatedScope = null;
    settingsAccount = null;
    pendingTabIntent = null;
    lastResult = null;
    accountClass = "";
    reads.clear();
    syncPushAccount().catch(() => {});
    preferences = { showWeekends: false };
    resetPersonal();
    attachmentFiles.clear();
    diaryTemplate = null;
    await clearOffline().catch(() => {});
    closeLessonPanel();
    document.documentElement.classList.remove("diary-screen");
    clearLaboratoryReads(session);
    memory.clear();
    diaryWeeks.clear();
    headerTools.append(refreshButton);
    $("main-content").prepend(syncStatus);
    $("confirmation").close();
    pendingConfirmation?.finish?.({ outcome: "cancelled" });
    pendingConfirmation = null;
    $("confirmation-fields").replaceChildren();
    $("confirmation-notice").textContent = "";
    navigationVersion++;
    current = null;
    visibleEntry = null;
    $("view").replaceChildren();
    if (!session.form)
      session = await api("/api/auth/prepare", { method: "POST", data: {} });
    csrf = session.csrf;
    $("login-fields").replaceChildren();
    $("login-form").hidden = !!session.form?.captcha;
    $("login-form").querySelector('[type="submit"]').disabled =
      !session.form?.fields?.length;
    if (session.form?.captcha) {
      message("School Today вимагає CAPTCHA. Автоматичний вхід зупинено.");
      return;
    }
    if (session.form?.rejected)
      message(
        "School Today повернув відмову або наступний крок. Перевір введені дані.",
      );
    for (const f of session.form?.fields || []) {
      const password = f.type === "password";
      const field = el("div", undefined, "login-field");
      const label = el(
        "label",
        f.name === "Email"
          ? "E-mail"
          : f.name === "Password"
            ? "Пароль"
            : "Код підтвердження",
      );
      const input = el("input");
      input.id = "login-field-" + $("login-fields").childElementCount;
      label.htmlFor = input.id;
      input.name = f.name;
      input.placeholder =
        f.name === "Email" ? "Електронна пошта" : label.textContent;
      input.type = f.type;
      input.required = true;
      input.autocomplete = password
        ? "current-password"
        : f.type === "email"
          ? "username"
          : "one-time-code";
      if (f.type === "email") {
        input.inputMode = "email";
        input.autocapitalize = "none";
      }
      const control = el("div", undefined, "login-control");
      control.append(
        icon(
          password ? "lock" : f.name === "Email" ? "loginMail" : "loginCode",
        ),
        input,
      );
      if (password) {
        const reveal = button(
          "",
          () => {
            const visible = input.type === "password";
            input.type = visible ? "text" : "password";
            reveal.setAttribute("aria-pressed", String(visible));
            reveal.replaceChildren(icon(visible ? "loginEyeOff" : "loginEye"));
          },
          "login-reveal",
        );
        reveal.addEventListener("pointerdown", (event) => {
          if (document.activeElement === input) event.preventDefault();
        });
        reveal.setAttribute("aria-label", "Показати пароль");
        reveal.setAttribute("aria-pressed", "false");
        reveal.append(icon("loginEye"));
        control.append(reveal);
      }
      field.append(label, control);
      $("login-fields").append(field);
    }
  } else {
    if (authenticatedScope !== session.cacheScope) {
      settingsAccount = null;
      resetPersonal();
      attachmentFiles.clear();
      diaryTemplate = null;
      lastResult = null;
      accountClass = "";
      preferences = { showWeekends: false };
      current = null;
      visibleEntry = null;
      authenticatedScope = session.cacheScope;
      clearLaboratoryReads(session);
      memory.clear();
      diaryWeeks.clear();
      neighborSnapshots.clear();
      reads.clear();
      nav(session.sections);
      const scope = session.cacheScope;
      const storedScope = await offlineScope().catch(() => null);
      if (!session.authenticated || session.cacheScope !== scope) return;
      if (storedScope && storedScope !== scope) await clearOffline();
      const [savedPreferences, savedDiary, savedPush] = await Promise.all([
        getPreferences(scope).catch(() => ({ showWeekends: false })),
        getView(scope, "section:daybook").catch(() => null),
        getPushPreferences(scope).catch(() => null),
        primePersonal(scope),
      ]);
      if (!session.authenticated || session.cacheScope !== scope) return;
      accountSettings().push.preview(savedPush);
      preferences = savedPreferences;
      if (savedDiary?.value.kind === "daybook")
        diaryTemplate = savedDiary.value;
    }
    nav(session.sections);
    if (arriving && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const view = $("workspace");
      view.classList.add("login-arrival");
      function clearArrival(event) {
        if (event.target !== view) return;
        view.classList.remove("login-arrival");
        view.removeEventListener("animationend", clearArrival);
      }
      view.addEventListener("animationend", clearArrival);
    }
    if (session.firstLogin) {
      delete session.firstLogin;
      window.vTodayAppearance?.initializeFirstLogin?.();
    }
    if (manualLogin) openOnboarding();
    if (!current && !pendingTabIntent) await navigateLaunch();
    if (pendingPush) await consumePushLaunch();
    const scope = session.cacheScope;
    const startBackground = async () => {
      if (!session?.authenticated || session.cacheScope !== scope) return;
      if (pendingTabIntent || refreshButton.disabled) {
        backgroundTimer = setTimeout(startBackground, 250);
        return;
      }
      activitySession(api, scope);
      syncPushAccount(accountSettings().push).catch(() => {});
      flushHomework(api, scope).catch(showError);
      await syncPreferences();
      if (session?.authenticated && session.cacheScope === scope)
        warmSections(scope);
    };
    backgroundTimer = setTimeout(startBackground, 750);
  }
}
async function navigateLaunch() {
  // A URL fragment is an explicit root link, never an IndexedDB route restore.
  // Push resolution below remains authoritative, including its exact date/grade.
  const hash = launchHash;
  if (["laboratory", "profile/laboratory"].includes(hash)) {
    const target = appEntry()?.target;
    await navigate(rootTarget("profile"), { reset: true });
    return navigate(
      target?.id === "laboratory" ? target : rootTarget("laboratory"),
    );
  }
  const id = ["daybook", "diary", "other", "profile"].includes(hash)
    ? hash
    : "daybook";
  return navigate(rootTarget(id), {
    reset: true,
    launchDay:
      id === "daybook"
        ? launchDay(todayISO(), preferences.showWeekends)
        : undefined,
  });
}
function nav(sections) {
  sections = sections.filter((s) => s.id !== "laboratory");
  session.sections = sections;
  const selecting =
    pendingTabIntent &&
    (pendingTabIntent.version === undefined ||
      pendingTabIntent.version === navigationVersion);
  const selected = selecting
    ? pendingTabIntent.primary
    : primaryFor(current || { id: "daybook" });
  $("navigation").dataset.style = navigationStyle();
  const existing = $("navigation").querySelector(".bottom-nav");
  if (existing) {
    updateBottomNav(existing, sections, selected);
    return;
  }
  $("navigation").replaceChildren(bottomNav(sections, actions, selected));
}
async function navigate(
  target,
  {
    refresh = false,
    initialScroll,
    back = false,
    reset = false,
    returnEntry,
    quiet = false,
    direction = 0,
    gradeLink,
    launchDay: launchDate,
  } = {},
) {
  const requested = target;
  if (!returnEntry && !target.menuOnly)
    target = tabletStart(target, session.sections, actions);
  const laboratoryRoot = $("view").querySelector(".lab-workspace");
  if (
    laboratoryRoot?.beforeLeave &&
    (!quiet || returnEntry) &&
    !(await laboratoryRoot.beforeLeave())
  ) {
    if (returnEntry && visibleEntry)
      await moveHistory(visibleEntry.depth - returnEntry.depth);
    return;
  }
  if (target.id === "laboratory")
    target = session?.authenticated
      ? { ...target, type: "local", primary: "profile" }
      : rootTarget("profile");
  if (
    target.type === "diary-week" &&
    !target.lesson &&
    (!returnEntry ||
      !(memory.peek(target) || memory.views.has(routeKey(target))))
  )
    return openDiaryWeek(target, {
      refresh,
      reset,
      returnEntry,
      quiet,
      direction,
    });
  diaryWeeks.cancelQueued();
  const version = ++navigationVersion;
  if (!quiet) message("");
  $("refresh").disabled = true;
  let key =
    target.type +
    ":" +
    target.id +
    (target.classId ? ":class:" + target.classId : "");
  if (target.week) key += ":week:" + target.week;
  let result;
  let revalidate = false;
  let fromSnapshot = false;
  let scope = session.cacheScope;
  try {
    if (
      !session.authenticated &&
      navigator.onLine &&
      !validatingSession &&
      target.type !== "local"
    ) {
      const recovered = await api("/api/session");
      if (version !== navigationVersion) return;
      if (!recovered.authenticated) {
        session = recovered;
        await showSession();
        return;
      }
      if (session.cacheScope !== recovered.cacheScope) {
        clearLaboratoryReads(session);
        memory.clear();
        diaryWeeks.clear();
        current = null;
        visibleEntry = null;
        target = rootTarget("daybook");
        key = "section:daybook";
      }
      session = recovered;
      csrf = recovered.csrf;
      authenticatedScope = recovered.cacheScope;
      scope = recovered.cacheScope;
    }
    const savedView = returnEntry && memory.views.get(routeKey(target));
    const cachedWeek =
      target.type === "diary-week" &&
      diaryWeeks.get(target.context, target.week);
    let remembered =
      !refresh &&
      (memory.peek(target) ||
        (savedView && { result: savedView.result, offline }) ||
        (cachedWeek && { result: cachedWeek, offline }));
    revalidate =
      !returnEntry &&
      !["local", "personal-week"].includes(target.type) &&
      !!remembered &&
      (!memory.get(target) || remembered.offline);
    const draft = !refresh && memory.views.get(routeKey(target));
    if (!remembered && draft && hasDraft(draft.node)) {
      remembered = { result: draft.result, offline: !navigator.onLine };
      if (navigator.onLine)
        message(
          "Чернетку збережено. Оновлення розділу замінить її даними School Today.",
        );
    }
    if (
      !remembered &&
      !refresh &&
      target.type !== "local" &&
      target.type !== "personal-week"
    ) {
      if (!quiet) pendingView(target);
      const saved = await getView(session.cacheScope, sectionKey(target)).catch(
        () => null,
      );
      if (version !== navigationVersion || session.cacheScope !== scope) return;
      const legacyProfile =
        target.type === "section" &&
        target.id === "profile" &&
        saved?.value?.profileSchema !== 3;
      const legacyWall =
        ((target.type === "section" && target.id === "wall") ||
          saved?.value?.section === "wall") &&
        saved?.value?.wallSchema !== 5;
      const legacyEbooks =
        target.type === "section" &&
        target.id === "ebooks" &&
        saved?.value?.kind !== "ebooks";
      const brokenMessengerSnapshot =
        navigator.onLine &&
        target.type === "section" &&
        target.id === "messages" &&
        !(saved?.value?.messengerVersion >= 3) &&
        !saved?.value?.conversations?.length;
      if (
        saved?.value &&
        !legacyProfile &&
        !legacyWall &&
        !legacyEbooks &&
        !brokenMessengerSnapshot
      ) {
        remembered = { result: saved, offline: !navigator.onLine };
        const age = Date.now() - Date.parse(saved.updatedAt);
        revalidate =
          saved.stale || !Number.isFinite(age) || age < 0 || age >= memory.ttl;
        if (saved.value.kind === "daybook" && saved.value.homeworkSchema !== 2)
          revalidate = true;
        if (
          saved.value.kind === "messages" &&
          saved.value.messengerVersion !== 4
        )
          revalidate = true;
        // Upgrade only legacy secondary section snapshots in the background.
        // Diary caches, session identity and immediately visible content stay intact.
        if (
          target.type === "section" &&
          [
            "tasks",
            "lessons",
            "courses",
            "library",
            "my-library",
            "news",
            "polls",
            "timesheet",
            "evaluation",
            "points",
            "meals",
            "wall",
          ].includes(target.id) &&
          saved.value.kind === "document"
        )
          revalidate = true;
        memory.put(target, saved, !navigator.onLine, { fresh: !revalidate });
      }
    }
    if (remembered) {
      fromSnapshot = true;
      result = remembered.result;
      offline = !navigator.onLine || !session.authenticated;
    } else if (target.type === "personal-week") {
      result = {
        value: personalWeekModel(
          diaryTemplate || { weeks: [], filters: [] },
          target.week,
        ),
        updatedAt: new Date().toISOString(),
      };
    } else if (target.type === "local") {
      result = { value: { kind: target.id, title: labels[target.id] } };
      memory.put(target, result, offline);
    } else {
      if (!quiet && !remembered) pendingView(target);
      result = await readTarget(target, refresh);
      if (version !== navigationVersion) return;
      offline = false;
    }
  } catch (e) {
    if (version !== navigationVersion) return;
    if (requested.id === "other" && requested !== target) {
      // The catalog must still be usable if the default page is unavailable.
      return navigate(
        { ...requested, menuOnly: true },
        { back, reset, direction },
      );
    }
    if (!e.network) throw e;
    result = await getView(
      session.cacheScope,
      key + (target.date ? ":" + target.date : ""),
    );
    if (!result) throw e;
    offline = true;
    memory.put(target, result, true);
    message(
      "Офлайн: показано останні збережені дані. Операції запису недоступні.",
    );
  } finally {
    if (version === navigationVersion) $("refresh").disabled = false;
  }
  if (version !== navigationVersion) return;
  if (launchDate && result.value.kind === "daybook") {
    // Cached section data is a template, not permission to show an old week.
    // Prefer its exact-week snapshot; refresh selectors only if this week was
    // not offered by the older template. Never relabel old School Today lessons.
    const week = weekStart(launchDate);
    if (
      (fromSnapshot || result.stale) &&
      modelWeek(result.value) !== week &&
      !result.value.weeks?.some(
        (w) =>
          w.date === week && !w.disabled && !w.personalOnly && !w.otherPeriod,
      ) &&
      session.authenticated &&
      !offline &&
      navigator.onLine
    ) {
      try {
        result = await readTarget(rootTarget("daybook"), true);
      } catch (e) {
        if (!e.network) throw e;
        offline = true;
      }
      if (version !== navigationVersion || session.cacheScope !== scope) return;
    }
    diaryTemplate = result.value;
    diaryWeeks.indexPeriod(result.value);
    if (modelWeek(result.value) === week)
      diaryWeeks.remember(weekContext(result.value), week, result);
    return openDiaryWeek(diaryWeekTarget(result.value, launchDate), {
      quiet: true,
      reset,
    });
  }
  const beforePersonal = result;
  if (result.value.kind === "daybook") {
    const value = mergePersonal(
      result.value,
      peekPersonal(session.cacheScope) || { available: false },
    );
    if (value !== result.value) result = { ...result, value };
  }
  if (version !== navigationVersion) return;
  if (result !== beforePersonal || !memory.get(target))
    memory.put(target, result, offline, { fresh: !revalidate });
  if (result.value.kind === "daybook" && result !== beforePersonal)
    saveView(session.cacheScope, key, result).catch(() => {});
  if (gradeLink) {
    if (!offline) {
      for (const form of result.value.filters || []) {
        const values = defaultValues(form);
        let change = false;
        for (const field of form.fields) {
          const wanted = gradeLink.selections?.[field.name];
          if (
            wanted != null &&
            values[field.name] !== wanted &&
            field.options?.some((o) => o.value === wanted && !o.disabled)
          ) {
            values[field.name] = wanted;
            change = true;
          }
        }
        if (!change) continue;
        result = await api("/api/filters", {
          method: "POST",
          data: { resourceId: form.id, values },
        });
        if (version !== navigationVersion) return;
        target = {
          type: "resource",
          id: result.navigationResourceId,
          primary: "diary",
        };
        memory.put(target, result, false);
        saveView(session.cacheScope, "resource:" + target.id, result).catch(
          () => {},
        );
        if (version !== navigationVersion) return;
        break;
      }
    }
    const match = resolveGradeLink(result.value, gradeLink);
    target = { ...target, subject: match.subject, gradeTarget: gradeLink };
  }
  if (reset && !(await resetHistory(version))) return;
  if (historyJump) await historyJump.promise;
  if (version !== navigationVersion) return;
  const hadVisibleContent = !!lastResult;
  if (!returnEntry && !reset) saveHistoryPosition();
  stashView();
  const oldKey = current && routeKey(current);
  const retainedScroll = readingPosition();
  closeLessonPanel();
  const push =
    !!current &&
    !back &&
    !reset &&
    !returnEntry &&
    (oldKey !== routeKey(target) || current.lesson !== target.lesson);
  current = { ...target };
  display(result, {
    direction,
    animate: !quiet && oldKey !== routeKey(current),
    preserveFilters: !!returnEntry,
    deferMaintenance: !!returnEntry && quiet,
    scroll:
      returnEntry?.scroll ??
      (refresh || (hadVisibleContent && oldKey === routeKey(current))
        ? retainedScroll
        : initialScroll),
  });
  if (returnEntry) adoptHistoryEntry(returnEntry);
  else writeHistory({ push });
  if (offline)
    message(
      "Офлайн: показано останні збережені дані. Операції запису недоступні.",
    );
  if (result.value.kind === "daybook" && !returnEntry)
    updatePersonalInBackground();
  if (
    !returnEntry &&
    revalidate &&
    !(target.type === "resource" && result.value.kind === "messages") &&
    session.authenticated &&
    navigator.onLine &&
    !hasDraft($("view"))
  ) {
    const active = () =>
      version === navigationVersion &&
      session?.authenticated &&
      session.cacheScope === scope;
    syncStatus.textContent += " · оновлення…";
    setTimeout(() => {
      if (!active()) return;
      readTarget(target, false, { background: true })
        .then((answer) => {
          if (!active() || hasDraft($("view"))) return;
          offline = false;
          if (
            !answer.stale &&
            !lastResult?.stale &&
            answer.updatedAt &&
            answer.updatedAt === lastResult?.updatedAt &&
            answer.value.kind === lastResult.value.kind
          ) {
            memory.put(target, lastResult, false);
            syncStatus.textContent = syncStatus.textContent.replace(
              " · оновлення…",
              "",
            );
            return;
          }
          const value =
            answer.value.kind === "daybook"
              ? mergePersonal(
                  answer.value,
                  peekPersonal(scope) || { available: false },
                )
              : answer.value;
          stashView();
          display(value === answer.value ? answer : { ...answer, value }, {
            scroll: pageOffset(),
          });
        })
        .catch((e) => {
          if (active()) {
            if (e.network) offline = true;
            if (e.network)
              syncStatus.textContent =
                "Офлайн · " +
                syncStatus.textContent.replace(" · оновлення…", "");
            showError(e);
            offlineControls($("view"), offline);
          }
        });
    }, 300);
  }
}
function changeDiaryWeek(week, { edgeDay, calendarGesture = false } = {}) {
  const model = lastResult?.value;
  if (!week || week.disabled || model?.kind !== "daybook") return;
  if (calendarGesture && pendingTabIntent?.version === navigationVersion) {
    // A fresh tab tap takes priority over an old native coast, including when
    // Safari delivered Touch Events without the outside pointerdown signal.
    pendingTabIntent.week = {
      week,
      context: weekContext(model),
      scope: session.cacheScope,
    };
    return;
  }
  const oldDate = current.day || modelWeek(model);
  const weekday =
    Math.min(
      new Date(oldDate + "T12:00:00Z").getUTCDay() || 7,
      preferences.showWeekends ? 7 : 5,
    ) - 1;
  const day = plusDays(
    week.date,
    edgeDay === "first"
      ? 0
      : edgeDay === "last"
        ? preferences.showWeekends
          ? 6
          : 4
        : weekday,
  );
  const target = diaryWeekTarget(model, day, week);
  openDiaryWeek(target, {
    reset: dockedLesson(),
    direction: Math.sign(week.date.localeCompare(modelWeek(model) || oldDate)),
    calendarGesture,
  }).catch(showError);
}
async function openDiaryWeek(
  target,
  {
    refresh = false,
    reset = false,
    returnEntry,
    quiet = false,
    direction = 0,
    calendarGesture = false,
  } = {},
) {
  const version = ++navigationVersion,
    scope = session.cacheScope;
  const gestureLoadAt = calendarGesture ? performance.now() + 120 : null;
  if (reset && !(await resetHistory(version))) return;
  if (historyJump) await historyJump.promise;
  if (version !== navigationVersion) return;
  diaryWeeks.cancelQueued();
  const base = diaryTemplate || lastResult?.value;
  if (
    (!target.sourceWeek || target.personalOnly) &&
    !refresh &&
    base &&
    weekContext(base) === target.context
  )
    target = diaryWeeks.knownPeriod(base, target.day) || target;
  let result = diaryWeeks.get(target.context, target.week);
  const template = result?.value || base;
  const missing = !target.sourceWeek || target.personalOnly;
  const lookupPeriod = missing && navigator.onLine;
  if (!template?.weeks) throw { code: "source-handle-not-found" };
  const preview = weekPreview(
    template,
    {
      date: target.week,
      value: target.sourceWeek || target.week,
      personalOnly: !lookupPeriod && target.personalOnly,
    },
    peekPersonal(scope),
  );
  if (result) {
    const value = mergePersonal(
      result.value,
      peekPersonal(scope) || { available: false },
    );
    if (value !== result.value) result = { ...result, value };
  }
  if (!quiet)
    message(offline ? "Офлайн: показано збережені дані та власні уроки." : "");
  stashView();
  closeLessonPanel();
  current = { ...target };
  let route = current;
  if (!result) result = preview;
  display(result, {
    direction,
    animate: !quiet && !result.value.weekLoading,
    motionKind: pendingTabIntent ? "tab" : "week",
    calendarGesture,
    // A data selection during native calendar momentum must not scroll the
    // containing page (Safari can interrupt the inner scroller when it does).
    scroll:
      returnEntry?.scroll ??
      (quiet || calendarGesture ? pageOffset() : undefined),
  });
  if (returnEntry) adoptHistoryEntry(returnEntry);
  else writeHistory();
  const active = () =>
    version === navigationVersion &&
    (session.authenticated || offline) &&
    session.cacheScope === scope &&
    routeKey(current) === routeKey(route);
  // Render the selected dates first, then verify the server session when an
  // offline launch reconnects. Cached handles must never cross account scopes.
  if (
    navigator.onLine &&
    !validatingSession &&
    (!session.authenticated || offline)
  ) {
    try {
      const recovered = await api("/api/session");
      if (!active()) return;
      if (!recovered.authenticated || recovered.cacheScope !== scope) {
        session = recovered;
        await showSession();
        return;
      }
      session = recovered;
      csrf = recovered.csrf;
      authenticatedScope = recovered.cacheScope;
      offline = false;
      if (!quiet) message("");
    } catch (e) {
      if (!active()) return;
      if (e.code === "local-session-required") {
        session.authenticated = false;
        await showSession();
        return;
      }
      if (e.network) offline = true;
      else {
        showError(e);
        return;
      }
    }
  }
  if (lookupPeriod && !offline && session.authenticated && active()) {
    // A week absent from the selected semester may be a normal school week.
    // Only use a WeekDay returned by the matching class and term.
    try {
      const found = await diaryWeeks.resolvePeriod(
        template,
        target.day,
        (data) =>
          diaryWeeks.load("period:" + JSON.stringify(data), async () => {
            if (session.cacheScope !== scope || !session.authenticated)
              return null;
            return api("/api/filters", { method: "POST", data });
          }),
        refresh,
      );
      if (!active()) return;
      if (!found) {
        const personal = weekPreview(
          template,
          { date: target.week, value: target.week, personalOnly: true },
          peekPersonal(scope),
        );
        display(personal, { scroll: pageOffset() });
        updatePersonalInBackground();
        return;
      }
      target = { ...found, day: current.day };
      current = route = { ...current, ...target };
      writeHistory();
      result = diaryWeeks.get(target.context, target.week) || preview;
      if (result !== preview) {
        display(withPersonal(result), { scroll: pageOffset() });
      }
    } catch (error) {
      if (!active()) return;
      display(
        {
          ...preview,
          value: { ...preview.value, weekLoading: false, weekError: true },
        },
        { scroll: pageOffset() },
      );
      showError(error);
      return;
    }
  }
  if (
    target.personalOnly ||
    (!refresh &&
      result.value.homeworkSchema === 2 &&
      ((!result.value.weekLoading && returnEntry) || diaryWeeks.fresh(result)))
  ) {
    if (!returnEntry) updatePersonalInBackground();
    return;
  }
  const key = diaryWeekKey(target.context, target.week);
  if (!diaryWeeks.get(target.context, target.week)) {
    const saved = await getView(scope, key).catch(() => null);
    if (!active()) return;
    if (
      saved?.value?.kind === "daybook" &&
      modelWeek(saved.value) === target.week &&
      weekContext(saved.value) === target.context
    ) {
      result = {
        ...saved,
        value: mergePersonal(
          saved.value,
          peekPersonal(scope) || { available: false },
        ),
      };
      display(result, {
        direction,
        animate: !quiet && lastResult?.value.weekLoading,
        motionKind: "week",
        scroll: pageOffset(),
      });
      if (
        !refresh &&
        !offline &&
        result.value.homeworkSchema === 2 &&
        diaryWeeks.fresh(result)
      )
        return;
    }
  }
  if (offline || !navigator.onLine || !target.sourceWeek || !target.filterId) {
    if (active() && result.value.weekLoading)
      display(
        {
          ...result,
          value: { ...result.value, weekLoading: false, weekError: true },
        },
        { scroll: pageOffset() },
      );
    return;
  }
  // Let quick repeated gestures settle. Only one source read plus the latest
  // requested week can be in flight/queued; intermediate selections are skipped.
  if (!quiet)
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        calendarGesture ? Math.max(0, gestureLoadAt - performance.now()) : 120,
      ),
    );
  if (!active()) return;
  try {
    const loaded = await diaryWeeks.load(key, async () => {
      if (session.cacheScope !== scope || !session.authenticated) return null;
      let answer = await api("/api/filters", {
        method: "POST",
        data: {
          resourceId: target.filterId,
          values: { ...target.filterValues, WeekDay: target.sourceWeek },
          contextFilter: target.contextFilter,
          refresh,
        },
      });
      if (session.cacheScope !== scope || !session.authenticated) return null;
      if (
        answer.value?.kind !== "daybook" ||
        modelWeek(answer.value) !== target.week ||
        weekContext(answer.value) !== target.context
      )
        throw { code: "source-week-unexpected" };
      const personal = peekPersonal(scope);
      if (personal) {
        const value = mergePersonal(answer.value, personal);
        if (value !== answer.value) answer = { ...answer, value };
      }
      if (session.cacheScope !== scope || !session.authenticated) return null;
      diaryWeeks.remember(target.context, target.week, answer);
      saveView(scope, key, answer).catch(() => {});
      return answer;
    });
    if (loaded && active()) {
      display(loaded, {
        direction,
        animate: !quiet && lastResult?.value.weekLoading,
        motionKind: "week",
        scroll: pageOffset(),
      });
      updatePersonalInBackground();
    }
  } catch (e) {
    if (!active()) return;
    if (!session.authenticated) return;
    const visible = lastResult || result;
    const value = mergePersonal(
      visible.value,
      peekPersonal(scope) || { available: false },
    );
    display(
      value.weekLoading
        ? {
            ...visible,
            value: { ...value, weekLoading: false, weekError: true },
          }
        : { ...visible, value, stale: true },
      { scroll: pageOffset() },
    );
    showError(e);
  }
}
function withPersonal(result) {
  if (result.value.kind !== "daybook") return result;
  if (!result.value.personalWeek) diaryTemplate = result.value;
  const value = mergePersonal(result.value, peekPersonal(session.cacheScope));
  return value === result.value ? result : { ...result, value };
}
async function showPersonalWeek(date) {
  if (!validDate(date)) return;
  const start = weekStart(date),
    model =
      lastResult?.value?.kind === "daybook" ? lastResult.value : diaryTemplate;
  if (model?.weekFilter && !offline) {
    return openDiaryWeek(diaryWeekTarget(model, date), {
      direction: Math.sign(start.localeCompare(modelWeek(model))),
    });
  }
  const previousDate = model?.days?.find((d) => d.date)?.date;
  const direction = previousDate
    ? Math.sign(start.localeCompare(weekStart(previousDate)))
    : 0;
  await navigate(
    {
      type: "personal-week",
      id: "daybook",
      primary: "daybook",
      week: start,
      day: date,
    },
    { direction },
  );
}
async function editPersonal(lesson, mode = "create", date) {
  if (offline) {
    message(
      "Для збереження власних записів потрібне з’єднання з SchoolToday+.",
    );
    return;
  }
  if (document.getElementById("personal-editor")) return;
  const scroll = readingPosition(),
    scope = session.cacheScope;
  closeLessonPanel();
  if (current?.lesson) delete current.lesson;
  try {
    await openPersonalEditor({
      api,
      scope,
      date,
      lesson,
      mode,
      onLogout: logout,
      onSaved: async (data, selectedDate) => {
        if (session?.cacheScope !== scope) return;
        // Invalidate only diary views. Drafts in messages and other sections survive.
        for (const [key, entry] of memory.data)
          if (entry.result.value.kind === "daybook") memory.data.delete(key);
        for (const [key, entry] of memory.views)
          if (entry.result.value.kind === "daybook") memory.views.delete(key);
        const model = lastResult?.value;
        if (model?.kind === "daybook") {
          const start =
            model.personalWeek ||
            model.weeks.find((w) => w.value === model.selectedWeek)?.date;
          if (weekStart(selectedDate) !== start) {
            await showPersonalWeek(selectedDate);
            return;
          }
          const result = { ...lastResult, value: mergePersonal(model, data) };
          current = { ...current, day: selectedDate };
          display(result, {
            animate: true,
            scroll: selectedDate === (lesson?.date || date) ? scroll : 0,
          });
          memory.put(current, result, false);
          await saveView(
            session.cacheScope,
            current.type +
              ":" +
              current.id +
              (current.week ? ":week:" + current.week : ""),
            result,
          ).catch(() => {});
        }
      },
    });
  } catch (e) {
    showError(e);
  }
}
let attachmentTimer,
  attachmentPlan = 0,
  attachmentToday = "";
function scheduleAttachments() {
  clearTimeout(attachmentTimer);
  const version = ++attachmentPlan;
  if (lastResult?.value.kind !== "daybook") {
    attachmentFiles.pause();
    return;
  }
  attachmentTimer = setTimeout(
    () => warmAttachments(version).catch(() => {}),
    40,
  );
}
async function warmAttachments(version) {
  const scope = session?.cacheScope,
    model = lastResult?.value;
  if (!scope || model?.kind !== "daybook" || version !== attachmentPlan) return;
  const selected = current.day,
    today = todayISO();
  attachmentToday = today;
  const dates = [...new Set([selected, today, plusDays(today, 1)])],
    context = weekContext(model);
  const valid = () =>
    scope === session?.cacheScope &&
    version === attachmentPlan &&
    lastResult?.value.kind === "daybook";
  const plans = [];
  const missing = [];
  for (const date of dates) {
    const week = weekStart(date);
    let source =
      modelWeek(model) === week && !model.weekLoading && !model.weekError
        ? { value: model }
        : diaryWeeks.get(context, week);
    if (!source)
      source = await getView(scope, diaryWeekKey(context, week)).catch(
        () => null,
      );
    if (!valid()) return;
    if (
      source?.value?.kind === "daybook" &&
      modelWeek(source.value) === week &&
      weekContext(source.value) === context &&
      !source.value.weekError &&
      !source.value.weekLoading
    ) {
      const day = source.value.days.find((d) => d.date === date);
      if (day)
        plans.push({
          date,
          lessons: day.lessons.filter(
            (lesson) => lesson.personal || !legacyHomework(source.value),
          ),
          priority: date === selected ? 70 : date === today ? 30 : 25,
        });
    } else missing.push(date);
  }
  if (!valid()) return;
  let tag = attachmentFiles.planDays(plans);
  attachmentFiles.mount($("view"));
  // At most today/tomorrow's missing week, using offered source filters only.
  for (const date of missing) {
    if (
      !valid() ||
      !attachmentFiles.isCurrent(tag) ||
      !navigator.onLine ||
      offline
    )
      return;
    const target = diaryWeekTarget(model, date),
      key = diaryWeekKey(context, target.week);
    if (!target.sourceWeek || !target.filterId || target.personalOnly) continue;
    let result = diaryWeeks.get(context, target.week);
    if (!result) {
      // Never replace the foreground week's existing queued read.
      if (diaryWeeks.active || diaryWeeks.queued) continue;
      result = await attachmentFiles.background(
        key,
        () => {
          // Recheck at execution, not just enqueue time. Background work must
          // never displace a newly queued foreground week. Once started, this
          // loader can be adopted by foreground singleflight: only account
          // changes (not route/tag changes) may invalidate its result.
          if (
            !valid() ||
            !attachmentFiles.isCurrent(tag) ||
            diaryWeeks.active ||
            diaryWeeks.queued
          )
            return null;
          return diaryWeeks.load(key, async () => {
            if (scope !== session?.cacheScope || !session.authenticated)
              return null;
            const answer = await api("/api/filters", {
              method: "POST",
              background: true,
              data: {
                resourceId: target.filterId,
                values: { ...target.filterValues, WeekDay: target.sourceWeek },
                contextFilter: target.contextFilter,
              },
            });
            if (
              scope !== session?.cacheScope ||
              !session.authenticated ||
              answer.value?.kind !== "daybook" ||
              modelWeek(answer.value) !== target.week ||
              weekContext(answer.value) !== context
            )
              return null;
            diaryWeeks.remember(context, target.week, answer);
            saveView(scope, key, answer).catch(() => {});
            return answer;
          });
        },
        15,
        tag,
      );
    }
    if (!valid() || !attachmentFiles.isCurrent(tag)) return;
    const day = result?.value.days.find((d) => d.date === date);
    if (day) {
      plans.push({
        date,
        lessons: day.lessons.filter(
          (lesson) => lesson.personal || !legacyHomework(result.value),
        ),
        priority: date === selected ? 70 : 25,
      });
      tag = attachmentFiles.planDays(plans);
      attachmentFiles.mount($("view"));
    }
  }
}
// Some teacher photos are only in the corresponding daybook block.
function assignmentFiles(id) {
  for (const { result } of [...memory.views.values()].reverse()) {
    if (result.value.kind !== "daybook") continue;
    for (const day of result.value.days)
      for (const lesson of day.lessons)
        for (const part of lesson.homeworkAssignments || [])
          if (part.homeworkAttachments?.includes(id))
            return inlineAttachments(part);
  }
  return [];
}
function display(
  result,
  {
    direction = 0,
    animate = false,
    scroll,
    calendarGesture = false,
    motionKind,
    preserveFilters = false,
    deferMaintenance = false,
  } = {},
) {
  const maintenance = [];
  const maintain = (work) =>
    deferMaintenance ? maintenance.push(work) : work();
  if (result.value.kind === "daybook") {
    const calendar = diaryWeeks.calendar(result.value);
    if (calendar !== result.value) result = { ...result, value: calendar };
  }
  const hadIndex = document.documentElement.dataset.panes === "other";
  const previousResult = lastResult;
  const oldScreen = $("view").firstElementChild;
  const weekPicker =
    result.value.kind === "daybook" &&
    previousResult?.value.kind === "daybook" &&
    oldScreen?.querySelector(
      '.week-picker .choice-trigger[aria-expanded="true"]',
    );
  panes.save();
  const performancePair =
    wide.matches &&
    result.value.kind === "performance" &&
    previousResult?.value.kind === "performance";
  const hadWorkspace =
    oldScreen?.matches(".messenger,.course-browser") ||
    oldScreen?.querySelector(".messenger,.course-browser");
  const master = performancePair && oldScreen?.querySelector(".subject-master");
  const subjectOffset = master ? master.scrollTop : null;
  const messagesPair =
    wide.matches &&
    result.value.kind === "messages" &&
    previousResult?.value.kind === "messages";
  const rail = messagesPair && oldScreen?.querySelector(".chat-rail");
  const railState = rail && {
    query: rail.querySelector("input").value,
    offset: rail.querySelector(".chat-roster-port").scrollTop,
  };
  if (!messagesPair) document.documentElement.classList.remove("chat-screen");
  $("back").setAttribute("aria-label", "Назад");
  if (
    current?.id === "laboratory" &&
    (!current.laboratory ||
      ["courses", "record"].includes(current.laboratory.type))
  )
    $("back").setAttribute("aria-label", "До профілю");
  lastResult = result;
  if (
    session?.authenticated &&
    current &&
    !["admin", "laboratory"].includes(current.id)
  ) {
    const route =
      current.type === "local" && current.id !== "other"
        ? rootTarget(primaryFor(current))
        : { ...current };
    delete route.fromLesson;
    delete route.fromProfile;
    delete route.viaInbox;
    delete route.answerSubject;
    delete route.lessonOffset;
    delete route.gradeTarget;
    delete route.lesson;
    delete route.subject;
    if (route.id === "profile") delete route.localView;
    maintain(() => saveRoute(session.cacheScope, route).catch(() => {}));
  }
  if (
    result.value.kind === "daybook" &&
    !result.value.weekLoading &&
    !result.value.weekError &&
    !result.value.sourceUnavailable
  ) {
    diaryTemplate = result.value;
    const week = modelWeek(result.value),
      context = weekContext(result.value);
    if (week) diaryWeeks.remember(context, week, result);
    if (week && session.authenticated)
      maintain(() => warmNeighborSnapshots(result));
  }
  const gradeMatch = current.gradeTarget
    ? resolveGradeLink(result.value, current.gradeTarget)
    : null;
  if (gradeMatch) current.subject = gradeMatch.subject;
  if (result.value.kind === "daybook") {
    if (
      current.type === "diary-week" &&
      !result.value.weekLoading &&
      !result.value.weekError
    )
      memory.put(current, result, offline);
    accountClass = result.value.classLabel || accountClass;
    const chosen = selectedDay(
      {
        days: calendarDays(result.value, preferences.showWeekends, current.day),
      },
      current.day,
    );
    if (chosen) current.day = chosen.date || chosen.key;
  }
  const subject = result.value.subjects?.find((s) => s.key === current.subject);
  const title =
    (result.value.lessonMaterial ? "Деталі уроку" : null) ||
    (current.context === "answer" || result.value.homeworkAnswer
      ? "Відповідь"
      : null) ||
    (!wide.matches &&
      current.subject === "statistics" &&
      "Загальна статистика") ||
    (!wide.matches && subject?.name) ||
    (result.value.kind === "performance" && labels.diary) ||
    (current.id === "admin" ? "Адмінпанель" : null) ||
    settingsTitles[current.id] ||
    labels[current.id] ||
    (result.value.title !== "School Today" ? result.value.title : null) ||
    result.resourceTitle ||
    "Деталі";
  const titleNode = $("view-title");
  const titleChanged = titleNode.textContent !== title;
  titleNode.textContent = title;
  if (current.fromLesson) $("back").setAttribute("aria-label", "До уроку");
  else if (
    wide.matches &&
    current.otherWorkspace &&
    !current.localView?.resource
  )
    $("back").setAttribute("aria-label", "До розділу «Інше»");
  syncStatus.textContent =
    (offline
      ? "Офлайн · "
      : result.stale
        ? "Застарілий кеш · "
        : "Оновлено · ") +
    (result.updatedAt
      ? new Date(result.updatedAt).toLocaleTimeString("uk-UA", {
          timeZone: "Europe/Kiev",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "");
  if (result.value.weekLoading) syncStatus.textContent = "Оновлення тижня…";
  syncStatus.hidden = current.type === "local";
  headerTools.append(refreshButton);
  bellButton.hidden = current.id !== "other";
  $("main-content").prepend(syncStatus);
  const cached = memory.views.get(routeKey(current));
  const reuse = cached?.result === result;
  const hydrateSaved =
    !reuse &&
    cached?.result.value.kind === "daybook" &&
    result.value.kind === "daybook" &&
    weekContext(cached.result.value) === weekContext(result.value) &&
    modelWeek(cached.result.value) === modelWeek(result.value) &&
    cached.node.dataset.showWeekends === String(preferences.showWeekends);
  const hydrate =
    !reuse &&
    previousResult?.value.kind === "daybook" &&
    result.value.kind === "daybook" &&
    weekContext(previousResult.value) === weekContext(result.value) &&
    (calendarGesture ||
      modelWeek(previousResult.value) === modelWeek(result.value)) &&
    $("view").firstElementChild?.dataset.showWeekends ===
      String(preferences.showWeekends) &&
    $("view").firstElementChild?.matches(".daybook-view");
  const samePeriod =
    performancePair && result === previousResult && oldScreen?.showSubject;
  const node = samePeriod
    ? oldScreen
    : hydrate
      ? $("view").firstElementChild
      : reuse || hydrateSaved
        ? cached.node
        : renderMobile(result.value, actions, {
            ...current,
            assignmentFiles:
              current.context === "answer"
                ? assignmentFiles(current.id)
                : undefined,
            session,
            accountClass,
            showWeekends: preferences.showWeekends,
          });
  if (
    hydrate ||
    hydrateSaved ||
    (reuse &&
      result.value.kind === "daybook" &&
      (cached.day !== current.day ||
        (!deferMaintenance && previousResult !== result)))
  )
    updateDaybook(node, result.value, actions, current.day);
  const changed = $("view").firstElementChild !== node;
  if (reuse && !preserveFilters) resetReadFilters(node);
  if (changed) $("view").replaceChildren(node);
  // A background week read often hydrates the same date bar while
  // someone is using it. Only dismiss a menu whose trigger has gone.
  closeChoice({ detachedOnly: true });
  positionPeriods(node);
  if (node.showSubject) node.showSubject(current.subject);
  if (wide.matches && (changed || samePeriod)) node.mountWide?.();
  panes.mount(current, result.value, node, actions, session.sections);
  if (subjectOffset !== null && changed) {
    const next = node.querySelector(".subject-master");
    if (next) next.scrollTop = subjectOffset;
  } else if (wide.matches && changed && subject) {
    const selected = node.querySelector(".subject-master [aria-current]");
    selected?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  if (reuse)
    maintain(() => {
      for (const image of node.querySelectorAll("img")) image.refreshImage?.();
    });
  maintain(() => node.mountOther?.());
  node.mountCalendar?.({ remounted: changed });
  node
    .querySelector(".other-calendar")
    ?.mountCalendar?.({ remounted: changed });
  node.mountReport?.();
  node.querySelector(".other-report-progress")?.mountReport?.();
  node.querySelector(".messenger")?.mount?.();
  if (node.matches(".messenger")) node.mount?.();
  const localView = $("view").querySelector(
    ".messenger,.report-browser,.course-browser,.profile-view",
  );
  localView?.restoreLocalView?.(current.localView);
  if (railState && changed) localView?.restoreRail?.(railState);
  refreshHomeworkUI(node, actions);
  if (current.id === "laboratory") {
    const scope = session.cacheScope;
    import("./laboratory.js")
      .then(({ mountLaboratory }) => {
        const isCurrent = () =>
          current?.id === "laboratory" &&
          session?.authenticated &&
          session.cacheScope === scope;
        if (node.isConnected && isCurrent())
          return mountLaboratory(node, api, session, isCurrent, {
            target: current.laboratory,
            mediaActions: actions,
            remember: (view) => {
              if (!node.isConnected || !isCurrent()) return;
              current.laboratory = { ...view };
              writeHistory();
            },
            navigate: (view, { replace = false } = {}) =>
              navigate(
                {
                  ...rootTarget("laboratory"),
                  laboratory: view,
                  context: "lab:" + view.type + ":" + (view.id || ""),
                },
                {
                  back:
                    replace ||
                    (!!current.laboratory &&
                      ["courses", "record"].includes(current.laboratory.type) &&
                      ["courses", "record"].includes(view.type)),
                  direction: 1,
                },
              ).catch(showError),
          });
      })
      .catch(showError);
  }
  if (current.id === "admin") {
    const scope = session.cacheScope;
    import("./admin.js")
      .then(({ mountAdmin }) => {
        if (
          current?.id === "admin" &&
          node.isConnected &&
          session?.authenticated &&
          session.cacheScope === scope
        )
          return mountAdmin(node, api, session);
      })
      .catch(showError);
  }
  if (result.value.kind === "daybook")
    layoutDaybook(node, { remounted: changed });
  if (settingsTitles[current.id]) mountAccountSettings(node);
  const diary = result.value.kind === "daybook";
  document.documentElement.classList.toggle("diary-screen", diary);
  $("app-header").hidden = diary;
  if (diary) {
    node.querySelector(".diary-tools").append(refreshButton);
    node.querySelector(".diary-updated").append(syncStatus);
  }
  maintain(scheduleAttachments);
  nav(session.sections);
  $("refresh").hidden = current.type === "local";
  offlineControls($("view"), offline);
  pinDiaryDates(diary ? node : null);
  // A term boundary may replace the whole control with new authorized
  // options for the same week. Reopen from that control, never stale IDs.
  if (
    weekPicker &&
    !weekPicker.isConnected &&
    modelWeek(result.value) === modelWeek(previousResult.value)
  )
    node.querySelector(".week-picker .choice-trigger")?.click();
  if (!diary) reserveHeader(sectionHeader.offsetHeight);
  const y = lessonSheet.open
    ? readingPosition()
    : (scroll ?? (reuse || hydrateSaved ? cached.scroll : 0));
  if (!lessonSheet.open && Math.abs(pageOffset() - y) > 0.5) restorePage(y);
  memory.remember(current, node, result, y);
  if (animate && (changed || samePeriod || (diary && motionKind))) {
    const performanceDetail = result.value.kind === "performance" && subject;
    const returningToSubjects =
      result.value.kind === "performance" &&
      !subject &&
      !pendingTabIntent &&
      previousResult?.value.kind === "performance" &&
      direction < 0;
    const kind =
      motionKind ||
      (pendingTabIntent
        ? "tab"
        : performanceDetail
          ? "subject"
          : returningToSubjects
            ? "subjects"
            : "detail");
    const entering = wide.matches && hadIndex && standaloneSection(current);
    const leaving =
      wide.matches &&
      hadWorkspace &&
      document.documentElement.dataset.panes === "other";
    if (entering || leaving) {
      const travel = entering ? 1 : -1;
      const rail = entering
        ? node.querySelector(".chat-rail,.course-list-panel")
        : document.querySelector(".workspace-sidebar > div");
      const detail = entering
        ? node.querySelector(".chat-placeholder,.course-detail,.chat-history")
        : node;
      motion(rail, { direction: travel, kind: "rail" });
      motion(detail, { direction: travel, kind: "workspace" });
    } else if (diary)
      motion(node.querySelector(".lesson-list"), { direction, kind });
    else if (performancePair)
      motion(node.querySelector(".subject-summary,.marks-overview"), {
        direction,
        kind: "settle",
      });
    else if (messagesPair)
      motion(
        node.querySelector(".chat-stream,.chat-placeholder,.chat-picker") ||
          node,
        {
          direction,
          kind: "settle",
        },
      );
    else motion(node, { direction, kind });
    if (performanceDetail)
      motion(node.querySelector(".grade-list"), { kind: "marks" });
    if (!diary && titleChanged) motion(titleNode, { kind: "settle" });
  } else if (
    hydrate &&
    previousResult.value.weekLoading &&
    !result.value.weekLoading
  )
    motion(node.querySelector(".lesson-list"), { kind: "settle" });
  for (const row of node.querySelectorAll(".grade-target"))
    row.classList.remove("grade-target");
  if (current.gradeTarget) {
    const match = gradeMatch;
    const row = [...node.querySelectorAll(".grade-entry")].find(
      (n) => n.dataset.gradeKey === match.grade,
    );
    if (row) {
      row.classList.add("grade-target");
      row.tabIndex = -1;
      const route = current;
      requestAnimationFrame(() => {
        if (current !== route || !row.isConnected) return;
        row.scrollIntoView({ block: "center", behavior: "instant" });
        row.focus({ preventScroll: true });
      });
    } else
      message(
        match.status === "ambiguous"
          ? "Є кілька однакових записів за цю дату. School Today не надає даних, щоб однозначно вибрати оцінку."
          : "Оцінку не знайдено в доступному журналі за цей період. Можливо, дані ще не синхронізовані.",
      );
  }
  if (current.lesson && diary) {
    const lesson = result.value.days
      .flatMap((d) => d.lessons)
      .find((l) => l.key === current.lesson);
    if (lesson) openLessonPanel(lesson);
  }
  if (maintenance.length) {
    const route = current,
      scope = session.cacheScope;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (
          current !== route ||
          session.cacheScope !== scope ||
          !node.isConnected
        )
          return;
        for (const work of maintenance) work();
      }),
    );
  }
}
// GET handles are canonical in the resource registry. Never accept a
// default thread if School Today ignored a recipient selection.
function selectedThread({ stale, navigationResourceId: id, value }) {
  return (
    !stale &&
    id &&
    value.kind === "messages" &&
    value.threadId === id &&
    !value.conversations.some((item) => item.active && item.id !== id)
  );
}
async function applyFilter(
  id,
  values,
  { edgeDay, profileContact = false } = {},
) {
  const resetSelection = () => {
    resetReadFilters($("view"));
    if (hostedPeriods) resetReadFilters(sectionHeader);
  };
  if (refreshButton.disabled || offline) return resetSelection();
  const version = ++navigationVersion;
  $("refresh").disabled = true;
  try {
    let result = await api("/api/filters", {
      method: "POST",
      data: { resourceId: id, values, refresh: true },
    });
    result = withPersonal(result);
    if (version !== navigationVersion) return;
    if (
      (profileContact ||
        current.context === "profile-picker" ||
        current.context === "lesson-picker") &&
      !selectedThread(result)
    ) {
      message("Не вдалося підтвердити одержувача. Вибери контакт ще раз.");
      return;
    }
    const oldPrimary = primaryFor(current);
    const oldDay = current.day;
    const target = {
      type: "resource",
      id: result.navigationResourceId,
      primary: oldPrimary,
      parentSection:
        current.type === "section" ? current.id : current.parentSection,
    };
    if (result.value.kind === "performance" && current.subject === "statistics")
      target.subject = "statistics";
    if (result.value.kind === "daybook" && oldDay) {
      const oldWeekday = new Date(oldDay + "T12:00:00Z").getUTCDay();
      target.day = result.value.days.find(
        (d) =>
          d.date && new Date(d.date + "T12:00:00Z").getUTCDay() === oldWeekday,
      )?.date;
    }
    if (edgeDay && result.value.kind === "daybook") {
      const visible = calendarDays(result.value, preferences.showWeekends);
      const day = edgeDay === "first" ? visible[0] : visible.at(-1);
      target.day = day?.date || day?.key;
    }
    saveView(session.cacheScope, "resource:" + target.id, result).catch(
      () => {},
    );
    if (version !== navigationVersion) return;
    saveHistoryPosition();
    stashView();
    // Replace the picker so Back returns directly to its origin.
    if (current.context === "lesson-picker") target.fromLesson = true;
    if (profileContact || current.context === "profile-picker")
      target.fromProfile = true;
    const fromRecipientPicker = current.localView === "contacts";
    if (fromRecipientPicker && current.otherWorkspace) {
      target.otherWorkspace = true;
      // Keep Cancel in the picker, but a selected recipient replaces the
      // whole split workspace. A browser swipe must also lead to Other.
      if (wide.matches && appEntry()?.depth >= 2) {
        await moveHistory(-1);
        if (version !== navigationVersion) return;
      } else target.viaInbox = true;
    }
    const push =
      !fromRecipientPicker &&
      (result.value.kind !== "daybook" || (appEntry()?.depth || 0) > 0);
    current = target;
    const draft =
      result.value.kind === "messages" && memory.views.get(routeKey(current));
    if (
      draft &&
      draft.result.value.threadId === target.id &&
      hasDraft(draft.node)
    )
      result = draft.result;
    memory.put(current, result, false);
    display(result, {
      animate: true,
      direction:
        result.value.kind === "daybook"
          ? Math.sign(
              String(target.day || result.value.days[0]?.date).localeCompare(
                oldDay || "",
              ),
            )
          : 0,
    });
    if (result.value.kind === "daybook") updatePersonalInBackground();
    writeHistory({ push });
  } catch (e) {
    if (version === navigationVersion) {
      resetSelection();
      showError(e);
    }
  } finally {
    if (version === navigationVersion) $("refresh").disabled = false;
  }
}
async function openTab(target, options) {
  const intent = {
    primary: primaryFor(target),
    week:
      pendingTabIntent?.version === navigationVersion
        ? pendingTabIntent.week
        : undefined,
  };
  pendingTabIntent = intent;
  nav(session.sections); // Move the highlight before any data read can await.
  try {
    const read = navigate(target, { ...options, reset: true });
    intent.version = navigationVersion;
    await read;
  } catch (e) {
    if (pendingTabIntent === intent) showError(e);
  } finally {
    if (pendingTabIntent === intent) {
      pendingTabIntent = null;
      if (session?.authenticated || offline) nav(session.sections);
      const queued = intent.week;
      // If the read failed, or the user returned to the diary, reconcile its
      // real visible week without stopping or restarting calendar motion.
      if (
        queued &&
        intent.version === navigationVersion &&
        (session?.authenticated || offline) &&
        session.cacheScope === queued.scope &&
        primaryFor(current || {}) === "daybook" &&
        lastResult?.value.kind === "daybook" &&
        weekContext(lastResult.value) === queued.context &&
        modelWeek(lastResult.value) !== queued.week.date
      )
        changeDiaryWeek(queued.week, { calendarGesture: true });
    }
  }
}
// Keep the lesson mounted until its destination is ready. Ignore replies
// arriving after dismissal, navigation or an account switch.
async function lessonDestination(lesson, kind) {
  const route = current,
    scope = session.cacheScope,
    version = navigationVersion;
  const active = () =>
    route === current &&
    version === navigationVersion &&
    scope === session?.cacheScope &&
    lessonSheet.open &&
    !lessonMotion.closing;
  if (!active() || route.lesson !== lesson.key) return;
  let target;
  if (kind === "teacher") {
    const inbox = { type: "section", id: "messages", primary: "other" };
    const cachedInbox = memory.get(inbox);
    const saved = cachedInbox?.result;
    const age = Date.now() - Date.parse(saved?.updatedAt);
    const result =
      saved &&
      !cachedInbox.offline &&
      !saved.stale &&
      age >= 0 &&
      age < memory.ttl &&
      saved.value.contactFilters?.length
        ? saved
        : await readTarget(inbox);
    if (!active()) return;
    if (result.stale || result.value.kind !== "messages") throw Error();
    const choice = teacherRecipient(result.value, lesson.teacher);
    if (choice) {
      const thread = await api("/api/filters", {
        method: "POST",
        data: {
          resourceId: choice.form.id,
          values: recipientValues(choice),
          refresh: true,
        },
      });
      if (!active()) return;
      if (selectedThread(thread)) {
        const id = thread.navigationResourceId;
        target = { type: "resource", id, primary: "other", fromLesson: true };
        const cached = memory.views.get(routeKey(target));
        const draft =
          cached?.result.value.threadId === id && hasDraft(cached.node);
        memory.put(target, draft ? cached.result : thread);
      }
    }
    if (!target) {
      target = {
        ...inbox,
        context: "lesson-picker",
        localView: "contacts",
        fromLesson: true,
      };
      memory.put(target, result);
    }
  } else if (kind === "materials") {
    target = {
      type: "resource",
      id: lesson.details.id,
      primary: primaryFor(route),
      fromLesson: true,
      context: "lesson-material",
    };
    if (!offline && navigator.onLine && !memory.get(target))
      await readTarget(target);
  } else {
    target = {
      type: "resource",
      id: lesson.answer.id,
      primary: primaryFor(route),
      context: "answer",
      answerSubject: lesson.subject,
      fromLesson: true,
    };
    const cached = memory.views.get(routeKey(target));
    if (cached && hasDraft(cached.node))
      memory.put(target, cached.result, offline);
    else if (!offline && navigator.onLine) await readTarget(target, true);
  }
  if (!active()) return;
  current.lessonOffset = $("lesson-content").scrollTop;
  writeHistory({ scroll: readingPosition() });
  await navigate(target, { direction: 1 });
}

const actions = {
  lessonDestination,
  async checkAnswer(matches, hasAnswer) {
    const route = current,
      scope = session.cacheScope;
    if (!lastResult?.value.homeworkAnswer || offline || !navigator.onLine)
      return;
    const fresh = await readTarget(route, true);
    if (current !== route || session?.cacheScope !== scope || fresh.stale)
      return;
    if (!matches(fresh.value)) return false;
    // Restore the same cached week and scroll position on Back.
    for (const entry of memory.views.values()) {
      if (entry.result.value.kind !== "daybook") continue;
      for (const day of entry.result.value.days)
        for (const lesson of day.lessons)
          if (
            lesson.answer?.id === route.id &&
            lesson.hasAnswer !== hasAnswer
          ) {
            lesson.hasAnswer = hasAnswer;
            entry.day = null;
          }
    }
    display(fresh, { scroll: pageOffset() });
    const status = $("view").querySelector(".answer-status-line");
    if (status) status.textContent = "Відповідь збережено";
    return true;
  },
  localView: (node, view) => {
    if (!current || !$("view").contains(node) || historyJump) return;
    if (current.localView === view && !node.matches(".course-browser")) return;
    const split =
      wide.matches &&
      (node.matches(".profile-view") ||
        (node.matches(".course-browser") &&
          typeof view === "number" &&
          !current.localView?.resource));
    if (
      split &&
      !current.localView &&
      node.matches(".profile-view") &&
      view === "info"
    )
      return;
    saveHistoryPosition();
    current = { ...current, localView: view };
    node.restoreLocalView(view, true);
    restorePage(0);
    writeHistory({ push: !split });
  },
  goBack: () => goBack(),
  messengerView: (node) => {
    if (!$("view").contains(node) || lastResult?.value.kind !== "messages")
      return;
    const thread = node.viewMode === "thread";
    const split = wide.matches && node.classList.contains("chat-inbox");
    document.documentElement.classList.toggle("chat-screen", thread || split);
    syncStatus.hidden = thread || split;
    const heading = $("view-title");
    if (thread && node.titleAvatar) {
      heading.replaceChildren(node.titleAvatar, el("span", node.pageTitle));
      node.titleAvatar.loadPhoto?.();
    } else heading.textContent = node.pageTitle;
    $("back").setAttribute(
      "aria-label",
      current.fromLesson
        ? "До уроку"
        : current.fromProfile || current.context === "profile-picker"
          ? "До профілю"
          : wide.matches && current.otherWorkspace && !current.localView
            ? "До розділу «Інше»"
            : thread
              ? "До списку розмов"
              : "Назад",
    );
  },
  readReportYear: async (id, values) => {
    const scope = session.cacheScope;
    const key = "report-year-v1:" + id + ":" + values.SchoolYearID;
    const pendingKey = scope + ":" + key;
    if (reads.has(pendingKey)) return reads.get(pendingKey);
    const task = (async () => {
      const saved = await getView(scope, key).catch(() => null);
      if (scope !== session?.cacheScope) throw Error("Акаунт змінено");
      if (
        saved &&
        (offline || Date.now() - Date.parse(saved.updatedAt) < 600_000)
      )
        return saved;
      if (offline) throw Error("Цей табель ще не збережений офлайн");
      const result = await api("/api/filters", {
        method: "POST",
        data: { resourceId: id, values },
        background: true,
      });
      if (scope !== session?.cacheScope) throw Error("Акаунт змінено");
      const target = {
        type: "resource",
        id: result.navigationResourceId,
        primary: "other",
      };
      memory.put(target, result);
      saveView(scope, key, result).catch(() => {});
      saveView(scope, sectionKey(target), result).catch(() => {});
      return result;
    })().finally(() => reads.delete(pendingKey));
    reads.set(pendingKey, task);
    return task;
  },
  openReport: (result) => {
    const target = {
      type: "resource",
      id: result.navigationResourceId,
      primary: "other",
    };
    memory.put(target, result);
    navigate(target, { direction: 1 }).catch(showError);
  },
  canSend: () => !!session?.authenticated && !offline && navigator.onLine,
  otherAvailability: () => availabilityScope().records,
  warmOther: () => warmOther().catch(() => {}),
  newConversation: () =>
    navigate({
      type: "section",
      id: "messages",
      otherWorkspace: current.otherWorkspace,
      primary: current.primary || "other",
      localView: "contacts",
    }).catch(showError),
  contactConversation: async (person, category, button) => {
    if (button.hasAttribute("aria-busy") || offline || !session?.authenticated)
      return;
    const route = current,
      scope = session.cacheScope,
      version = navigationVersion;
    const active = () =>
      scope === session?.cacheScope &&
      current === route &&
      version === navigationVersion &&
      button.isConnected;
    button.setAttribute("aria-busy", "true");
    try {
      const inbox = { type: "section", id: "messages", primary: "profile" };
      const result = await readTarget(inbox, true, { background: true });
      if (!active()) return;
      if (result.stale || result.value.kind !== "messages") throw Error();
      const entries = recipients(result.value).filter(
        (e) => e.category === category,
      );
      const link = person.message;
      const confirmed = entries.find(
        (e) =>
          link?.sender &&
          e.sender === link.sender &&
          e.option.value === link.recipient,
      );
      if (confirmed)
        return await applyFilter(
          confirmed.form.id,
          recipientValues(confirmed),
          { profileContact: true },
        );
      if (!entries.length) {
        message("School Today не надав доступних одержувачів у цій групі.");
        return;
      }
      // An explicit choice is required if the roster has no verified thread.
      const picker = {
        ...inbox,
        context: "profile-picker",
        localView: "contacts",
        contactCategory: category,
      };
      // This hint only narrows the list. Keep it out of history, the
      // persisted response, and the shared inbox cache.
      memory.put(picker, {
        ...result,
        value: { ...result.value, profileHint: person.name },
      });
      return await navigate(picker);
    } catch (e) {
      if (active()) showError(e);
    } finally {
      button.removeAttribute("aria-busy");
    }
  },
  conversation: (item, model, sidebar = false) => {
    const inWorkspace = current.otherWorkspace && wide.matches;
    const target = {
      type: "resource",
      id: item.id,
      primary: current.primary || "other",
      parentSection: "messages",
      otherWorkspace: current.otherWorkspace,
      fromProfile: current.fromProfile,
      viaInbox: sidebar ? current.viaInbox : !inWorkspace,
    };
    if (item.active && lastResult?.value === model)
      memory.put(target, { ...lastResult, value: model }, offline);
    // A detail switch replaces the current entry even when pendingView
    // clears lastResult during a network read. Back still returns to the list.
    if (sidebar && current.fromLesson) target.fromLesson = true;
    const row = [
      ...$("view").querySelectorAll(".chat-rail [data-thread]"),
    ].find((n) => n.dataset.thread === item.id);
    const previous = $("view").querySelector(".chat-rail [aria-busy]");
    previous?.removeAttribute("aria-busy");
    row?.setAttribute("aria-busy", "true");
    navigate(target, { direction: 1, back: sidebar || inWorkspace })
      .catch(showError)
      .finally(() => row?.removeAttribute("aria-busy"));
  },
  readWallReaction: async (postKey, actionId) => {
    const route = current;
    const scope = session.cacheScope;
    const result = await readTarget(route, true);
    if (scope !== session?.cacheScope || route !== current || result.stale)
      return null;
    const posts = result.value?.posts || [];
    return posts.find(
      (post) =>
        (postKey && post.postKey === postKey) ||
        post.reactions?.some((reaction) => reaction.id === actionId),
    )?.reactions;
  },
  refreshConversation: async (node, update, { background = false } = {}) => {
    const route = current;
    const scope = session.cacheScope;
    if (!route || !$("view").contains(node)) return false;
    const result = await readTarget(route, true, { background });
    if (scope !== session?.cacheScope || route !== current || !node.isConnected)
      return false;
    if (result.stale || result.value?.kind !== "messages")
      throw Error("Не вдалося оновити розмову");
    if (!update(result.value)) return false;
    lastResult = result;
    const list = { type: "section", id: "messages", primary: "other" };
    saveView(scope, sectionKey(list), result).catch(() => {});
    return true;
  },
  prefetchResource: (id) =>
    actions.readResource(id, { background: true }).catch(() => {}),
  readResource: async (
    id,
    { fresh = false, onUpdate, background = false } = {},
  ) => {
    const scope = session.cacheScope,
      target = { type: "resource", id, primary: "other" };
    let result = !fresh && memory.peek(target)?.result;
    if (!result && !fresh) {
      result = await getView(scope, sectionKey(target)).catch(() => null);
      if (scope !== session?.cacheScope) throw Error("Акаунт змінено");
      if (result) memory.put(target, result, offline, { fresh: false });
    }
    if (result && !fresh) {
      const age = Date.now() - Date.parse(result.updatedAt);
      if (
        !offline &&
        navigator.onLine &&
        session.authenticated &&
        (result.stale || !Number.isFinite(age) || age < 0 || age >= memory.ttl)
      ) {
        readTarget(target, false, { background: true })
          .then((answer) => {
            if (
              scope === session?.cacheScope &&
              session.authenticated &&
              !answer.stale
            )
              onUpdate?.(answer.value);
          })
          .catch(() => {});
      }
    } else if (!offline && navigator.onLine)
      result = await readTarget(target, fresh, { background });
    if (scope !== session?.cacheScope || !result)
      throw Error("Дані недоступні");
    return result.value;
  },
  homeworkState: (ref) => ({
    ...homeworkState(session?.cacheScope, ref),
    enabled: preferences.markHomework !== false,
  }),
  showNextHomework: () => preferences.showNextHomework !== false,
  toggleHomework: (ref) => {
    if (
      !(session?.authenticated || offline) ||
      preferences.markHomework === false
    )
      return;
    toggleHomework(api, session.cacheScope, ref).catch(showError);
  },
  admin: () =>
    navigate(
      { type: "local", id: "admin", primary: "profile" },
      { direction: 1 },
    ).catch(showError),
  laboratory: () =>
    navigate(rootTarget("laboratory"), { direction: 1 }).catch(showError),
  navigationStyle: () => nav(session.sections),
  diaryWeek: changeDiaryWeek,
  shiftWeek: (direction, edgeDay) => {
    if ((lessonSheet.open && !dockedLesson()) || pendingConfirmation) return;
    const model = lastResult?.value;
    if (model?.kind !== "daybook") return;
    const index = model.weeks.findIndex((w) => w.value === model.selectedWeek);
    changeDiaryWeek(model.weeks[index + direction], { edgeDay });
  },
  weekends: () => preferences.showWeekends,
  openDate: (date) =>
    openTab(rootTarget("daybook"), { launchDay: date, direction: -1 }),
  onboarding: openOnboarding,
  settings: (id) =>
    navigate(
      { type: "local", id, primary: "profile" },
      {
        direction: 1,
        initialScroll: 0,
        back:
          wide.matches &&
          !!settingsTitles[current?.id] &&
          current.id !== "settings",
      },
    ).catch(showError),
  personalWeek: (date) => showPersonalWeek(date).catch(showError),
  addPersonal: (date) => editPersonal(null, "create", date),
  editPersonal: (lesson, mode) => editPersonal(lesson, mode),
  tab: (id) => {
    if (id === "daybook" && current?.fromLesson) return goBack();
    if (id === "laboratory") {
      actions.laboratory();
      return;
    }
    const order = ["daybook", "diary", "other", "profile"];
    const direction = Math.sign(
      order.indexOf(id) -
        order.indexOf(primaryFor(current || { id: "daybook" })),
    );
    if (
      pendingTabIntent?.version === navigationVersion &&
      id !== "diary" &&
      primaryFor(current || {}) === id
    ) {
      const target = id === "daybook" ? { ...current } : rootTarget(id);
      delete target.lesson;
      openTab(target, { direction: 0 });
      return;
    }
    if (id === "diary") {
      const target = {
        ...((primaryFor(current || {}) === "diary"
          ? current
          : memory.tabs.get(id)) || rootTarget(id)),
      };
      delete target.subject;
      delete target.gradeTarget;
      delete target.lesson;
      openTab(target, {
        direction: primaryFor(current || {}) === "diary" ? -1 : direction,
      });
      return;
    }
    if (id === "profile") {
      if (current?.id !== "profile" || current?.localView)
        openTab(rootTarget(id), { direction });
      return;
    }
    if (current && primaryFor(current) === id) {
      if (current.lesson) {
        actions.closeLesson();
        return;
      }
      if (
        (id === "other" && current.id !== "other") ||
        (id === "profile" && current.id !== "profile")
      )
        openTab(rootTarget(id));
      return;
    }
    openTab(
      id === "daybook" ? memory.tabs.get(id) || rootTarget(id) : rootTarget(id),
      { direction },
    );
  },
  section: (id) =>
    navigate(
      {
        type: ["other", "laboratory"].includes(id) ? "local" : "section",
        id,
        otherWorkspace:
          standaloneSection({ id }) &&
          (current?.id === "other" ||
            document.documentElement.dataset.panes === "other"),
        primary: ["daybook", "diary", "profile", "other"].includes(id)
          ? id
          : primaryFor(current || { id: "other" }),
      },
      {
        back:
          wide.matches &&
          current &&
          primaryFor(current) === "other" &&
          current.id !== "other" &&
          current.type === "section" &&
          !standaloneSection({ id }) &&
          !standaloneSection(current),
      },
    ).catch(showError),
  day: (date) => {
    if (!current || !lastResult) return;
    if (dockedLesson() && current.day !== date) {
      return navigate(
        { ...current, day: date, lesson: undefined, lessonOffset: undefined },
        { reset: true, initialScroll: 0 },
      ).catch(showError);
    }
    if (current.day === date) return;
    const days = lastResult.value.days;
    const direction = Math.sign(
      days.findIndex((d) => (d.date || d.key) === date) -
        days.findIndex((d) => (d.date || d.key) === current.day),
    );
    current = { ...current, day: date };
    const visible = calendarDays(
      lastResult.value,
      preferences.showWeekends,
      date,
    );
    const root = $("view").firstElementChild;
    const displayed = [...root.querySelectorAll(".date-button[data-day]")].map(
      (b) => b.dataset.day,
    );
    if (visible.map((d) => d.date || d.key).join("|") !== displayed.join("|")) {
      memory.views.delete(routeKey(current));
      display(lastResult, { scroll: 0 });
    } else updateDaybook(root, lastResult.value, actions, date);
    scheduleAttachments();
    restorePage(0);
    memory.remember(
      current,
      $("view").firstElementChild,
      lastResult,
      pageOffset(),
    );
    memory.tabs.set(primaryFor(current), { ...current });
    writeHistory();
    motion(document.querySelector(".lesson-list"), {
      direction,
      kind: "day",
    });
  },
  shiftDay: (direction) => {
    if (
      !current ||
      !lastResult ||
      (lessonSheet.open && !dockedLesson()) ||
      pendingConfirmation ||
      actionBusy ||
      $("refresh").disabled
    )
      return;
    const model = lastResult.value;
    if (model.kind !== "daybook") return;
    const day = selectedDay(model, current.day);
    const days = calendarDays(model, preferences.showWeekends, current.day);
    const next = days[days.indexOf(day) + direction];
    if (next) {
      actions.day(next.date || next.key);
      return;
    }
    actions.shiftWeek(direction, direction > 0 ? "first" : "last");
  },
  lesson: (key) => {
    if (dockedLesson() && !lessonMotion.closing) {
      const lesson = lastResult.value.days
        .flatMap((day) => day.lessons)
        .find((item) => item.key === key);
      if (!lesson || key === panelKey) return;
      current = { ...current, lesson: key, lessonOffset: 0 };
      attachmentFiles.closeDetail();
      openLessonPanel(lesson);
      writeHistory();
      motion($("lesson-content"), { kind: "settle" });
      return;
    }
    return navigate({ ...current, lesson: key }).catch(showError);
  },
  closeLesson: (event) => {
    if (lessonDismissal) return lessonDismissal;
    const route = current,
      dismissalVersion = navigationVersion;
    lessonDismissal = closeLessonPanel({ animate: true, gesture: event?.drag })
      .then(() => {
        if (
          current === route &&
          navigationVersion === dismissalVersion &&
          route?.lesson
        ) {
          focusLessonTrigger(route.lesson);
          goBack();
        }
      })
      .finally(() => {
        lessonDismissal = null;
      });
    return lessonDismissal;
  },
  subject: (subject) =>
    navigate(
      {
        ...current,
        subject,
        gradeTarget: undefined,
      },
      { direction: 1, back: wide.matches },
    ).catch(showError),
  grade: (gradeLink) =>
    navigate(rootTarget("diary"), { gradeLink, direction: 1 }).catch(showError),
  storageScope: () => session.cacheScope,
  clearOffline: async () => {
    const scope = session.cacheScope;
    try {
      await clearCachedViews(scope);
      if (session?.cacheScope !== scope) return false;
      // Keep mounted views with drafts, including local attachments.
      if (![...memory.views.values()].some(({ node }) => hasDraft(node))) {
        attachmentFiles.clear();
        memory.clear();
      } else memory.data.clear();
      clearLaboratoryReads(session);
      diaryWeeks.clear();
      return true;
    } catch {
      return false;
    }
  },
  logout: () => logout(),
  calendarClass: (classId) =>
    navigate({ type: "section", id: "calendar", classId }).catch(showError),
  week: (date) =>
    navigate({ type: "section", id: "timetable", date }).catch(showError),
  image: async (id, file, { thumbnail = false } = {}) => {
    if (thumbnail) return attachmentFiles.image({ ...file, id });
    if (offline) return null;
    const blob = await api(
      "/api/files/" + encodeURIComponent(id) + "?inline=1",
      {
        binary: true,
        background: true,
      },
    );
    const url = URL.createObjectURL(blob);
    setTimeout(() => URL.revokeObjectURL(url), 300_000);
    return url;
  },
  voiceFile: (id, background) => attachmentFiles.voice(id, background),
  wallTeachers: () => actions.profilePortraits("Вчителі", "teacherPhotos"),
  chatClassmates: () =>
    actions.profilePortraits("Однокласники", "classmatePhotos"),
  profilePortraits: async (label, field) => {
    if (offline || !session?.authenticated) return [];
    const scope = session.cacheScope;
    const target = rootTarget("profile");
    const profile =
      memory.peek(target)?.result ??
      (await readTarget(target, false, { background: true }));
    if (session.cacheScope !== scope) return [];
    const teacherList = profile.value?.information?.find(
      (item) => item.label === label,
    );
    if (!teacherList) return [];
    const result = await actions.readResource(teacherList.id, {
      background: true,
      fresh: true,
    });
    return session.cacheScope === scope && result.kind === "profile-contacts"
      ? result[field] || []
      : [];
  },
  warmWallPhotos: (files, isVisible) =>
    attachmentFiles.warmWallPhotos(files, isVisible),
  attachment: (file, files, options) =>
    attachmentFiles.renderFile(file, files ? { files } : undefined, options),
  viewImage: (file, files, options) =>
    attachmentFiles.openImage(file, files, options),
  homeworkAttachments: (lesson, key, options) =>
    attachmentFiles.renderDiscovery(lesson, key, options),
  resource: (id) =>
    navigate({
      type: "resource",
      parentSection:
        current?.type === "section" ? current.id : current?.parentSection,
      id,
      primary: primaryFor(current || { id: "other" }),
    }).catch(showError),
  filter: applyFilter,
  confirmationEnabled: () => importantConfirmationsEnabled(session?.cacheScope),
  setConfirmationEnabled: (enabled) =>
    setImportantConfirmations(session?.cacheScope, enabled),
  async confirmMessageDeletion(count) {
    if (offline || !session?.authenticated || pendingConfirmation || actionBusy)
      return false;
    if (!actions.confirmationEnabled()) return true;
    const outcome = await new Promise((finish) => {
      pendingConfirmation = {
        scope: session.cacheScope,
        route: current,
        finish,
      };
      $("confirmation-notice").textContent =
        count === 1
          ? "Видалити повідомлення?"
          : "Вибраних повідомлень для видалення: " + count + ".";
      $("confirmation").showModal();
    });
    return outcome.outcome === "accepted";
  },
  preview: async (id, values, files, button, local) => {
    if (offline || pendingConfirmation || actionBusy)
      return { outcome: "unavailable" };
    let finish;
    const completion = new Promise((resolve) => {
      finish = resolve;
    });
    const scope = session?.cacheScope;
    const route = current;
    actionBusy = true;
    try {
      let result;
      if (files.length) {
        const form = new FormData();
        form.append("meta", JSON.stringify({ resourceId: id, values, button }));
        for (const f of files) form.append(f.field, f.file);
        result = await api("/api/actions/preview", { method: "POST", form });
      } else
        result = await api("/api/actions/preview", {
          method: "POST",
          data: { resourceId: id, values, button },
        });
      if (scope !== session?.cacheScope || !session?.authenticated)
        return { outcome: "cancelled" };
      if (route !== current) {
        await api("/api/actions/cancel", {
          method: "POST",
          data: { confirmationId: result.confirmationId },
        });
        return { outcome: "cancelled" };
      }
      pendingConfirmation = {
        id: result.confirmationId,
        scope,
        route,
        local,
        finish,
      };
      if (
        !actions.confirmationEnabled() ||
        ["routine", "editable"].includes(result.confirmationCategory) ||
        (result.confirmationCategory === "message-delete" &&
          local?.batchConfirmed)
      ) {
        await submitPending();
        return completion;
      }
      $("confirmation-notice").textContent = result.notice + " " + result.title;
      const preview = el("dl", undefined, "preview-fields");
      const names = {
        Message: "Повідомлення",
        HomeworkAnswer: "Відповідь",
        SendPush: "Сповіщення одержувачу",
        text: "Текст",
        RemovedFiles: "Видалити вкладення",
      };
      for (const f of result.fields) {
        preview.append(
          el("dt", names[f.name] || f.label || f.name),
          el(
            "dd",
            f.displayValue ??
              (Array.isArray(f.value) ? f.value.join(", ") : String(f.value)),
          ),
        );
      }
      for (const f of result.files) {
        preview.append(
          el("dt", "Файл"),
          el("dd", f.name + " · " + Math.ceil(f.size / 1024) + " КБ"),
        );
      }
      $("confirmation-fields").replaceChildren(preview);
      $("confirmation").showModal();
      return completion;
    } catch (e) {
      if (scope === session?.cacheScope && !local?.inline) showError(e);
      return { outcome: "failed", code: e.code };
    } finally {
      actionBusy = false;
    }
  },
  download: async (id, label) => {
    try {
      const blob = await api("/api/files/" + encodeURIComponent(id), {
        binary: true,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = label || "attachment";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      showError(e);
    }
  },
};
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  form.setAttribute("aria-busy", "true");
  $("login-progress").textContent = "Виконується вхід до School Today";
  message("");
  const values = Object.fromEntries(new FormData(form));
  values.RememberMe = form.elements.RememberMe.checked;
  try {
    session = await api("/api/auth/login", { method: "POST", data: values });
    if (session.authenticated) announceAccountChange();
    for (const input of form.querySelectorAll("input:not([type=checkbox])"))
      input.value = "";
    await showSession({ manualLogin: true });
  } catch (e) {
    showError(e);
  } finally {
    for (const key of Object.keys(values)) values[key] = "";
    form.removeAttribute("aria-busy");
    $("login-progress").textContent = "";
    button.disabled = !session?.form?.fields?.length && !session?.authenticated;
  }
});
$("refresh").addEventListener("click", async () => {
  if (
    lastResult?.value.homeworkAnswer &&
    (actionBusy ||
      pendingConfirmation ||
      (hasDraft($("view")) &&
        !window.confirm("Оновити відповідь? Незбережені зміни буде втрачено.")))
  )
    return;
  const chat = $("view").querySelector(".messenger.chat-active");
  if (chat?.refreshThread) {
    refreshButton.disabled = true;
    try {
      await chat.refreshThread();
    } catch (error) {
      showError(error);
    } finally {
      if ($("view").contains(chat)) refreshButton.disabled = false;
    }
    return;
  }
  const laboratoryRoot = $("view").querySelector(".lab-workspace");
  if (current?.id === "laboratory" && laboratoryRoot?.refreshLaboratory) {
    if (laboratoryRoot.beforeLeave && !(await laboratoryRoot.beforeLeave()))
      return;
    laboratoryRoot
      .refreshLaboratory(current.laboratory, { fresh: true })
      .catch(showError);
    return;
  }
  if (lastResult?.value.kind === "daybook") attachmentFiles.refresh();
  if (current)
    navigate(current, { refresh: true, back: true }).catch(showError);
});
function goBack() {
  if (!historyJump && !buttonBack && current?.otherWorkspace) {
    if (lastResult?.value.kind === "messages" && current.type === "resource") {
      if (wide.matches && current.viaInbox && visibleEntry?.depth >= 2) {
        buttonBack = true;
        deferShellReload();
        window.history.go(-2);
        return;
      }
      if (!wide.matches && !current.viaInbox) {
        navigate(
          { ...rootTarget("messages"), primary: "other", otherWorkspace: true },
          { back: true, direction: -1 },
        ).catch(showError);
        return;
      }
    }
  }
  if (!historyJump && !buttonBack && !visibleEntry?.depth) {
    if (lastResult?.value.kind === "performance" && current?.subject)
      return actions.tab("diary");
    if (current?.primary === "other" && current.id !== "other")
      return openTab(rootTarget("other"), { direction: -1 });
    if (current?.id === "profile" && current.localView)
      return openTab(rootTarget("profile"), { direction: -1 });
  }
  if (!historyJump && !buttonBack && visibleEntry?.depth > 0) {
    deferShellReload();
    buttonBack = true;
    window.history.back();
  }
}
$("back").addEventListener("click", goBack);
function cancelPending() {
  pendingConfirmation?.finish?.({ outcome: "cancelled" });
  if (
    pendingConfirmation?.id &&
    pendingConfirmation.scope === session?.cacheScope
  )
    api("/api/actions/cancel", {
      method: "POST",
      data: { confirmationId: pendingConfirmation.id },
    }).catch(showError);
  $("confirmation").close();
  pendingConfirmation = null;
  $("confirmation-fields").replaceChildren();
  $("confirmation-notice").textContent = "";
}
$("cancel-action").addEventListener("click", cancelPending);
$("confirmation").addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelPending();
});
async function submitPending() {
  const pending = pendingConfirmation;
  if (!pending) return;
  if (pending.scope !== session?.cacheScope || pending.route !== current) {
    cancelPending();
    return;
  }
  const { id: confirmationId, scope, route } = pending;
  if (!confirmationId) {
    pendingConfirmation = null;
    $("confirmation").close();
    $("confirmation-notice").textContent = "";
    pending.finish({ outcome: "accepted" });
    return;
  }
  const button = $("confirm-action");
  button.disabled = true;
  actionBusy = true;
  pendingConfirmation = null;
  let outcome = { outcome: "cancelled" };
  try {
    $("confirmation").close();
    pending.local?.start?.();
    const result = await api("/api/actions/confirm", {
      method: "POST",
      data: { confirmationId, confirm: true },
    });
    if (scope !== session?.cacheScope) return;
    outcome = result;
    clearLaboratoryReads(session);
    // Read caches are invalidated, but a locally updated screen keeps its DOM
    // and scroll position. A later visit can still revalidate fresh data.
    if (route !== current) {
      memory.clear();
      diaryWeeks.clear();
      return;
    }
    let updated = false;
    if (result.outcome !== "rejected" && pending.local?.apply) {
      try {
        updated = await pending.local.apply(result);
        if (updated) outcome = { ...result, applied: true };
      } catch {
        outcome = { ...result, refreshFailed: true };
      }
    }
    if (route !== current || scope !== session?.cacheScope) return;
    if (updated || pending.local?.inline || result.outcome === "rejected") {
      if (updated) {
        const node = $("view").firstElementChild;
        memory.data.clear();
        memory.views.clear();
        memory.put(route, lastResult, false);
        memory.remember(route, node, lastResult, pageOffset());
        saveView(scope, sectionKey(route), lastResult).catch(() => {});
      }
    } else {
      memory.clear();
      diaryWeeks.clear();
      if (result.value) display(result);
      else await navigate(route, { refresh: true, back: true });
    }
    if (!pending.local?.inline && !updated)
      message(
        result.outcome === "rejected"
          ? "School Today відхилив дію. Перевір форму."
          : result.completed
            ? "Виконання підтверджено School Today."
            : "School Today повернув відповідь. Успішність зміни потрібно перевірити у даних.",
      );
  } catch (e) {
    outcome = {
      outcome:
        e.code === "action-result-unknown" ||
        e.network ||
        e.status >= 500 ||
        !e.code
          ? "unknown"
          : "failed",
      code: e.code,
    };
    if (scope === session?.cacheScope && !pending.local?.inline) showError(e);
  } finally {
    pending.finish?.(outcome);
    actionBusy = false;
    button.disabled = false;
    $("confirmation-fields").replaceChildren();
    $("confirmation-notice").textContent = "";
  }
}
$("confirm-action").addEventListener("click", submitPending);
async function logout() {
  closeChoice();
  positionPeriods(null);
  settingsAccount = null;
  clearLaboratoryReads(session);
  clearTimeout(backgroundTimer);
  clearTimeout(personalRefreshTimer);
  activitySession(api, null);
  navigationVersion++;
  current = null;
  visibleEntry = null;
  try {
    await api("/api/auth/logout", { method: "POST", data: {} });
    await resetHistory(navigationVersion);
    session.authenticated = false;
    $("workspace").classList.add("login-departure");
    reads.clear();
    await clearPushDevice({ timeoutMs: 1500 }).catch(() => {});
    closeLessonPanel();
    clearLaboratoryReads(session);
    memory.clear();
    diaryWeeks.clear();
    await clearOffline();
    sessionStorage.removeItem("vtodayClient");
    announceAccountChange();
    clientToken = null;
    pendingPush = null;
    session = { authenticated: false };
    $("login-form").reset();
    window.history.replaceState(null, "", "/");
    await showSession();
  } catch (e) {
    showError(e);
  } finally {
    $("workspace").classList.remove("login-departure");
  }
}
$("back").append(icon("back"));
$("refresh").append(icon("refresh"));
$("close-lesson").append(icon("close"));
$("close-lesson").addEventListener("click", actions.closeLesson);
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    dockedLesson() &&
    !document.querySelector("dialog:modal")
  ) {
    event.preventDefault();
    actions.closeLesson();
  }
});
lessonSheet.addEventListener("cancel", (e) => {
  e.preventDefault();
  actions.closeLesson();
});
function announceAccountChange() {
  // A nonce only; no identity, tokens or account data enter localStorage.
  try {
    localStorage.setItem("vtoday-auth-change", crypto.randomUUID());
  } catch {}
}
window.addEventListener("storage", (event) => {
  if (event.key !== "vtoday-auth-change") return;
  navigationVersion++;
  suspendedPage = null;
  clearLaboratoryReads(session);
  memory.clear();
  diaryWeeks.clear();
  closeLessonPanel();
  $("view").replaceChildren();
  $("workspace").hidden = true;
  sessionStorage.removeItem("vtodayClient");
  location.reload();
});
function concealCachedPage() {
  if (suspendedPage) return suspendedPage;
  const status = el("p", "Перевіряємо сеанс…");
  status.setAttribute("role", "status");
  const retry = button("Спробувати ще раз", resumeCachedPage);
  retry.hidden = true;
  const overlay = el("div", undefined, "session-resume");
  overlay.append(status, retry);
  const concealed = [...document.body.children].filter(
    (node) => !node.inert && !node.matches("script"),
  );
  const page = {
    overlay,
    status,
    retry,
    concealed,
    scope: session?.cacheScope,
    admin: session?.admin,
  };
  suspendedPage = page;
  for (const node of concealed) node.inert = true;
  document.documentElement.classList.add("session-resuming");
  document.body.append(overlay);
  return page;
}
async function resumeCachedPage() {
  const page = concealCachedPage();
  if (page.checking) return;
  page.checking = true;
  page.retry.hidden = true;
  page.status.textContent = "Перевіряємо сеанс…";
  deferShellReload();
  try {
    const renewed = await api("/api/session", {
      signal: AbortSignal.timeout(7000),
    });
    if (suspendedPage !== page) return;
    if (
      !renewed.authenticated ||
      renewed.cacheScope !== page.scope ||
      renewed.admin?.available !== page.admin?.available ||
      renewed.admin?.role !== page.admin?.role ||
      renewed.admin?.canBlock !== page.admin?.canBlock ||
      renewed.admin?.canManage !== page.admin?.canManage
    ) {
      location.reload();
      return;
    }
    session = renewed;
    csrf = renewed.csrf;
    if (offline) {
      offline = false;
      offlineControls($("view"), false);
      if (lessonSheet.open) offlineControls($("lesson-content"), false);
      syncStatus.textContent = syncStatus.textContent.replace(/^Офлайн · /, "");
    }
    deferShellReload();
    document.documentElement.classList.remove("session-resuming");
    for (const node of page.concealed) node.inert = false;
    page.overlay.remove();
    suspendedPage = null;
    if (page.traversal) restoreHistoryTraversal(page.traversal);
  } catch (error) {
    if (suspendedPage !== page) return;
    if (error.status === 401 || error.status === 403) {
      location.reload();
      return;
    }
    page.status.textContent = "Не вдалося перевірити сеанс. Перевір з’єднання.";
    page.retry.hidden = false;
  } finally {
    page.checking = false;
  }
}
window.addEventListener("pagehide", (event) => {
  if (event.persisted && (session?.authenticated || offline))
    concealCachedPage();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  if (session?.authenticated || offline) void resumeCachedPage();
  else restorePrivacyTransition();
});
window.navigation?.addEventListener("navigate", (event) => {
  // This is an early signal on Safari 26.2+. There is no need to intercept a
  // same-document traversal or replace the gesture's native animation.
  if (event.navigationType === "traverse" && event.destination.sameDocument)
    deferShellReload();
});
lessonSheet.addEventListener("click", (e) => {
  if (e.target === lessonSheet) actions.closeLesson();
});

keyboardViewport();
window.addEventListener("offline", () => {
  offline = true;
  if (current) {
    message(
      "Офлайн: показано останні збережені дані. Операції запису недоступні.",
    );
    offlineControls($("view"), true);
    if (lessonSheet.open) offlineControls($("lesson-content"), true);
  }
});
function restoreHistoryTraversal(event) {
  deferShellReload();
  const animate = buttonBack && !event.hasUAVisualTransition;
  buttonBack = false;
  if (swipeSnapshots && ownedEntry(event.state)) {
    // WebKit may discard a swipe snapshot at a different offset in manual
    // mode. Leave entries eligible for snapshots, but let the app restore
    // its saved offset after the browser commits a same-document traversal.
    window.history.scrollRestoration = "manual";
    requestAnimationFrame(() => {
      window.history.scrollRestoration = "auto";
    });
  }
  if (historyJump) {
    const jump = historyJump;
    historyJump = null;
    jump.resolve();
    return;
  }
  if (!(session?.authenticated || offline)) return;
  if (suspendedPage) {
    suspendedPage.traversal = event;
    return;
  }
  const entry = appEntry(event.state);
  if (!entry || entry.branch !== historyBranch) {
    // Tab changes leave a native Forward entry until the next drill-down.
    if (entry?.depth) void moveHistory(-entry.depth);
    else writeHistory();
    return;
  }
  if (animate) message("");
  const previous = current;
  // In a split view the diary can scroll while the detail is open. Returning
  // from that detail must not jump to the position at which it was opened.
  if (
    previous?.lesson &&
    wide.matches &&
    !entry.target.lesson &&
    previous.day === entry.target.day &&
    routeKey(previous) === routeKey(entry.target)
  )
    entry.scroll = pageOffset();
  if (
    previous &&
    routeKey(previous) === routeKey(entry.target) &&
    previous.lesson === entry.target.lesson &&
    previous.localView !== entry.target.localView
  ) {
    const node = $("view").querySelector(
      ".messenger,.report-browser,.course-browser,.profile-view",
    );
    if (node?.restoreLocalView) {
      current = { ...entry.target };
      node.restoreLocalView(current.localView, animate);
      restorePage(entry.scroll || 0);
      adoptHistoryEntry(entry);
      return;
    }
  }
  const cached = memory.views.get(routeKey(entry.target));
  const latest = memory.peek(entry.target);
  if (
    cached &&
    !suspendedPage &&
    (session.authenticated || offline) &&
    (!latest || latest.result === cached.result || hasDraft(cached.node)) &&
    !["laboratory", "admin"].includes(previous?.id) &&
    !["laboratory", "admin"].includes(entry.target.id)
  ) {
    // Present the already rendered screen while WebKit is handing off its
    // snapshot. No session, storage, router, or replaceState round trip.
    navigationVersion++;
    diaryWeeks.cancelQueued();
    stashView();
    closeLessonPanel();
    current = { ...entry.target };
    $("refresh").disabled = false;
    display(cached.result, {
      direction: Math.sign(entry.depth - (visibleEntry?.depth || 0)),
      animate,
      scroll: entry.scroll,
      preserveFilters: true,
      deferMaintenance: !animate,
    });
    adoptHistoryEntry(entry);
    restoreLessonFocus(previous);
    return;
  }
  navigate(entry.target, {
    back: true,
    returnEntry: entry,
    quiet: !animate,
    direction: Math.sign(entry.depth - (visibleEntry?.depth || 0)),
  })
    .then(() => restoreLessonFocus(previous))
    .catch((error) => {
      if (visibleEntry && appEntry()?.depth === entry.depth)
        void moveHistory(visibleEntry.depth - entry.depth);
      showError(error);
    });
}
window.addEventListener("popstate", restoreHistoryTraversal);
function restoreLessonFocus(previous) {
  if (
    previous?.lesson &&
    current &&
    !current.lesson &&
    current.day === previous.day &&
    routeKey(current) === routeKey(previous) &&
    !document.querySelector("dialog[open]")
  )
    focusLessonTrigger(previous.lesson);
}
async function cachedLaunch() {
  const scope = await offlineScope().catch(() => null);
  if (!scope) return false;
  const savedDiary = await getView(scope, "section:daybook").catch(() => null);
  if (!savedDiary?.value) return false;
  session = { cacheScope: scope, authenticated: false };
  authenticatedScope = scope;
  offline = true;
  $("login").hidden = true;
  window.vTodayAppearance?.syncChrome?.();
  document.querySelector(".skip-link").href = "#view";
  $("workspace").hidden = false;
  $("app-header").hidden = false;
  nav(
    Object.keys(labels)
      .filter((id) => id !== "other")
      .map((id) => ({
        id,
        title: labels[id],
        available: true,
      })),
  );
  const [savedPreferences, savedPush] = await Promise.all([
    getPreferences(scope).catch(() => ({ showWeekends: false })),
    getPushPreferences(scope).catch(() => null),
    primePersonal(scope),
  ]);
  accountSettings().push.preview(savedPush);
  preferences = savedPreferences;
  if (savedDiary.value.kind === "daybook") diaryTemplate = savedDiary.value;
  await navigateLaunch().catch(showError);
  if (validatingSession && navigator.onLine)
    message("Збережені дані · перевіряємо сеанс…");
  return true;
}
let restoredShell = false;
try {
  if (boot.session) session = boot.session;
  else {
    validatingSession = true;
    // Attach both handlers immediately; offline IndexedDB can finish later
    // than an authentication rejection without causing an unhandled promise.
    const recovery = api("/api/session").then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    restoredShell = await cachedLaunch();
    const result = await recovery;
    validatingSession = false;
    if (result.error) throw result.error;
    session = result.value;
  }
  await showSession();
  if (restoredShell && session.authenticated && current) {
    message("");
    navigate(current, { back: true, quiet: true }).catch(showError);
  }
} catch (e) {
  validatingSession = false;
  if (
    e.code === "local-session-required" &&
    boot.clientToken &&
    clientToken !== boot.clientToken
  ) {
    clientToken = boot.clientToken;
    sessionStorage.setItem("vtodayClient", clientToken);
    try {
      session = await api("/api/session");
      await showSession();
    } catch (error) {
      showError(error);
    }
  } else if (e.network) {
    if (!restoredShell) restoredShell = await cachedLaunch();
    if (!restoredShell) {
      session = { authenticated: false };
      $("login").hidden = true;
      window.vTodayAppearance?.syncChrome?.();
      document.querySelector(".skip-link").href = "#view";
      $("workspace").hidden = false;
      $("app-header").hidden = false;
    }
    message("Сервер недоступний. Можна відкрити раніше збережені розділи.");
  } else if (
    restoredShell &&
    [
      "local-session-required",
      "session-expired",
      "vtoday-access-blocked",
    ].includes(e.code)
  ) {
    session.authenticated = false;
    await showSession();
  } else showError(e);
}
async function openPush(id) {
  if (!/^[a-f0-9]{32}$/.test(id || "")) return;
  if (!session?.authenticated) {
    pendingPush = id;
    return;
  }
  if (document.getElementById("personal-editor")?.open) {
    pendingPush = id;
    return;
  }
  try {
    const target = await api("/api/push/open", {
      method: "POST",
      data: { id },
    });
    if (target.resourceId) await actions.resource(target.resourceId);
    else {
      await navigate(
        {
          ...rootTarget(target.section || "notifications"),
          day: target.day,
          date: target.date,
        },
        { refresh: true, gradeLink: target.gradeLink },
      );
      const model = lastResult?.value;
      if (
        target.week &&
        model?.kind === "daybook" &&
        model.selectedWeek !== target.week &&
        model.weekFilter
      ) {
        const offered = model.weeks.find(
          (w) => w.value === target.week && !w.disabled,
        );
        const day = validDate(target.day) ? target.day : offered?.date;
        if (day) await openDiaryWeek(diaryWeekTarget(model, day));
      }
      if (
        target.day &&
        lastResult?.value?.days?.some((d) => d.date === target.day)
      )
        actions.day(target.day);
    }
  } catch {
    message(
      "Сповіщення вже недоступне або належить попередньому входу. Онови потрібний розділ.",
    );
  }
}
async function consumePushLaunch() {
  const id = pendingPush;
  pendingPush = null;
  window.history.replaceState(
    window.history.state,
    "",
    location.pathname + location.hash,
  );
  await openPush(id);
}
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.type === "push-open") openPush(event.data.id).catch(() => {});
});
window.addEventListener("personal-editor-closed", () => {
  if (pendingPush && session?.authenticated)
    consumePushLaunch().catch(() => {});
});
function markToday() {
  const today = todayISO();
  if (today !== attachmentToday) scheduleAttachments();
  for (const b of document.querySelectorAll(".date-button")) {
    const current = b.dataset.day === today;
    b.classList.toggle("today", current);
    if (current) b.setAttribute("aria-current", "date");
    else b.removeAttribute("aria-current");
  }
}
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || suspendedPage) return;
  if (session?.authenticated)
    flushHomework(api, session.cacheScope).catch(showError);
  markToday();
  if (session?.authenticated) await syncPreferences();
  if (
    !session?.authenticated ||
    offline ||
    lastResult?.value.kind !== "daybook" ||
    document.getElementById("personal-editor")?.open
  )
    return;
  const scope = session.cacheScope,
    route = current;
  try {
    const state = await loadPersonal(api, scope, { background: true });
    if (current !== route || session.cacheScope !== scope || document.hidden)
      return;
    const value = mergePersonal(lastResult.value, state);
    if (value === lastResult.value) return;
    const result = { ...lastResult, value };
    display(result, { scroll: pageOffset() });
    memory.put(current, result, false);
  } catch {}
});
setInterval(markToday, 60_000);
window.addEventListener("vtoday-homework-change", (event) => {
  if (event.detail.scope === session?.cacheScope)
    refreshHomeworkUI(document, actions);
});
window.addEventListener("online", () => {
  if (suspendedPage) {
    void resumeCachedPage();
    return;
  }
  (async () => {
    const scope = session?.cacheScope;
    if (!scope) return;
    if (!session.authenticated) {
      const recovered = await api("/api/session");
      if (session?.cacheScope !== scope) return;
      if (!recovered.authenticated || recovered.cacheScope !== scope) {
        session = recovered;
        await showSession();
        return;
      }
      session = recovered;
      csrf = recovered.csrf;
      authenticatedScope = recovered.cacheScope;
    }
    offline = false;
    offlineControls($("view"), false);
    const settings = $("view").querySelector(".settings-view");
    if (settings) mountAccountSettings(settings);
    await flushHomework(api, scope);
  })().catch(showError);
});
// Synchronize the viewed section only; no background writes or whole-account crawl.
setInterval(async () => {
  if (
    syncing ||
    document.hidden ||
    offline ||
    !session?.authenticated ||
    !["section", "diary-week"].includes(current?.type) ||
    !["daybook", "timetable", "notifications"].includes(current.id) ||
    pendingConfirmation ||
    actionBusy ||
    lessonSheet.open ||
    document.getElementById("personal-editor")?.open ||
    $("refresh").disabled ||
    $("view").contains(document.activeElement) ||
    [...$("view").querySelectorAll("input")].some(
      (i) => i.value !== i.defaultValue,
    )
  )
    return;
  syncing = true;
  try {
    await navigate(current, { refresh: true, back: true, quiet: true });
  } catch (e) {
    showError(e);
  } finally {
    syncing = false;
  }
}, 120_000);
