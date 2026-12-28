import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptcha,CaptchaError } from '../server/captcha.mjs';
import { tilePng,SHAPES } from '../server/tiles.mjs';
import { createDemoServer } from '../example/server.mjs';

const s={sessionId:'fixture-session-alice',clientId:'fixture-ip-a',action:'contact'};
const other={sessionId:'fixture-session-bobby',clientId:'fixture-ip-b',action:'contact'};
const correctForFixture=challenge=>{
  assert.equal(challenge.mode,'math');
  const match=challenge.prompt.match(/(\d+) \+ (\d+)/);
  assert.ok(match);
  return challenge.choices.find(choice=>Number(choice.label)===Number(match[1])+Number(match[2])).id;
};
const code=expected=>err=>err instanceof CaptchaError&&err.code===expected;
test('server issues accessible and visual challenges, never returns the correct answer',()=>{
  const captcha=createCaptcha();
  const math=captcha.issue(s,{mode:'math',lang:'en'});
  assert.equal(math.choices.length,3);assert.equal(new Set(math.choices.map(x=>x.id)).size,3);
  assert.ok(!('answer' in math));assert.equal(Object.keys(math).sort().join(','),'challengeId,choices,expiresAt,mode,prompt');
  const shapes=captcha.issue(s,{mode:'shapes',lang:'ru'});
  assert.equal(shapes.choices.length,6);assert.ok(shapes.prompt.startsWith('Найдите '));
  assert.equal(new Set(shapes.choices.map(x=>x.id)).size,6);
  for(const entry of shapes.choices){assert.deepEqual(Object.keys(entry).sort(),['id','image']);assert.ok(entry.image.startsWith('data:image/png;base64,'));}
  assert.equal(new Set(shapes.choices.map(x=>x.image)).size,6);
});
test('all six own PNG assets are valid PNGs with dimensions 104 by 86',()=>{
  for(const shape of SHAPES){const png=tilePng(shape);assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),104);assert.equal(png.readUInt32BE(20),86);assert.ok(png.length<15000);}
  assert.throws(()=>tilePng('unknown'));
});
test('a ticket is issued only after a correct response and is consumed exactly once',()=>{
  const captcha=createCaptcha(),q=captcha.issue(s,{mode:'math'});
  const result=captcha.verify(s,q.challengeId,correctForFixture(q));
  assert.ok(result.token);assert.equal(result.expiresInMs,120000);
  assert.throws(()=>captcha.verify(s,q.challengeId,correctForFixture(q)),code('invalid_challenge'));
  assert.equal(captcha.consume(s,result.token),true);
  assert.equal(captcha.consume(s,result.token),false);
  assert.equal(captcha.consume(s,'bogus'),false);
});
test('wrong answer consumes the challenge, a new one is required',()=>{
  const captcha=createCaptcha(),q=captcha.issue(s,{mode:'math'});
  const wrong=q.choices.find(item=>item.id!==correctForFixture(q)).id;
  assert.throws(()=>captcha.verify(s,q.challengeId,wrong),code('wrong_answer'));
  assert.throws(()=>captcha.verify(s,q.challengeId,correctForFixture(q)),code('invalid_challenge'));
});
test('challenge and ticket are both scoped to server session and protected action',()=>{
  const captcha=createCaptcha(),q=captcha.issue(s,{mode:'math'});
  assert.throws(()=>captcha.verify(other,q.challengeId,correctForFixture(q)),code('invalid_challenge'));
  assert.throws(()=>captcha.verify({...s,action:'other'},q.challengeId,correctForFixture(q)),code('invalid_challenge'));
  const {token}=captcha.verify(s,q.challengeId,correctForFixture(q));
  assert.equal(captcha.consume(other,token),false);
  assert.equal(captcha.consume({...s,action:'other'},token),false);
  assert.equal(captcha.consume(s,token),true);
});
test('expiration invalidates challenge and unredeemed ticket',()=>{
  let now=1000;const captcha=createCaptcha({clock:()=>now,challengeTtlMs:50,tokenTtlMs:30});
  const q=captcha.issue(s,{mode:'math'});now+=50;
  assert.throws(()=>captcha.verify(s,q.challengeId,correctForFixture(q)),code('invalid_challenge'));
  const fresh=captcha.issue(s,{mode:'math'}),{token}=captcha.verify(s,fresh.challengeId,correctForFixture(fresh));now+=30;
  assert.equal(captcha.consume(s,token),false);
});
test('session/client/global issuance limits apply even with renewed session IDs',()=>{
  let now=0;const captcha=createCaptcha({clock:()=>now,windowMs:1000,issuePerSession:1,issuePerClient:2,globalIssuePerWindow:3});
  captcha.issue(s,{mode:'math'});assert.throws(()=>captcha.issue(s,{mode:'math'}),code('rate_limited'));
  captcha.issue({...s,sessionId:'different-session-a'},{mode:'math'});
  assert.throws(()=>captcha.issue({...s,sessionId:'different-session-b'},{mode:'math'}),code('rate_limited'));
  captcha.issue(other,{mode:'math'});
  assert.throws(()=>captcha.issue({...other,clientId:'third-client',sessionId:'different-session-c'},{mode:'math'}),code('rate_limited'));
  now=1000;assert.ok(captcha.issue(s,{mode:'math'}).challengeId);
});
test('verify and consume limits count failed attempts',()=>{
  const captcha=createCaptcha({verifyPerSession:1,consumePerSession:1});
  assert.throws(()=>captcha.verify(s,'bad','bad'),code('invalid_challenge'));
  assert.throws(()=>captcha.verify(s,'bad','bad'),code('rate_limited'));
  assert.equal(captcha.consume(s,'bad'),false);
  assert.throws(()=>captcha.consume(s,'bad'),code('rate_limited'));
});
test('bounded state fails closed and expired entries are pruned',()=>{
  let now=0;const captcha=createCaptcha({clock:()=>now,maxChallenges:1,maxTokens:1,challengeTtlMs:10,tokenTtlMs:10});
  const q=captcha.issue(s,{mode:'math'});assert.throws(()=>captcha.issue(other,{mode:'math'}),code('capacity'));
  now=10;const good=captcha.issue(other,{mode:'math'});captcha.verify(other,good.challengeId,correctForFixture(good));
  const q2=captcha.issue(s,{mode:'math'});assert.throws(()=>captcha.verify(s,q2.challengeId,correctForFixture(q2)),code('capacity'));
  now+=10;assert.ok(captcha.issue(s,{mode:'math'}).challengeId);assert.ok(q.challengeId);
});
test('invalid input, scope and language fail closed',()=>{
  const captcha=createCaptcha();
  assert.throws(()=>captcha.issue({...s,sessionId:''}),code('invalid_scope'));
  assert.throws(()=>captcha.issue({...s,action:'../admin'}),code('invalid_scope'));
  assert.throws(()=>captcha.issue(s,{mode:'unknown'}),code('invalid_options'));
  assert.throws(()=>captcha.issue(s,{lang:'unknown'}),code('invalid_options'));
  assert.throws(()=>createCaptcha({maxTokens:0}));
});
test('example HTTP form requires a same-origin, single-use, session-bound server ticket',async t=>{
  const origin='http://127.0.0.1:8080';
  const server=createDemoServer({origin});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  let cookie='';
  async function post(url,input,{headers={},useCookie=true,status=200}={}){
    const res=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(useCookie&&cookie?{Cookie:cookie}:{}),...headers},body:JSON.stringify(input)});
    const set=res.headers.get('set-cookie');if(set&&useCookie)cookie=set.split(';')[0];
    assert.equal(res.status,status,await res.clone().text());assert.equal(res.headers.get('cache-control'),'no-store');return res.json();
  }
  await post('/captcha/challenge',{action:'contact',mode:'math',lang:'ru'},{headers:{Origin:'https://foreign.example'},status:403});
  await post('/captcha/challenge',{action:'other',mode:'math',lang:'ru'},{status:400});
  const q=await post('/captcha/challenge',{action:'contact',mode:'math',lang:'ru'});
  assert.ok(cookie.startsWith('mil1n_demo_session='));
  await post('/captcha/verify',{action:'contact',challengeId:q.challengeId,choiceId:correctForFixture(q)},{useCookie:false,status:400});
  const {token}=await post('/captcha/verify',{action:'contact',challengeId:q.challengeId,choiceId:correctForFixture(q)});
  const form={name:'Test',message:'Synthetic message',website:'',captchaToken:token};
  await post('/contact',{...form,captchaToken:'fake'},{status:403});
  await post('/contact',{...form,website:'bot'},{status:400});
  await post('/contact',form,{useCookie:false,status:403});
  assert.deepEqual(await post('/contact',form),{accepted:true,demo:true});
  await post('/contact',form,{status:403});
  assert.equal((await fetch(base+'/demo')).status,200);
  assert.equal((await fetch(base+'/widget/mil1n-captcha.mjs')).status,200);
});
