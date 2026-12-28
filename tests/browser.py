"""Browser smoke test of the project's own local demo; no third-party challenges."""
import os,re,socket,subprocess,time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]
port=free_port();base=f'http://127.0.0.1:{port}'
def layout(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
def solve_own_math_fixture(page):
    # This is our own generated arithmetic fixture, not a third-party CAPTCHA.
    prompt=page.locator('#captcha .mc-question').inner_text()
    a,b=map(int,re.search(r'(\d+) \+ (\d+)',prompt).groups())
    button=page.locator('#captcha').get_by_role('button',name=str(a+b),exact=True)
    button.focus();page.keyboard.press('Enter')
if __name__=='__main__':
    proc=subprocess.Popen(['node','example/server.mjs'],cwd=ROOT,env={**os.environ,'PORT':str(port),'PUBLIC_ORIGIN':base},stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    try:
        for i in range(60):
            try:
                with urlopen(base+'/health',timeout=1):break
            except Exception:time.sleep(.2)
        else:raise RuntimeError('Test server did not start')
        with sync_playwright() as pw:
            with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH')) as browser:
                for width in (320,390,1440):
                    page=browser.new_page(viewport={'width':width,'height':900},reduced_motion='reduce')
                    errors=[]
                    page.on('pageerror',lambda e: errors.append(str(e)))
                    page.on('console',lambda msg:errors.append(msg.text) if 'Content Security Policy' in msg.text else None)
                    page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base) else route.abort())
                    page.goto(base);layout(page)
                    expect(page.locator('#preview-choices button')).to_have_count(6)
                    page.locator('#preview-switch').click()
                    expect(page.locator('#preview-choices button')).to_have_count(3)
                    page.locator('#preview-choices button').first.click()
                    expect(page.locator('#preview-status')).to_have_text(re.compile('демонстрация|Ответ неверный'))
                    assert page.locator('input[name=captchaToken]').count()==0
                    page.goto(base+'/demo');layout(page)
                    form=page.locator('#protected-form')
                    form.locator('[name=name]').fill('Synthetic')
                    form.locator('[name=message]').fill('Local demo only')
                    expect(page.locator('#send')).to_be_disabled()
                    page.get_by_role('button',name='Начать проверку').click()
                    expect(page.locator('#captcha .mc-choice img')).to_have_count(6)
                    for img in page.locator('#captcha .mc-choice img').all():
                        assert img.evaluate('(i)=>i.complete && i.naturalWidth===104')
                    layout(page)
                    page.get_by_role('button',name='Текстовое задание').click()
                    expect(page.locator('#captcha .mc-choice')).to_have_count(3)
                    # Wrong response must not yield a ticket.
                    prompt=page.locator('#captcha .mc-question').inner_text()
                    a,b=map(int,re.search(r'(\d+) \+ (\d+)',prompt).groups())
                    wrong=next(btn for btn in page.locator('#captcha .mc-choice').all() if btn.inner_text()!=str(a+b))
                    wrong.click()
                    expect(page.locator('#captcha .mc-status')).to_contain_text('Ответ неверный')
                    expect(page.locator('#send')).to_be_disabled()
                    expect(page.locator('#captcha input[name=captchaToken]')).to_have_value('')
                    page.get_by_role('button',name='Новое задание').click()
                    expect(page.locator('#captcha .mc-choice')).to_have_count(3)
                    solve_own_math_fixture(page)
                    expect(page.locator('#captcha .mc-status')).to_contain_text('Проверка пройдена')
                    expect(page.locator('#send')).to_be_enabled()
                    token=page.locator('#captcha input[name=captchaToken]').input_value()
                    assert len(token)==32
                    page.locator('#send').click()
                    expect(page.locator('#feedback')).to_contain_text('Тестовая форма принята сервером')
                    expect(page.locator('#send')).to_be_disabled()
                    assert not errors,errors
                    print('local widget, wrong/retry, keyboard, protected form, static preview',width,'OK',flush=True)
                    page.close()
    finally:
        proc.terminate()
        try:proc.wait(timeout=5)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()
