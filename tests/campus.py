"""Smoke-test the packaged campus without a web server or a network connection."""
from pathlib import Path
import argparse
import hashlib
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('scene', help='Campus HTML file or URL')
parser.add_argument('--output', type=Path, help='Keep screenshots and downloaded GLB here')
parser.add_argument('--model', type=Path, help='Compare the embedded GLB against this file')
options = parser.parse_args()
public = options.scene.startswith(('https://','http://'))
url = options.scene if public else Path(options.scene).resolve().as_uri()


def check(browser, destination, width, height):
    phone = width < 600
    locale = '?lang=en' if width==320 else ''
    tab = browser.new_page(viewport={'width':width,'height':height}, color_scheme='dark' if width==320 else 'light',
                           has_touch=phone,is_mobile=phone,offline=not public,reduced_motion='reduce')
    tab.set_default_timeout(25000)
    errors = []
    tab.on('pageerror',lambda e:errors.append(str(e)[:200]))
    tab.on('console',lambda msg:errors.append(msg.text[:180]) if msg.type=='error' else None)
    tab.goto(url+locale,timeout=90000)
    tab.context.set_offline(True)
    loc = tab.locator
    expect(loc('#loading')).to_be_hidden(timeout=30000)
    expect(loc('#places button')).to_have_count(3)
    print(width,tab.title(),loc('#stats').inner_text(),flush=True)
    assert tab.evaluate('document.documentElement.scrollWidth')<=width
    click = tab.click

    def shot(name):
        tab.wait_for_timeout(240)
        return tab.screenshot(path=destination/(str(width)+'-'+name+'.png'),full_page=True)

    shot('campus')
    if not phone:
        with tab.expect_download() as event:
            click('#download')
        glb = destination/'scene.glb'
        event.value.save_as(glb)
        if options.model:
            assert glb.read_bytes()==options.model.read_bytes()
        print('Mesh',glb.stat().st_size,hashlib.sha256(glb.read_bytes()).hexdigest()[:12],flush=True)
    click('#walk')
    expect(loc('#walkPad')).to_be_visible()
    origin = shot('walk')
    if phone:
        pad = loc('[data-step="KeyW"]')
        pad.tap()
        tab.wait_for_timeout(300)
    else:
        tab.keyboard.down('w')
        tab.wait_for_timeout(1100)
        tab.keyboard.up('w')
    stepped = shot('step')
    assert origin!=stepped, 'Movement was not visible'
    x,y = width*.56,height*.53
    tab.mouse.move(x,y)
    tab.mouse.down()
    tab.mouse.move(x+width*.13,y-30,steps=4)
    tab.mouse.up()
    assert shot('turn')!=stepped
    click('#reset')
    if phone:
        click('#walk')
    else:
        tab.keyboard.press('Escape')
    expect(loc('#walkPad')).to_be_hidden()
    expect(loc('#walk')).to_have_attribute('aria-pressed','false')
    loc('#places button').nth(1).click()
    click('#photos')
    click('#match')
    expect(loc('#photoPanel img')).to_be_visible()
    shot('compare')
    first = loc('#shot').get_attribute('src')
    click('#nextPhoto')
    assert first!=loc('#shot').get_attribute('src')
    click('#hidePhoto')
    loc('#places button').nth(2).click()
    shot('second')
    click('#layer')
    loc('#showSingle').check()
    loc('#cameras').check()
    if loc('#estimates').is_visible():
        loc('#estimates').uncheck()
    click('#layer')
    click('[data-look=clay]')
    shot('clay')
    click('[data-look=points]')
    click('#theme')
    shot('points')
    click('#walk')
    click('#north')
    expect(loc('#walkPad')).to_be_hidden()
    click('#about')
    shot('about')
    tab.keyboard.press('Escape')
    expect(loc('#details')).to_be_hidden()
    assert not errors, errors
    tab.close()


with TemporaryDirectory() as tmp, sync_playwright() as p:
    out = options.output or Path(tmp)
    out.mkdir(exist_ok=True,parents=True)
    browser = p.chromium.launch(args=['--enable-unsafe-swiftshader'])
    for w,h in [(1360,830),(390,844),(320,640)]:
        check(browser,out,w,h)
    browser.close()
    print('Campus checks passed.')
