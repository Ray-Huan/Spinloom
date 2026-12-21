"""Exercise local imports, editing, offline export and reopening in Chromium."""
import argparse
import base64
import json
import struct
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--web', help='Load the editor from this URL, then go offline')
parser.add_argument('--output', type=Path, help='Retain the offline export and screenshots')
args = parser.parse_args()
marker = b'fixture-position-only'


def with_metadata(jpeg):
    # A GPS IFD with a synthetic GPSProcessingMethod. It has no real coordinates.
    method = b'ASCII\0\0\0' + marker
    tiff = b'II*\0' + struct.pack('<I',8)
    tiff += struct.pack('<HHHIII',1,0x8825,4,1,26,0)
    tiff += struct.pack('<HHHIII',1,27,7,len(method),44,0) + method
    payload = b'Exif\0\0' + tiff
    return jpeg[:2] + b'\xff\xe1' + struct.pack('>H',len(payload)+2) + payload + jpeg[2:]


def payload(page):
    text = page.read_text(encoding='utf8')
    return json.loads(text.split('<script type="application/json" id="tour-data">',1)[1].split('</script>',1)[0])


def run(browser, out):
    out.mkdir(exist_ok=True,parents=True)
    context=browser.new_context(accept_downloads=True,offline=not args.web,
                                viewport={'width':1440,'height':900})
    errors,requests=[],[]
    context.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e)[:300])))
    context.on('console',lambda m:errors.append(m.text[:300]) if m.type=='error' else None)
    p=context.new_page()
    p.set_default_timeout(30000)
    p.goto(args.web or (root/'docs/tour.html').as_uri(),timeout=120000)
    context.set_offline(True)
    context.on('request',lambda req:requests.append(req.url[:90]) if req.url.startswith('http') else None)
    def ready():
        expect(p.locator('#loading')).to_be_hidden(timeout=20000)
        expect(p.locator('#problem')).to_be_hidden()
        expect(p.locator('#space')).not_to_have_attribute('inert','')
        p.wait_for_timeout(220)
    def export(filename):
        with p.expect_download() as result:
            p.locator('#export').click()
        target=out/filename
        result.value.save_as(target)
        return target
    def open_files(items):
        p.locator('#files').set_input_files(items)
        ready()
    def image(key):
        return (root/'fixtures'/'tour'/(key+'.jpg')).read_bytes()
    ready()
    expect(p.locator('#name')).to_have_text('水庭')
    p.screenshot(path=out/'tour.png')
    p.locator('#targets button').first.click()
    ready()
    expect(p.locator('#name')).to_have_text('圆窗')
    p.keyboard.press('PageDown')
    ready()
    expect(p.locator('#name')).to_have_text('露台')
    p.locator('#language').click()
    expect(p.locator('#name')).to_have_text('Terrace')
    p.locator('#language').click()
    with p.expect_download() as grab:
        p.locator('#picture').click()
    assert grab.value.path().read_bytes().startswith(b'\x89PNG')
    print('Sample, language, hotspots, keyboard and capture',flush=True)

    first={'name':'private-label-test.jpg','mimeType':'image/jpeg','buffer':with_metadata(image('pool'))}
    second={'name':'other-test.jpg','mimeType':'image/jpeg','buffer':image('deck')}
    broken={'name':'empty.jpg','mimeType':'image/jpeg','buffer':b'not a JPEG'}
    open_files([first,broken])
    expect(p.locator('#name')).to_have_text('露台')
    expect(p.locator('#places button')).to_have_count(3)
    expect(p.locator('#toast')).to_contain_text('解码')
    open_files([first,second])
    expect(p.locator('#list button')).to_have_count(2)
    expect(p.locator('#name')).to_have_text('地点 1')
    p.locator('#tourName').fill('Light & Sea')
    p.locator('#tourName').press('Tab')
    p.locator('#stopName').fill('Courtyard </script> & 1')
    p.locator('#stopName').press('Tab')
    p.keyboard.press('ArrowRight')
    p.locator('#plus').click()
    p.locator('#remember').click()
    p.locator('#destination').select_option('2')
    expect(p.locator('#reticle')).to_be_visible()
    p.locator('#place').click()
    expect(p.locator('#links .row')).to_have_count(1)
    p.locator('#list button').nth(1).click()
    ready()
    p.locator('#earlier').click()
    p.locator('#remove').click()
    ready()
    expect(p.locator('#links .row')).to_have_count(0)
    expect(p.locator('#list button')).to_have_count(1)
    p.locator('#undo').click()
    ready()
    expect(p.locator('#list button')).to_have_count(2)
    saved=export('export.html')
    experience=payload(saved)
    assert [s['id'] for s in experience['stops']]==[2,1]
    deck,court=experience['stops']
    assert court['links'][0]['target']==deck['id']
    assert court['view']['yaw']>0 and court['view']['fov']<64
    assert court['title']=='Courtyard </script> & 1'
    assert experience['title']=='Light & Sea'
    assert marker not in base64.b64decode(court['image'].split(',')[1])
    text=saved.read_text(encoding='utf8')
    assert 'private-label-test' not in text and 'Courtyard </script>' not in text
    assert '潮汐展馆' not in text and base64.b64encode(image('window')).decode() not in text
    print('Atomic batch, edits, metadata, removal, undo and offline HTML',flush=True)
    viewer=context.new_page()
    viewer.goto(saved.resolve().as_uri())
    expect(viewer.locator('#name')).to_have_text('地点 2')
    expect(viewer.locator('#edit')).to_be_hidden()
    viewer.locator('#next').click()
    expect(viewer.locator('#name')).to_have_text(court['title'])
    viewer.locator('#targets button').click()
    expect(viewer.locator('#name')).to_have_text('地点 2')
    viewer.close()
    p.locator('#remove').click()
    ready()
    p.locator('#remove').click()
    expect(p.locator('#blank')).to_be_visible()
    expect(p.locator('#export')).to_be_disabled()
    # Only the embedded tour is parsed. Appended executable HTML must stay inert.
    restored=saved.read_bytes()+b'<script>document.title="unexpected"</script>'
    open_files([{'name':'again.html','mimeType':'text/html','buffer':restored}])
    expect(p.locator('#list button')).to_have_count(2)
    assert p.title()=='Light & Sea · Spinloom'
    assert payload(export('again.html'))==experience
    p.locator('#close').click()
    for width,height in ((390,844),(320,680),(812,375)):
        p.set_viewport_size({'width':width,'height':height})
        p.wait_for_timeout(250)
        assert p.evaluate('document.body.scrollWidth===innerWidth')
        expect(p.locator('#edit')).to_be_in_viewport()
        p.locator('#edit').click()
        expect(p.locator('#close')).to_be_in_viewport()
        expect(p.locator('#export')).to_be_in_viewport()
        p.screenshot(path=out/f'editor-{width}.png')
        p.locator('#close').click()
    assert not errors,errors
    assert not requests,requests
    print('Reopened player, empty state, project import, mobile layouts and offline operation')
    context.close()


with sync_playwright() as playwright, TemporaryDirectory() as temp:
    instance=playwright.chromium.launch(args=['--enable-unsafe-swiftshader'])
    try:
        run(instance,args.output or Path(temp))
    finally:
        instance.close()
