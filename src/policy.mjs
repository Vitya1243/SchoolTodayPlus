import { AppError } from "./errors.mjs";
export const SCHOOL_ORIGIN = "https://school-today.com";
export const SECTIONS = [
  ["profile", "Профіль", "/Profile"],
  ["timetable", "Розклад", "/Timetable/PupilTimetable"],
  ["diary", "Журнал та оцінки", "/Diary/PupilDiary"],
  ["daybook", "Щоденник", "/PupilDaybook"],
  ["tasks", "Домашні завдання", "/PupilLessonTask"],
  ["lessons", "Уроки", "/PupilLesson"],
  ["calendar", "Календар", "/Calendar/Calendar"],
  ["messages", "Повідомлення", "/Messages"],
  ["notifications", "Сповіщення", "/Notifications"],
  ["news", "Новини", "/SchoolNews"],
  ["wall", "Стіна класу", "/ClassWall"],
  ["polls", "Опитування", "/SchoolPolls"],
  ["courses", "Курси", "/Course"],
  ["ebooks", "Е-бібліотека", "/ElectronicLibrary"],
  ["library", "Бібліотека", "/Library"],
  ["my-library", "Моя бібліотека", "/LibraryResources/MyLibrary"],
  ["evaluation", "Свідоцтво досягнень", "/PupilEvaluation"],
  ["timesheet", "Табель", "/PupilTimesheet"],
  ["points", "Заохочення", "/PupilPoints"],
  ["workshops", "Гуртки", "/Workshops/WorkshopSelection"],
  ["meals", "Харчування", "/MenuPupilOverview/PupilOverview"],
].map(([id, title, path]) => ({ id, title, path }));
const forbidden =
  /(?:^|\/)(?:Account\/)?(?:Logout|Disconnect|Connect|AccessConnect|Delete|Remove|Save|Send|Ignore|MarkAllRead|MarkRead|Subscribe|Unsubscribe|Synchronize|SyncGoogle|SyncMicrosoft|Move|Pay|Order|Buy|Start|Finish|Submit|Accept|Cancel|SelectUser|SelectSchool|LoginWithQRCode|LoginWith|ExternalLogin|Reset|ChangePassword|Register|EditCalendar|EditMeeting|EditWorkday|AddReaction|RemoveReaction)[A-Za-z]*(?:\/|$)/i;
// Positive catalogue. Unknown source links are recorded but never requested automatically.
const verifiedReads = new Set([
  "/Report/PupilTimesheetExport",
  "/Report/ClassPupilEvaluationExport",
  "/Report/GetExportStatus",
  "/Report/GetReport",
  "/Manuals",
  "/ElectronicLibrary/List",
  "/Messages/SendMessage",
  "/ClassWall/Comments",
  "/SchoolNews/View",
  "/PupilPoints/History",
  "/UserTask/Details",
  "/Workshops/GetWorkshopSelectList",
  ...SECTIONS.map((s) => s.path),
  "/Account/Login",
  "/",
  "/Course/Item",
  "/Course/LessonViewPartial",
  "/Course/TestViewPartial",
  "/MenuOverview",
  "/PupilPresence",
  "/PupilReport",
  "/ChatMessages",
  "/PupilLesson/LessonView",
  "/PupilLesson/HomeworkAnswer",
  "/Messages/LoadMore",
  "/api/Notifications/Recent",
  "/api/Notifications/History",
  "/Timetable/LessonView",
  "/ClassWall/LoadMore",
  "/api/Notifications/UnreadCount",
  "/api/GeneralApi/GetMenuCounts",
  "/api/TimetableApi/GetTimetableByPupil",
  "/api/TimetableApi/GetClasses",
  "/api/CalendarApi/GetClasses",
  "/api/CalendarApi/GetCalendarByClass",
  "/api/CalendarApi/GetCalendarEventTasks",
  "/Profile/ProfileCardPartial",
  "/Notifications",
]);
export function reportRead(url) {
  if (["/Report/GetExportStatus", "/Report/GetReport"].includes(url.pathname))
    return (
      [...url.searchParams].length === 1 &&
      /^[A-Za-z0-9_-]{1,128}$/.test(url.searchParams.get("id") || "")
    );
  const fields =
    url.pathname === "/Report/PupilTimesheetExport"
      ? ["pupilid", "yearid", "converttopdf"]
      : url.pathname === "/Report/ClassPupilEvaluationExport"
        ? [
            "pupilid",
            "schoolyearid",
            "schoolperiodid",
            "classid",
            "converttopdf",
          ]
        : null;
  if (!fields) return false;
  const seen = new Set();
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase();
    if (
      !fields.includes(name) ||
      seen.has(name) ||
      !(name === "converttopdf"
        ? /^(true|false)$/i.test(value)
        : /^\d+$/.test(value))
    )
      return false;
    seen.add(name);
  }
  return seen.has("pupilid") && seen.has(fields[1]);
}
const profileContactPath =
  /^\/ProfileModule\/(?:PupilTeachersPartial|PupilClassPupilsPartial|PupilParentsPartial)\/([1-9]\d*)$/;
export function profileContactRead(url) {
  return (
    profileContactPath.test(url.pathname) &&
    url.searchParams.getAll("type").length === 1 &&
    url.searchParams.get("type") === "5" &&
    [...url.searchParams.keys()].every((key) => key === "type")
  );
}
export const messageModalPath =
  /^\/Messages\/(EditMessage|DeleteMessage)\/([1-9]\d{0,23})$/;

export function knownReadPath(path) {
  return (
    verifiedReads.has(path) ||
    messageModalPath.test(path) ||
    profileContactPath.test(path) ||
    /^\/Persons\/EditPhoto\/\d+$/.test(path) ||
    (/^\/(?:vendor|js|images|css|uploads|Upload|Files|ObjectFiles)\//.test(
      path,
    ) &&
      /\.(?:js|css|svg|png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|zip|mp[34]|wav|webm|ogg|m4a)$/i.test(
        path,
      ))
  );
}
export function readUrl(value, base = SCHOOL_ORIGIN) {
  let url;
  try {
    url = new URL(value, base);
  } catch {
    throw new AppError("invalid-source-url");
  }
  if (
    url.protocol !== "https:" ||
    url.origin !== SCHOOL_ORIGIN ||
    url.username ||
    url.password
  )
    throw new AppError("external-source-not-proxied");
  const messageModal = messageModalPath.test(url.pathname) && !url.search;
  if (
    !messageModal &&
    !reportRead(url) &&
    ((forbidden.test(url.pathname) &&
      url.pathname !== "/Messages/SendMessage") ||
      /(?:Payment|MealOrder|Export|ExportStatus|GetReport|Generate|Create|AddTimetable)/i.test(
        url.pathname,
      ))
  )
    throw new AppError("confirmation-required-for-source-action", 409);
  if (
    !knownReadPath(url.pathname) ||
    (url.pathname === "/api/CalendarApi/GetClasses" && url.search) ||
    (messageModalPath.test(url.pathname) && !messageModal)
  )
    throw new AppError("unclassified-source-route", 409);
  if (
    url.pathname === "/ElectronicLibrary/List" &&
    url.search &&
    !/^\?page=(?:[1-9]|1\d|2[0-4])$/.test(url.search)
  )
    throw new AppError("unclassified-source-route", 409);
  if (url.pathname.startsWith("/Report/") && !reportRead(url))
    throw new AppError("unclassified-source-route", 409);
  if (url.pathname.startsWith("/ProfileModule/") && !profileContactRead(url))
    throw new AppError("unclassified-source-route", 409);
  for (const [key, value] of url.searchParams)
    if (
      /token|password|secret/i.test(key) ||
      (!/^senderid$/i.test(key) &&
        /delete|remove|ignore|send|save|markread|markasread|markallread|subscribe|payment|order/i.test(
          key,
        )) ||
      (/^(?:action|operation|op|command|cmd|method)$/i.test(key) && value)
    )
      throw new AppError("unclassified-query-action", 409);
  url.hash = "";
  return url;
}
export function externalUrl(value, base = SCHOOL_ORIGIN) {
  try {
    const u = new URL(value, base);
    return ["http:", "https:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function mutationAllowed(path) {
  if (/^\/Persons\/EditPhoto\/\d+$/.test(path)) return true;
  if (
    /Payment|Meal|Account|TimetableOperation|CalendarApi|DiaryApi|PersonApi|SchoolAccess|SchoolSubscription/i.test(
      path,
    )
  )
    return false;
  return /^\/(?:PupilLesson(?:Task)?\/|Messages\/|api\/MessageApi\/|api\/Notifications\/(?:MarkAllRead|MarkRead)|ClassWall\/|SchoolPolls\/|Course\/)/.test(
    path,
  );
}
export function readPostAllowed(url) {
  if (url.pathname === "/Timetable/LessonView")
    return (
      ["lessonID", "lessonType"].every(
        (k) =>
          url.searchParams.getAll(k).length === 1 &&
          /^\d+$/.test(url.searchParams.get(k)),
      ) &&
      ![0, 3].includes(Number(url.searchParams.get("lessonType"))) &&
      Number(url.searchParams.get("lessonID")) > 0 &&
      [...url.searchParams.keys()].every((k) =>
        ["lessonID", "lessonType"].includes(k),
      )
    );
  if (url.pathname === "/Workshops/GetWorkshopSelectList")
    return [...url.searchParams.keys()].every(
      (k) => k === "_" && /^\d+$/.test(url.searchParams.get(k)),
    );
  return (
    url.pathname === "/Messages/LoadMore" &&
    ["senderID", "recipientID", "lastID"].every(
      (k) =>
        url.searchParams.getAll(k).length === 1 &&
        /^-?\d+$/.test(url.searchParams.get(k)),
    ) &&
    [...url.searchParams.keys()].every((k) =>
      ["senderID", "recipientID", "lastID"].includes(k),
    )
  );
}
export function validateOwnPupil(url, ownId) {
  const profile =
    url.pathname.match(profileContactPath) ||
    url.pathname.match(/^\/Persons\/EditPhoto\/(\d+)$/);
  if (profile && (!ownId || profile[1] !== String(ownId)))
    throw new AppError("other-pupil-not-allowed", 403);
  for (const [key, value] of url.searchParams)
    if (/^pupilid$/i.test(key) && (!ownId || value !== ownId))
      throw new AppError("other-pupil-not-allowed", 403);
}
export function safeRoute(path) {
  return path
    .split("?")[0]
    .replace(
      /\/[^/]+\.(?:pdf|docx?|xlsx?|pptx?|zip|svg|png|jpe?g|gif|webp|mp[34]|wav)$/i,
      "/<file>",
    )
    .replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, "<id>")
    .replace(/\d+/g, "<n>");
}
