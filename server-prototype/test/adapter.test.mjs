import test from 'node:test';
import assert from 'node:assert/strict';
import { SchoolClient, parseAuthForm, buildAuthBody, parseDiary, parseTimetable } from '../adapter.mjs';

const loginHtml = `<form method="post" action="/Account/Login?returnurl=%2FDiary%2FPupilDiary"><input type="hidden" name="Step" value="1"><input type="hidden" name="__RequestVerificationToken" value="synthetic-test-token"><input type="email" name="Email"><input type="password" name="Password"><input type="checkbox" name="RememberMe" value="true"><input type="hidden" name="RememberMe" value="false"></form>`;
const diaryHtml = `<select name="PupilID"><option value="123" selected>synthetic pupil</option></select><table id="diaryTable"><tr><td data-details='[{"topic":"synthetic topic","marks":[]}]'></td></tr></table>`;
const json = {events:[{subject:'synthetic subject',start:'2026-10-12T09:00:00',eventID:1}],weekStart:'2026-10-12',weekEnd:'2026-10-18',requirePayment:false};

test('normal login serializes the server token and native duplicate checkbox values',()=>{
  const form=parseAuthForm(loginHtml);
  assert.deepEqual(form.visible.map(f=>f.name),['Email','Password']);
  const body=buildAuthBody(form,{Email:'synthetic@example.invalid',Password:'synthetic-test-password',RememberMe:'true'});
  assert.equal(body.get('__RequestVerificationToken'),'synthetic-test-token');
  assert.deepEqual(body.getAll('RememberMe'),['true','false']);
  assert.equal(buildAuthBody(form,{}).get('RememberMe'),'false');
});
test('cannot forward an auth form to an external destination or a credential-change route',()=>{
  assert.throws(()=>parseAuthForm(loginHtml.replace('/Account/Login?returnurl=%2FDiary%2FPupilDiary','https://untrusted.invalid/Account/Login')));
  assert.throws(()=>parseAuthForm(loginHtml.replace('/Account/Login?returnurl=%2FDiary%2FPupilDiary','/Account/ChangePassword')));
});
test('CAPTCHA is exposed as a handoff requirement',async()=>{
  const client=new SchoolClient(async()=>new Response(loginHtml+'<div class="g-recaptcha"></div>',{status:200}));
  await client.prepareLogin();
  assert.equal(client.authForm.captcha,true);
  await assert.rejects(()=>client.login({}),e=>e.code==='captcha-handoff-required');
});
test('journal parsing requires an explicitly selected own pupil and rejects login pages',()=>{
  const parsed=parseDiary(diaryHtml);
  assert.equal(parsed.pupilId,'123');
  assert.equal(parsed.summary.nonemptyDetailsPresent,true);
  const ambiguous=diaryHtml.replace('<option value="123" selected>','<option value="123">').replace('</select>','<option value="456">other synthetic</option></select>');
  assert.equal(parseDiary(ambiguous).pupilId,null);
  assert.throws(()=>parseDiary(loginHtml),e=>e.code==='session-expired');
});
test('timetable schema and access restrictions are respected',()=>{
  assert.equal(parseTimetable(JSON.stringify(json)).eventCount,1);
  assert.throws(()=>parseTimetable(JSON.stringify({...json,requirePayment:true})),e=>e.code==='timetable-access-restricted');
  assert.throws(()=>parseTimetable('{}'));
});
test('cookie jar survives redirects, rotates cookies, and a POST 302 becomes GET',async()=>{
  const seen=[];
  const client=new SchoolClient(async(url,init)=>{
    seen.push({path:url.pathname,method:init.method,cookie:init.headers.Cookie});
    if(seen.length===1)return new Response(loginHtml,{status:200,headers:{'set-cookie':'proof=synth-initial; Secure; HttpOnly; Path=/'}});
    if(seen.length===2)return new Response(null,{status:302,headers:{location:'/Diary/PupilDiary','set-cookie':'proof=synth-rotated; Secure; HttpOnly; Path=/'}});
    return new Response(diaryHtml,{status:200,headers:{'content-type':'text/html'}});
  });
  await client.prepareLogin();
  const submitted={Email:'synthetic@example.invalid',Password:'synthetic-test-password'};
  assert.equal((await client.login(submitted)).authenticated,true);
  assert.equal(seen[1].cookie,'proof=synth-initial');
  assert.equal(seen[2].cookie,'proof=synth-rotated');
  assert.equal(seen[2].method,'GET');
  assert.equal(submitted.Password,'');
  assert.equal(client.authForm,null);
});
test('external redirects are refused before sending any cookie to the destination',async()=>{
  let calls=0;
  const client=new SchoolClient(async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://untrusted.invalid/Profile'}});});
  await assert.rejects(()=>client.request('/Profile'),e=>e.code==='external-auth-handoff-required');
  assert.equal(calls,1);
});
test('expired sessions stop verification without making timetable requests',async()=>{
  let calls=0;
  const client=new SchoolClient(async()=>{calls++;return new Response(null,{status:401});});
  await assert.rejects(()=>client.verify(),e=>e.code==='session-expired');
  assert.equal(calls,1);
});
test('verification uses its own jar and reports metadata without IDs or actual data values',async()=>{
  const paths=[];
  const client=new SchoolClient(async(url)=>{
    paths.push(url.pathname);
    return url.pathname==='/Diary/PupilDiary'?new Response(diaryHtml,{headers:{'content-type':'text/html'}}):new Response(JSON.stringify(json),{headers:{'content-type':'application/json'}});
  });
  const result=await client.verify();
  assert.deepEqual(paths,['/Diary/PupilDiary','/api/TimetableApi/GetTimetableByPupil']);
  const out=JSON.stringify(result);
  assert.ok(!out.includes('synthetic subject') && !out.includes('synthetic topic') && !out.includes('pupilId'));
});
