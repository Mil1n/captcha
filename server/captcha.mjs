import { randomBytes,randomInt,createHmac } from 'node:crypto';
import { SHAPES,tilePng } from './tiles.mjs';

const names={ru:{circle:'круг',square:'квадрат',triangle:'треугольник',diamond:'ромб',star:'звезду',hexagon:'шестиугольник'},en:{circle:'circle',square:'square',triangle:'triangle',diamond:'diamond',star:'star',hexagon:'hexagon'}};
const opaque=()=>randomBytes(24).toString('base64url');
function shuffle(values){const a=[...values];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
export class CaptchaError extends Error {
  constructor(code,status=400,retryAfter){super(code);this.code=code;this.status=status;this.retryAfter=retryAfter;}
}
const actionPattern=/^[a-zA-Z0-9_-]{1,64}$/;
function scope(value){
  if(!value||typeof value.sessionId!=='string'||value.sessionId.length<16||value.sessionId.length>256||
     typeof value.clientId!=='string'||!value.clientId||value.clientId.length>256||
     typeof value.action!=='string'||!actionPattern.test(value.action))throw new CaptchaError('invalid_scope');
  return value;
}
const isId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{32}$/.test(value);
export function createCaptcha(options={}){
  const {
    challengeTtlMs=180000,tokenTtlMs=120000,maxChallenges=2000,maxTokens=2000,maxRateKeys=10000,
    windowMs=60000,issuePerSession=6,issuePerClient=24,verifyPerSession=12,verifyPerClient=48,
    consumePerSession=12,consumePerClient=48,globalIssuePerWindow=180,globalVerifyPerWindow=600,globalConsumePerWindow=600,clock=Date.now
  }=options;
  for(const [key,value] of Object.entries({challengeTtlMs,tokenTtlMs,maxChallenges,maxTokens,maxRateKeys,windowMs,issuePerSession,issuePerClient,verifyPerSession,verifyPerClient,consumePerSession,consumePerClient,globalIssuePerWindow,globalVerifyPerWindow,globalConsumePerWindow})){
    if(!Number.isSafeInteger(value)||value<1)throw new TypeError('Invalid '+key);
  }
  const challenges=new Map(),tokens=new Map(),rates=new Map(),key=randomBytes(32);
  const digest=value=>createHmac('sha256',key).update(value).digest('base64url');
  function binding(s){return digest(JSON.stringify([s.sessionId,s.action]));}
  function prune(now){for(const map of [challenges,tokens,rates])for(const [id,value] of map)if(value.expiresAt<=now)map.delete(id);}
  function limiter(kind,s,now,sessionLimit,clientLimit,globalLimit){
    const keys=[digest(JSON.stringify([kind,'session',s.sessionId])),digest(JSON.stringify([kind,'client',s.clientId])),digest(JSON.stringify([kind,'global']))];
    const limits=[sessionLimit,clientLimit,globalLimit],buckets=keys.map(id=>rates.get(id));
    for(let i=0;i<keys.length;i++)if(buckets[i]&&buckets[i].count>=limits[i])throw new CaptchaError('rate_limited',429,Math.max(1,Math.ceil((buckets[i].expiresAt-now)/1000)));
    if(rates.size+buckets.filter(x=>!x).length>maxRateKeys)throw new CaptchaError('capacity',503);
    keys.forEach((id,i)=>{const value=buckets[i]??{count:0,expiresAt:now+windowMs};value.count++;rates.set(id,value);});
  }
  function issue(input,{mode='shapes',lang='ru'}={}){
    const s=scope(input),now=clock();prune(now);
    if(!['shapes','math'].includes(mode)||!['ru','en'].includes(lang))throw new CaptchaError('invalid_options');
    limiter('issue',s,now,issuePerSession,issuePerClient,globalIssuePerWindow);
    if(challenges.size>=maxChallenges)throw new CaptchaError('capacity',503);
    let prompt,choices,answer;
    if(mode==='shapes'){
      const shapes=shuffle(SHAPES),target=shapes[randomInt(shapes.length)];
      prompt=lang==='ru'?'Найдите '+names.ru[target]:'Find the '+names.en[target];
      choices=shapes.map(shape=>{const id=opaque();if(shape===target)answer=id;return {id,image:'data:image/png;base64,'+tilePng(shape).toString('base64')};});
    }else{
      const a=randomInt(1,10),b=randomInt(1,10),sum=a+b;
      prompt=lang==='ru'?'Сколько будет '+a+' + '+b+'?':'What is '+a+' + '+b+'?';
      choices=shuffle([sum-1,sum,sum+2]).map(n=>{const id=opaque();if(n===sum)answer=id;return {id,label:String(n)};});
    }
    const challengeId=opaque(),expiresAt=now+challengeTtlMs;
    challenges.set(challengeId,{answer,binding:binding(s),expiresAt});
    return {challengeId,mode,prompt,choices,expiresAt};
  }
  function verify(input,challengeId,choiceId){
    const s=scope(input),now=clock();prune(now);
    limiter('verify',s,now,verifyPerSession,verifyPerClient,globalVerifyPerWindow);
    if(!isId(challengeId)||!isId(choiceId))throw new CaptchaError('invalid_challenge');
    const record=challenges.get(challengeId);
    if(!record||record.binding!==binding(s))throw new CaptchaError('invalid_challenge');
    // Every attempted response consumes the challenge, successful or not.
    challenges.delete(challengeId);
    if(choiceId!==record.answer)throw new CaptchaError('wrong_answer');
    if(tokens.size>=maxTokens)throw new CaptchaError('capacity',503);
    const token=opaque(),expiresAt=now+tokenTtlMs;
    tokens.set(token,{binding:record.binding,expiresAt});
    return {token,expiresAt,expiresInMs:tokenTtlMs};
  }
  function consume(input,token){
    const s=scope(input),now=clock();prune(now);
    limiter('consume',s,now,consumePerSession,consumePerClient,globalConsumePerWindow);
    if(!isId(token))return false;
    const record=tokens.get(token);
    if(!record||record.binding!==binding(s))return false;
    // Synchronous destructive read is atomic within this single process.
    tokens.delete(token);return true;
  }
  return Object.freeze({issue,verify,consume});
}
