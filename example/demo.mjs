import { mountCaptcha } from '../widget/mil1n-captcha.mjs';
const form=document.getElementById('protected-form'),send=document.getElementById('send'),feedback=document.getElementById('feedback');
const widget=mountCaptcha('#captcha',{action:'contact',theme:'dark',onVerified:()=>{send.disabled=false;}});
const captcha=form.querySelector('#captcha');
captcha.addEventListener('mil1n-captcha:verified',()=>{send.disabled=false;});
const observer=new MutationObserver(()=>{send.disabled=!widget.getToken();});
observer.observe(captcha,{attributes:true,attributeFilter:['data-state']});
let sending=false;
form.addEventListener('submit',async event=>{
  event.preventDefault();if(sending)return;
  const token=widget.getToken();
  if(!token){feedback.className='feedback error';feedback.textContent='Сначала пройдите проверку.';send.disabled=true;return;}
  sending=true;send.disabled=true;feedback.className='feedback';feedback.textContent='Проверяем запрос на сервере…';
  const values=Object.fromEntries(new FormData(form));values.captchaToken=token;
  try{
    const response=await fetch('/contact',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
    const result=await response.json();
    if(!response.ok||!result.accepted)throw Error('Сервер отклонил запрос. Получите новое задание.');
    feedback.textContent='Тестовая форма принята сервером. Ничего не отправлено и не сохранено.';form.reset();
  }catch(error){feedback.className='feedback error';feedback.textContent=error instanceof Error?error.message:'Не удалось проверить форму.';}
  finally{sending=false;send.disabled=true;await widget.reset();}
});
