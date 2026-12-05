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

// Resolve the current class from a fresh, verified diary, then require the
// offered class and a unique match in that class's roster.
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
    client.ownPupil !== ownPupil
  )
    fail();
  const pupil = own[0];
  // School Today also serves a selector-only roster (id + fullName). Use it
  // to confirm membership in the verified class, with no pupil dates to return.
  const selector =
    Object.keys(pupil).length === 2 &&
    Object.hasOwn(pupil, "fullName") &&
    typeof pupil.fullName === "string";
  if (!selector && String(pupil.classID) !== classId) fail();
  return {
    pupil: { startDate: date(pupil.startDate), ...timestamps(pupil) },
    class: timestamps(matches[0]),
  };
}
