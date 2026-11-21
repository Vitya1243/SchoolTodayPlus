import * as cheerio from "cheerio";
import { parseDiary } from "../server-prototype/adapter.mjs";
import { AppError } from "./errors.mjs";

const fail = () => {
  throw new AppError("laboratory-own-record-unresolved", 409);
};
const id = (value) => /^[1-9]\d*$/.test(String(value || ""));
const date = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T/.test(value) &&
  Number(value.slice(0, 4)) >= 1900 &&
  Number.isFinite(Date.parse(value))
    ? value
    : null;
const timestamps = (model) => ({
  dateCreated: date(model.dateCreated),
  dateModified: date(model.dateModified),
});
const json = (response) => {
  if (response.status !== 200 || !response.contentType.includes("json")) fail();
  try {
    return JSON.parse(response.text);
  } catch {
    fail();
  }
};

// No caller-supplied IDs. Resolve the current class from a fresh, verified diary,
// then require both the offered class and the returned pupil relationship.
// Rich upstream models stay on the server; return only these five dates.
export async function readOwnRecord(client) {
  if (!id(client.ownPupil)) fail();
  const ownPupil = client.ownPupil;
  const diary = await client.request("/Diary/PupilDiary");
  if (parseDiary(diary.text).pupilId !== ownPupil) fail();
  const $ = cheerio.load(diary.text);
  const select = $('select[name="ClassID"]');
  if (select.length !== 1) fail();
  const options = select.find("option");
  const selected = options.filter("[selected]");
  const option =
    selected.length === 1 ? selected : options.length === 1 ? options : null;
  const classId = option?.attr("value");
  if (!id(classId)) fail();
  const classesUrl = "/api/TimetableApi/GetClasses";
  client.registerRead(classesUrl);
  const classes = json(await client.request(classesUrl));
  if (!Array.isArray(classes)) fail();
  const matches = classes.filter((c) => String(c?.id) === classId);
  if (matches.length !== 1 || matches[0].isDeleted === true) fail();
  const pupils = json(
    await client.request("/api/TimetableApi/GetPupils?ClassId=" + classId, {
      pupilModelClass: classId,
      redirect: false,
    }),
  );
  if (!Array.isArray(pupils)) fail();
  const own = pupils.filter((p) => String(p?.id) === ownPupil);
  if (
    own.length !== 1 ||
    own[0].isDeleted === true ||
    String(own[0].classID) !== classId ||
    client.ownPupil !== ownPupil
  )
    fail();
  return {
    pupil: { startDate: date(own[0].startDate), ...timestamps(own[0]) },
    class: timestamps(matches[0]),
  };
}
