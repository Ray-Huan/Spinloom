"""Exercise local WebGPU training, the comparison UI and both trained model exports."""
import argparse
import base64
import json
import math
from pathlib import Path
import struct
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--channel',choices=['chrome','msedge','chromium'],default='chrome')
parser.add_argument('--unavailable',action='store_true',help='Require and test a browser without a WebGPU adapter')
parser.add_argument('--web',help='Load this studio URL before going offline')
parser.add_argument('--calibrated',type=Path,help='Optional Middlebury ring with PNGs and a *_par.txt file')
parser.add_argument('--output',type=Path)
args = parser.parse_args()


def content(path):
    html = path.read_text(encoding='utf-8')
    marker = '<script type="application/json" id="splat-data">'
    return json.loads(html.split(marker,1)[1].split('</script>',1)[0])


def check_ply(raw,points):
    header,records = raw.split(b'end_header\n',1)
    assert b'format binary_little_endian 1.0' in header
    assert b'comment' not in header and b'element vertex '+str(points).encode()+b'\n' in header
    assert len(records)==104*points
    assert header.count(b'property float f_rest_')==9
    learned = 0
    for row in struct.iter_unpack('<26f',records):
        assert all(map(math.isfinite,row))
        assert abs(math.hypot(*row[-4:])-1)<1e-5
        assert -6<=row[18]<=5
        if any(abs(x)>.001 for x in row[9:18]):
            learned+=1
    assert learned>points/4


def test(browser,out):
    context = browser.new_context(accept_downloads=True,offline=not args.web,
                                  viewport=dict(width=1440,height=900))
    errors,requests = [],[]
    context.on('page',lambda p:p.on('pageerror',lambda err:errors.append(str(err)[:300])))
    page = context.new_page()
    page.goto(args.web or (root/'docs/index.html').as_uri(),timeout=120000)
    context.set_offline(True)
    context.on('request',lambda r:requests.append(r.url[:90]) if r.url.startswith('http') else None)
    click,loc = page.click,page.locator

    def photo(name):
        page.screenshot(path=out/(name+'.png'),full_page=True)

    def download(selector,name,tab=page):
        with tab.expect_download(timeout=25000) as event:
            tab.click(selector)
        event.value.save_as(out/name)
        return out/name

    def train(level):
        loc('#detail').select_option(level)
        click('#startFit')
        expect(loc('#startFit')).to_be_visible(timeout=120000)
        notice = loc('#refineDialog .dialogError')
        assert not notice.is_visible(),notice.text_content()
        expect(loc('#refined')).to_be_visible()
        before,after = map(float,loc('#errorChange').inner_text().split(' → '))
        print(level,'view foreground MAE',before,'to',after,flush=True)
        assert after<before

    expect(loc('#metrics')).to_be_visible(timeout=30000)
    photo('studio')
    click('#export')
    photo('choices')
    click('#fitChoice')
    expect(loc('#refineDialog')).to_be_visible()
    if args.unavailable:
        assert not page.evaluate('async()=>!!await navigator.gpu?.requestAdapter()')
        if loc('#startFit').is_enabled():
            click('#startFit')
        notice = loc('#refineDialog .dialogError')
        expect(notice).to_contain_text('WebGPU')
        photo('unavailable')
        click('#closeRefine')
        click('#export')
        path = download('#saveCinema','surface.html')
        assert content(path)['kind']=='surface'
        assert not errors and not requests,(errors,requests)
        print('No adapter reported, original export retained')
        context.close()
        return

    photo('initial')
    click('#startFit')
    expect(loc('#cancelFit')).to_be_visible()
    click('#cancelFit')
    expect(loc('#refineDialog .dialogError')).to_contain_text('取消')
    expect(loc('#refined')).to_be_hidden()
    train('fine')
    photo('trained')
    original = loc('#shotLabel').inner_text()
    click('#nextShot')
    expect(loc('#shotLabel')).not_to_have_text(original)
    click('#prevShot')
    expect(loc('#shotLabel')).to_have_text(original)
    click('#comparePhoto')
    expect(loc('#wipeLeft')).to_have_text('原图')
    loc('#splitView').press('End')
    expect(loc('#splitView')).to_have_value('100')
    click('#comparePhoto')
    loc('#splitView').press('Home')
    expect(loc('#splitView')).to_have_value('0')
    raw = download('#savePly','camera.ply').read_bytes()
    check_ply(raw,65536)
    path = download('#saveRefined','camera.html')
    meta = content(path)
    assert meta['kind']=='3dgs' and meta['terms']==4
    assert len(base64.b64decode(meta['sh']))==65536*16
    assert len(base64.b64decode(meta['base']))==65536*32
    assert meta['project']['look']['projection']=='orthographic'
    assert meta['project']['look']['up']=='-y'
    for forbidden in [b'ring-01.webp','余晖海岬'.encode(),b'data:image/webp']:
        assert forbidden not in raw and forbidden not in path.read_bytes()
    print('Learned first-order PLY and standalone HTML',flush=True)
    with context.expect_page() as film:
        click('#watchFit')
    cinema = film.value
    expect(cinema.locator('#loading')).to_be_hidden(timeout=20000)
    expect(cinema.locator('#detail')).to_contain_text('65,536')
    cinema.screenshot(path=out/'cinema.png')
    cinema.click('#edit')
    projection = cinema.locator('#projection')
    expect(projection).to_have_value('orthographic')
    projection.select_option('perspective')
    cinema.click('#undo')
    expect(projection).to_have_value('orthographic')
    cinema.click('#close')
    cinema.locator('#screen').dblclick()
    expect(cinema.locator('#toast')).to_contain_text('已设置')
    cinema.click('#export')
    again = download('#html','reopened.html',cinema)
    saved = content(again)
    assert saved['project']['look']['projection']=='orthographic' and saved['sh']==meta['sh']
    cinema.close()
    tab = context.new_page()
    tab.goto(again.as_uri())
    expect(tab.locator('#loading')).to_be_hidden(timeout=20000)
    expect(tab.locator('#problem')).to_be_hidden()
    expect(tab.locator('#projection')).to_have_value('orthographic')
    tab.locator('#files').set_input_files(out/'camera.ply')
    expect(tab.locator('#panel')).to_be_visible(timeout=15000)
    expect(tab.locator('#up')).to_have_value('-y')
    tab.screenshot(path=out/'reimported.png')
    tab.click('#export')
    imported = content(download('#html','reimported.html',tab))
    assert imported['base']==meta['base'] and imported['sh']==meta['sh']
    assert imported['project']['look']['up']==meta['project']['look']['up']
    tab.close()

    click('#startFit')
    expect(loc('#fitMeter')).to_have_attribute('max','2400',timeout=30000)
    click('#cancelFit')
    expect(loc('#refineDialog .dialogError')).to_contain_text('取消')
    assert download('#savePly','retained.ply').read_bytes()==raw
    page.keyboard.press('Escape')
    expect(loc('#refineDialog')).to_be_hidden()
    click('#refine')
    expect(loc('#refined')).to_be_visible()
    print('Cancel during training, retain last success, project round-trip and camera undo',flush=True)
    for lang in ['zh','en']:
        if lang=='en':
            click('#closeRefine')
            click('#theme')
            click('#language')
            click('#refine')
        for w,h in [(320,620),(390,844),(721,770),(1024,720),(1366,820)]:
            page.set_viewport_size({'width':w,'height':h})
            assert page.evaluate('document.documentElement.scrollWidth')<=w
            assert loc('#refineDialog').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
            assert not loc('#refineDialog button:visible').evaluate_all(
                'buttons=>buttons.filter(b=>b.scrollWidth>b.clientWidth+2).map(b=>b.id)')
            photo(f'{lang}-{w}')
    click('#closeRefine')
    click('#language')
    click('#theme')
    page.set_viewport_size(dict(width=1366,height=850))
    if args.calibrated:
        photos = sorted(args.calibrated.glob('*.png'))
        table = next(args.calibrated.glob('*_par.txt'))
        loc('#input').set_input_files([*photos,table])
        expect(loc('#strip button')).to_have_count(len(photos),timeout=20000)
        expect(loc('#calibrated')).to_be_visible()
    else:
        click('#advanced')
        loc('#fov').press('ArrowRight')
        page.keyboard.press('Escape')
    expect(loc('#refine')).to_be_hidden()
    click('#generate')
    expect(loc('#refine')).to_be_visible(timeout=30000)
    click('#refine')
    expect(loc('#refined')).to_be_hidden()
    train('quick')
    photo('quick')
    small = download('#savePly','quick.ply').read_bytes()
    check_ply(small,32768)
    html = download('#saveRefined','quick.html')
    assert content(html)['project']['look']['projection']=='perspective'
    if args.calibrated:
        for file in [*photos,table]:
            assert file.name.encode() not in html.read_bytes() and file.name.encode() not in small
    assert not errors,errors
    assert not requests,requests
    print('Dark mode, English, narrow screens, cache invalidation, quick fit and offline operation')
    context.close()


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    instance = pw.chromium.launch(channel=None if args.channel=='chromium' else args.channel)
    try:
        output = (args.output or Path(tmp)).resolve()
        output.mkdir(exist_ok=True,parents=True)
        test(instance,output)
    finally:
        instance.close()
