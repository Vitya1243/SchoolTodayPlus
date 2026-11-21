import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';

export const SCHOOL_ORIGIN = 'https://school-today.com';
const GET_PATHS = new Set(['/Account/Login', '/Profile', '/', '/Diary/PupilDiary', '/Timetable/PupilTimetable', '/api/TimetableApi/GetTimetableByPupil', '/api/Notifications/UnreadCount']);
export class SafeFailure extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function parseAuthForm(html, base = SCHOOL_ORIGIN + '/Account/Login') {
  const $ = cheerio.load(html);
  const candidates = $('form').toArray().filter(f => {
    const path = new URL($(f).attr('action') || base, base).pathname;
    return path === '/Account/Login' || (/^\/Account\//.test(path) && $(f).find('input[type=password],input[name=Verification],input[autocomplete=one-time-code]').length);
  });
  if (candidates.length !== 1) throw new SafeFailure('unsupported-auth-form');
  const form = $(candidates[0]);
  const action = new URL(form.attr('action') || base, base);
  if (action.origin !== SCHOOL_ORIGIN || !action.pathname.startsWith('/Account/') || /Logout|Register|Reset|Change|Delete|Connect/i.test(action.pathname) || (form.attr('method') || 'get').toLowerCase() !== 'post') throw new SafeFailure('unsupported-auth-action');
  const fields = form.find('input[name]').toArray().filter(e => !$(e).is('[disabled]')).map(e => ({
    name: $(e).attr('name'), type: ($(e).attr('type') || 'text').toLowerCase(),
    value: $(e).attr('value') || '', required: $(e).is('[required]'),
    autocomplete: $(e).attr('autocomplete') || ''
  }));
  const supported = new Set(['hidden','email','password','text','tel','number','checkbox','submit']);
  if (fields.some(f => !supported.has(f.type))) throw new SafeFailure('unsupported-auth-control');
  const visible = fields.filter(f => !['hidden','submit','checkbox'].includes(f.type));
  if (visible.some(f => !/^(Email|Password|Verification|Code|VerificationCode|TwoFactorCode|AuthenticatorCode|RecoveryCode|Otp)$/i.test(f.name))) throw new SafeFailure('manual-verification-required');
  // CAPTCHA must be completed through the service's normal supported UI, never replayed or solved here.
  const captcha = /recaptcha|hcaptcha|cf-turnstile|captcha-widget|name=["'](?:captcha|CaptchaCode)/i.test(html);
  const hasError = $('.validation-summary-errors li,.field-validation-error').toArray().some(e => $(e).text().trim());
  return { action: action.href, fields, visible: visible.map(({name,type,required,autocomplete}) => ({name,type,required,autocomplete})), captcha, hasError };
}

export function buildAuthBody(form, submitted) {
  const body = new URLSearchParams();
  for (const field of form.fields) {
    if (field.type === 'submit') continue;
    if (field.type === 'checkbox') {
      if (submitted[field.name] === 'true' || submitted[field.name] === 'on') body.append(field.name, field.value || 'true');
    } else if (field.type === 'hidden') {
      body.append(field.name, field.value);
    } else {
      body.append(field.name, typeof submitted[field.name] === 'string' ? submitted[field.name] : '');
    }
  }
  return body;
}

export function parseDiary(html) {
  const $ = cheerio.load(html);
  if ($('input[type=password]').length) throw new SafeFailure('session-expired');
  const table = $('#diaryTable');
  if (!table.length) throw new SafeFailure('diary-format-or-access-unexpected');
  const select = $('select[name=PupilID]');
  const opts = select.find('option').toArray();
  const explicitlySelected = opts.filter(e => $(e).is('[selected]'));
  const option = explicitlySelected.length === 1 ? explicitlySelected[0] : opts.length === 1 ? opts[0] : null;
  const pupilId = option ? $(option).attr('value') : null;
  const ownId = /^\d+$/.test(pupilId || '') && Number(pupilId) > 0 ? pupilId : null;
  const details = table.find('td[data-details]').toArray().map(e => {
    try { const d = JSON.parse($(e).attr('data-details')); return Array.isArray(d) ? d : []; }
    catch { throw new SafeFailure('diary-details-format-unexpected'); }
  });
  return {
    pupilId: ownId,
    summary: { format: 'html-with-embedded-json', tablePresent: true, rowCount: table.find('tr').length, nonemptyDetailsPresent: details.some(d => d.length > 0), detailObjectsValid: details.flat().every(d => d && typeof d === 'object' && 'topic' in d && 'marks' in d) }
  };
}

export function parseTimetable(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new SafeFailure('timetable-json-invalid'); }
  if (!data || !Array.isArray(data.events) || typeof data.weekStart !== 'string' || typeof data.weekEnd !== 'string') throw new SafeFailure('timetable-schema-unexpected');
  if (data.requirePayment === true) throw new SafeFailure('timetable-access-restricted');
  if (!data.events.every(e => e && typeof e === 'object' && typeof e.subject === 'string' && typeof e.start === 'string')) throw new SafeFailure('timetable-event-schema-unexpected');
  return { format: 'json', eventCount: data.events.length, schemaValid: true, weekBoundsPresent: true };
}

export class SchoolClient {
  constructor(fetchImpl = fetch) {
    this.jar = new CookieJar();
    this.fetchImpl = fetchImpl;
    this.authForm = null;
    this.authPostPaths = new Set();
    this.requestCount = 0;
  }
  async request(path, {method = 'GET', body, redirect = true} = {}) {
    let url = new URL(path, SCHOOL_ORIGIN);
    let verb = method;
    let payload = body;
    let refreshed = false;
    for (let hop = 0; hop < 6; hop++) {
      if (url.origin !== SCHOOL_ORIGIN || url.protocol !== 'https:') throw new SafeFailure('external-auth-handoff-required');
      if (verb === 'GET' ? !GET_PATHS.has(url.pathname) : verb !== 'POST' || !this.authPostPaths.has(url.pathname)) throw new SafeFailure('route-not-allowed');
      const headers = { Accept: 'text/html, application/json', 'Accept-Language': 'uk-UA,uk;q=0.9', 'User-Agent': 'VToday-ReadOnly-Session-Proof/0.1' };
      const cookie = await this.jar.getCookieString(url.href);
      if (cookie) headers.Cookie = cookie;
      if (verb === 'POST') Object.assign(headers, {'Content-Type':'application/x-www-form-urlencoded', Origin:SCHOOL_ORIGIN, Referer:SCHOOL_ORIGIN + '/Account/Login'});
      let response;
      try { response = await this.fetchImpl(url, {method:verb,headers,body:payload,redirect:'manual',signal:AbortSignal.timeout(20_000)}); }
      catch { throw new SafeFailure('upstream-network-failed'); }
      this.requestCount++;
      for (const cookieValue of response.headers.getSetCookie()) {
        try { await this.jar.setCookie(cookieValue, url.href); refreshed = true; }
        catch { throw new SafeFailure('upstream-cookie-invalid'); }
      }
      if (redirect && [301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw new SafeFailure('upstream-redirect-invalid');
        // Consume the redirect body without retaining/logging it; preserve cookies at every hop.
        await response.body?.cancel();
        url = new URL(location, url);
        if (response.status === 303 || ([301,302].includes(response.status) && verb === 'POST')) {verb = 'GET'; payload = undefined;}
        continue;
      }
      const text = await response.text();
      if (text.length > 8_000_000) throw new SafeFailure('upstream-response-too-large');
      return {status:response.status,path:url.pathname,contentType:response.headers.get('content-type') || '',text,cookieUpdated:refreshed};
    }
    throw new SafeFailure('upstream-redirect-limit');
  }
  async prepareLogin() {
    const r = await this.request('/Account/Login?returnurl=%2FDiary%2FPupilDiary');
    if (r.status !== 200) throw new SafeFailure('login-page-unavailable');
    this.authForm = parseAuthForm(r.text, SCHOOL_ORIGIN + '/Account/Login?returnurl=%2FDiary%2FPupilDiary');
    this.authPostPaths.add(new URL(this.authForm.action).pathname);
    return { visible: this.authForm.visible, captcha: this.authForm.captcha, hasError: this.authForm.hasError };
  }
  async login(submitted) {
    if (!this.authForm) throw new SafeFailure('login-form-not-ready');
    if (this.authForm.captcha) throw new SafeFailure('captcha-handoff-required');
    const action = this.authForm.action;
    const body = buildAuthBody(this.authForm, submitted);
    // Credentials are never retained in the client or report, and never automatically retried.
    this.authForm = null;
    let r;
    try { r = await this.request(action, {method:'POST',body:body.toString()}); }
    finally { for (const key of [...body.keys()]) body.delete(key); for (const key of Object.keys(submitted)) submitted[key] = ''; }
    if (r.path.startsWith('/Account/')) {
      if (r.status !== 200) throw new SafeFailure('authentication-rejected');
      this.authForm = parseAuthForm(r.text, SCHOOL_ORIGIN + r.path);
      // Never retain repopulated passwords or verification codes from a returned form.
      for (const field of this.authForm.fields) if (field.type !== 'hidden' && field.type !== 'checkbox') field.value = '';
      this.authPostPaths.add(new URL(this.authForm.action).pathname);
      return { authenticated:false, form:{visible:this.authForm.visible,captcha:this.authForm.captcha,hasError:this.authForm.hasError} };
    }
    if (r.status !== 200) throw new SafeFailure('authentication-result-unexpected');
    // A redirect alone is insufficient. A protected journal must be structurally valid.
    if (r.path === '/Diary/PupilDiary') parseDiary(r.text);
    else { const diary = await this.request('/Diary/PupilDiary'); if (diary.status !== 200 || diary.path.startsWith('/Account/')) throw new SafeFailure('session-expired'); parseDiary(diary.text); }
    return {authenticated:true};
  }
  async verify() {
    const started = Date.now();
    const diary = await this.request('/Diary/PupilDiary');
    if (diary.status === 401 || diary.path.startsWith('/Account/')) throw new SafeFailure('session-expired');
    if (diary.status !== 200 || !/text\/html/i.test(diary.contentType)) throw new SafeFailure('diary-response-unexpected');
    const parsed = parseDiary(diary.text);
    if (!parsed.pupilId) throw new SafeFailure('own-pupil-selection-unresolved');
    const timetable = await this.request('/api/TimetableApi/GetTimetableByPupil?pupilId=' + encodeURIComponent(parsed.pupilId));
    if (timetable.status === 401 || timetable.path.startsWith('/Account/')) throw new SafeFailure('session-expired');
    if (timetable.status !== 200 || !/application\/json/i.test(timetable.contentType)) throw new SafeFailure('timetable-response-unexpected');
    return { checkedAt:new Date().toISOString(), durationMs:Date.now()-started, diary:{status:diary.status,...parsed.summary}, timetable:{status:timetable.status,...parseTimetable(timetable.text)}, cookieUpdated:diary.cookieUpdated || timetable.cookieUpdated };
  }
}
