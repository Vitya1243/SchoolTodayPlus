import { SCHOOL_ORIGIN } from "./policy.mjs";
import { AppError } from "./errors.mjs";
const studentDestinations = {
  0: "/Messages",
  1: "/SchoolNews",
  2: "/SchoolPolls",
  3: "/MenuPupilOverview/PupilOverview",
  5: "/PupilEvaluation",
  6: "/Calendar/Calendar",
  7: "/PupilDaybook",
  8: "/PupilReport",
  11: "/ChatMessages",
  12: "/PupilPresence",
  13: "/PupilDaybook",
  14: "/PupilDaybook",
  15: "/ClassWall",
  17: "/PupilPoints",
  18: "/PupilLessonTask",
  19: "/Library",
  20: "/PupilEvaluation",
};
const cardDestinations = {
  4: "/PupilDaybook",
  7: "/PupilDaybook",
  10: "/Calendar/Calendar",
  15: "/PupilLessonTask",
  16: "/PupilLessonTask",
  21: "/Library",
  22: "/PupilPoints",
};
export function notificationItems(items, s) {
  let unsupported = 0;
  for (const item of items) {
    try {
      const d = JSON.parse(item.navigationJson || "{}");
      let url;
      if (d.Url) {
        const explicit = new URL(d.Url, SCHOOL_ORIGIN);
        if (explicit.origin === SCHOOL_ORIGIN) url = explicit.href;
      }
      if (
        !url &&
        item.pushType === 0 &&
        d.MessageGroupToId &&
        d.MessageGroupFromId
      )
        url =
          "/Messages?senderID=" +
          d.MessageGroupToId +
          "&recipientID=" +
          d.MessageGroupFromId;
      if (!url && item.pushType === 1 && d.NewsId)
        url = "/SchoolNews/View?id=" + d.NewsId;
      if (!url && item.pushType === 2 && d.PollId)
        url = "/SchoolPolls?pollID=" + d.PollId;
      if (!url && d.CardListType)
        url = cardDestinations[Number(d.CardListType)];
      if (!url && item.pushType === 11 && d.ChatId)
        url = "/ChatMessages?chatID=" + d.ChatId;
      if (!url && item.pushType === 15 && d.ClassId)
        url = "/ClassWall?classid=" + d.ClassId;
      if (
        !url &&
        item.pushType === 8 &&
        String(d.PupilId) === String(s.client.ownPupil)
      )
        url =
          "/PupilReport?pupilid=" +
          d.PupilId +
          (d.ClassId ? "&classid=" + d.ClassId : "");
      url ||= studentDestinations[item.pushType];
      if (url)
        item.resourceId = s.resources.add(url, { title: "Джерело сповіщення" });
      else unsupported++;
    } catch {
      unsupported++;
    }
  }
  return { items, unsupported };
}
export async function notificationsHistory(
  features,
  s,
  url = "/api/Notifications/History",
) {
  const data = await features.json(s, url);
  if (!Array.isArray(data.items) || typeof data.hasMore !== "boolean")
    throw new AppError("notification-history-schema-unexpected", 502);
  const mapped = notificationItems(data.items, s);
  let moreResourceId;
  if (data.hasMore && data.items.length) {
    const cursor = data.items.at(-1).id;
    if (Number.isSafeInteger(cursor) && cursor > 0)
      moreResourceId = s.resources.add(
        "/api/Notifications/History?beforeId=" + cursor,
        { kind: "notification-page", title: "Попередні сповіщення" },
      );
  }
  return {
    kind: "notifications",
    title: "Історія сповіщень",
    items: mapped.items,
    moreResourceId,
    metadata: {
      itemCount: data.items.length,
      hasMore: data.hasMore,
      unsupportedNavigation: mapped.unsupported,
    },
  };
}
