/** Same-origin integration example. No database or outbound service. */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createCaptcha,CaptchaError } from '../server/captcha.mjs';

const FILES={
  '/':['../index.html','text/html; charset=utf-8'],
  '/index.html':['../index.html','text/html; charset=utf-8'],
  '/demo':['./demo.html','text/html; charset=utf-8'],
  '/demo.html':['./demo.html','text/html; charset=utf-8'],
  '/site.css':['../site.css','text/css; charset=utf-8'],
  '/preview.mjs':['../preview.mjs','text/javascript; charset=utf-8'],
  '/example/demo.mjs':['./demo.mjs','text/javascript; charset=utf-8'],
  '/widget/mil1n-captcha.mjs':['../widget/mil1n-captcha.mjs','text/javascript; charset=utf-8'],
  '/widget/mil1n-captcha.css':['../widget/mil1n-captcha.css','text/css; charset=utf-8'],
  '/favicon.svg':['../favicon.svg','image/svg+xml'],
  '/lab.html':['../lab.html','text/html; charset=utf-8']
};
const cookieName='mil1n_demo_session';
function session(req,res,secure){
  const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  if(cookie&&/^[A-Za-z0-9_-]{43}$/.test(cookie))return cookie;
  const id=randomBytes(32).toString('base64url');
  res.setHeader('Set-Cookie',cookieName+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400'+(secure?'; Secure':''));
  return id;
}
function json(res,status,body){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  return res.end(JSON.stringify(body));
}
async function body(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new CaptchaError('content_type',415);
  if(Number(req.headers['content-length']||0)>8192)throw new CaptchaError('body_too_large',413);
  let length=0;const buffers=[];
  for await(const buf of req){length+=buf.length;if(length>8192)throw new CaptchaError('body_too_large',413);buffers.push(buf);}
  let parsed;try{parsed=JSON.parse(Buffer.concat(buffers).toString('utf8'));}catch{throw new CaptchaError('invalid_json');}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new CaptchaError('invalid_json');
  return parsed;
}
export function createDemoServer({origin='http://127.0.0.1:8080',captcha=createCaptcha()}={}){
  const publicOrigin=new URL(origin);
  if(!['http:','https:'].includes(publicOrigin.protocol)||publicOrigin.pathname!=='/'||publicOrigin.search||publicOrigin.hash||publicOrigin.username||publicOrigin.password)throw Error('PUBLIC_ORIGIN must be an HTTP(S) origin');
  if(publicOrigin.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(publicOrigin.hostname))throw Error('Use HTTPS for non-loopback origins');
  const secure=publicOrigin.protocol==='https:';
  return http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cache-Control','no-store');
    let url;try{url=new URL(req.url||'/',publicOrigin);}catch{return json(res,400,{code:'invalid_url'});}
    if(url.pathname==='/lab.html'){
      // Legacy local educational demo only, no server verification.
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    }else res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try{
      if(req.method==='GET'&&Object.hasOwn(FILES,url.pathname)){
        const [file,type]=FILES[url.pathname];const content=await readFile(new URL(file,import.meta.url));
        res.writeHead(200,{'Content-Type':type});res.end(content);return;
      }
      if(req.method==='GET'&&url.pathname==='/health')return json(res,200,{status:'ok'});
      if(req.method!=='POST'||!['/captcha/challenge','/captcha/verify','/contact'].includes(url.pathname))return json(res,404,{code:'not_found'});
      // This example deliberately allows only its own site, not public cross-origin requests.
      if(req.headers.origin!==publicOrigin.origin||req.headers['sec-fetch-site']==='cross-site')return json(res,403,{code:'origin_denied'});
      const data=await body(req);
      const binding={sessionId:session(req,res,secure),clientId:req.socket.remoteAddress||'unknown',action:'contact'};
      if(url.pathname!=='/contact'&&data.action!==binding.action)return json(res,400,{code:'invalid_action'});
      if(url.pathname==='/captcha/challenge')return json(res,200,captcha.issue(binding,{mode:data.mode,lang:data.lang}));
      if(url.pathname==='/captcha/verify')return json(res,200,captcha.verify(binding,data.challengeId,data.choiceId));
      // Validate the actual application inputs before consuming a single-use ticket.
      if(typeof data.name!=='string'||!data.name.trim()||data.name.length>80||typeof data.message!=='string'||!data.message.trim()||data.message.length>1000)return json(res,400,{code:'invalid_form'});
      if(typeof data.website!=='string'||data.website!=='')return json(res,400,{code:'invalid_form'});
      if(!captcha.consume(binding,data.captchaToken))return json(res,403,{code:'captcha_required'});
      // This is a demo. Integrate your own business action here, after consume().
      return json(res,200,{accepted:true,demo:true});
    }catch(error){
      if(res.headersSent){res.end();return;}
      if(error instanceof CaptchaError){if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));return json(res,error.status,{code:error.code});}
      return json(res,500,{code:'server_error'});
    }
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.env.PORT||8080),host=process.env.HOST||'127.0.0.1';
  const origin=process.env.PUBLIC_ORIGIN||'http://127.0.0.1:'+port;
  if(!['127.0.0.1','localhost','::1'].includes(host)&&!process.env.PUBLIC_ORIGIN)throw Error('Set PUBLIC_ORIGIN for non-loopback binding');
  createDemoServer({origin}).listen(port,host,()=>console.log('MIL1N CAPTCHA demo: '+origin+'/demo'));
}
