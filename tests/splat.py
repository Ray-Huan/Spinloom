"""Exercise real WebGL, import, camera edits and offline video export."""
import argparse
import base64
import json
from math import cos, sin, tau
from pathlib import Path
import struct
from tempfile import TemporaryDirectory

import av
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path)
parser.add_argument('--web', help='Open this deployed URL before going offline')
parser.add_argument('--channel', choices=['chrome','msedge'], help='Use an installed browser')
options = parser.parse_args()


def ply(gaussian):
    names = ['x','y','z']
    if gaussian:
        names += ['f_dc_0','f_dc_1','f_dc_2']+[f'f_rest_{j}' for j in range(45)]
        names += ['opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3']
    columns = ['property float '+name for name in names]
    if not gaussian:
        columns.extend('property uchar '+name for name in ['red','green','blue'])
    header = ['ply','format binary_little_endian 1.0','comment metadata-canary',
              'element vertex 256',*columns,'end_header','']
    raw = bytearray('\n'.join(header).encode())
    for i in range(256):
        a = i*tau/256
        raw.extend(struct.pack('<3f',cos(a),.6*sin(a),.28*sin(2*a)))
        if gaussian:
            raw.extend(struct.pack('<56f',1.4,.35,-.3, .7,*([0.]*44),
                                   4,-3,-3.5,-3,1,0,0,0))
        else:
            raw.extend(bytes([192,71,32]))
    return bytes(raw)


def reencode_ply(raw, fields, encoding):
    header, body = raw.split(b'end_header\n', 1)
    header = header.replace(b'binary_little_endian', encoding) + b'end_header\n'
    records = struct.iter_unpack('<'+fields, body)
    if encoding == b'ascii':
        return header + b'\n'.join(' '.join(map(str, point)).encode() for point in records)
    assert encoding == b'binary_big_endian'
    return header + b''.join(struct.pack('>'+fields,*point) for point in records)


def content(path):
    string = path.read_text(encoding='utf8')
    assert 'metadata-canary' not in string and 'source-label' not in string
    marker = '<script type="application/json" id="splat-data">'
    return json.loads(string.split(marker,1)[1].split('</script>',1)[0])


def video(path, width, height, count):
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        assert (stream.width,stream.height)==(width,height)
        frames = [frame for frame in container.decode(stream)]
        assert len(frames)==count
        assert all(abs(frame.time-i/24)<.002 for i,frame in enumerate(frames))
        previews = [f.reformat(80,48,format='gray').to_ndarray() for f in frames[::8]]
        assert all(p.max()-p.min()>32 for p in previews)
        assert any((previews[0]!=p).any() for p in previews[1:])
        print('Decoded',stream.codec_context.name,width,height,count,'frames',flush=True)


def run(browser, out):
    out.mkdir(exist_ok=True,parents=True)
    context = browser.new_context(accept_downloads=True,offline=not options.web,
                                  viewport={'width':1440,'height':900})
    errors, requests = [],[]
    context.on('page',lambda page:page.on('pageerror',lambda e:errors.append(str(e)[:400])))
    context.on('console',lambda m:errors.append(m.text[:400]) if m.type=='error' else None)
    page = context.new_page()
    page.set_default_timeout(30000)
    page.goto(options.web or (root/'docs/splat.html').as_uri(),timeout=120000)
    context.set_offline(True)
    context.on('request',lambda r:requests.append(r.url[:100]) if r.url.startswith('http') else None)
    loc, click = page.locator, page.click

    def ready(p=page):
        expect(p.locator('#loading')).to_be_hidden(timeout=30000)
        expect(p.locator('#problem')).to_be_hidden()
        expect(p.locator('#desk')).not_to_have_attribute('inert','')
        p.wait_for_timeout(150)

    def shot(name):
        page.wait_for_timeout(220)
        page.screenshot(path=out/(name+'.png'), full_page=True)

    def grab(button, filename, p=page):
        with p.expect_download(timeout=120000) as event:
            p.locator(button).click()
        event.value.save_as(out/filename)
        return out/filename

    def set_range(selector, value):
        loc(selector).evaluate("""(el,value)=>{
            el.value = value
            for (const event of ['input','change']) el.dispatchEvent(new Event(event,{bubbles:true}))
        }""",str(value))

    def upload(name, raw):
        loc('#files').set_input_files({'name':name,'mimeType':'application/octet-stream','buffer':raw})
        ready()

    ready()
    expect(loc('#title')).to_have_text('余晖海岬')
    expect(loc('#keys button')).to_have_count(5)
    shot('sample')
    p = grab('#picture','still.png')
    assert struct.unpack('>II',p.read_bytes()[16:24])==(1920,1200)
    click('#screen')
    page.keyboard.press('Space')
    expect(loc('#play')).to_have_attribute('aria-label','暂停')
    expect(loc('#time')).not_to_have_text('00:00.0')
    page.keyboard.press('Space')
    click('#home')
    loc('#screen').dblclick(position={'x':665,'y':345})
    expect(loc('#toast')).to_contain_text('已设置')
    click('#home')
    set_range('#scrub',.5)
    expect(loc('#time')).to_have_text('00:07.0')
    click('#edit')
    expect(loc('#keys button').nth(2)).to_have_attribute('aria-pressed','true')
    page.keyboard.press('ArrowRight')
    set_range('#fov',54)
    click('#add')
    expect(loc('#keys button')).to_have_count(6)
    click('#earlier')
    click('#later')
    click('#remove')
    expect(loc('#keys button')).to_have_count(5)
    click('#undo')
    expect(loc('#keys button')).to_have_count(6)
    expect(loc('#angle')).to_have_text('54°')
    click('#replace')
    set_range('#ev',.15)
    set_range('#radius',1.1)
    set_range('#aperture',.32)
    click('#points')
    expect(loc('#aperture')).to_be_disabled()
    click('#splats')
    click('#orbit')
    expect(loc('#loop')).to_have_attribute('aria-pressed','true')
    expect(loc('#keys button')).to_have_count(4)
    set_range('#duration',2)
    click('#language')
    expect(loc('#title')).to_have_text('Cape Ember')
    click('#export')
    expect(loc('#movie')).to_be_enabled(timeout=30000)
    ext = loc('#movie').inner_text().lower()
    assert ext in ['mp4','webm']
    shot('export')
    raw = grab('#splatFile','sample.splat')
    assert raw.read_bytes()==(root/'fixtures/headland.splat').read_bytes()
    loc('#aspect').select_option('tall')
    page.wait_for_timeout(200)
    box = loc('#screen').bounding_box()
    assert abs(box['width']/box['height']-9/16)<.002
    shot('portrait-preview')
    click('#export')
    expect(loc('#format')).to_have_value('1080x1920')
    expect(loc('#movie')).to_be_enabled()
    click('#movie')
    click('#cancel')
    expect(loc('#progress')).not_to_be_visible(timeout=30000)
    expect(loc('#toast')).to_contain_text('cancelled')
    ready()
    click('#export')
    loc('#format').select_option('720x1280')
    expect(loc('#movie')).to_be_enabled()
    ext = loc('#movie').inner_text().lower()
    path = grab('#movie','portrait.'+ext)
    video(path,720,1280,48)
    ready()
    page.wait_for_timeout(320)
    assert loc('#screen').evaluate('c=>Math.abs(c.width/c.height-9/16)<.002')
    loc('#aspect').select_option('square')
    still = grab('#picture','square.png')
    assert struct.unpack('>II',still.read_bytes()[16:24])==(1080,1080)
    loc('#aspect').select_option('auto')
    expect(loc('#screen')).to_have_attribute('width','1080')
    expect(loc('#screen')).to_have_attribute('height','900')
    print('Camera, keys, focus, PNG, cancel and portrait video',flush=True)

    # Protect edits when an import fails. A malicious title remains plain text.
    title = 'A </script> <b>harbour</b> & $&'
    loc('#name').fill(title)
    loc('#name').press('Tab')
    loc('#files').set_input_files({'name':'bad.splat','mimeType':'application/octet-stream','buffer':b'bad'})
    expect(loc('#replaceScene')).to_be_visible()
    click('#replaceScene .dismiss')
    expect(loc('#title')).to_have_text(title)
    click('#export')
    saved = grab('#html','sample-project.html')
    state = content(saved)
    assert state['project']['title']==title and state['project']['duration']==2
    assert state['project']['look']['aperture']==.32
    assert base64.b64decode(state['base'])==(root/'fixtures/headland.splat').read_bytes()
    upload('bad.splat',b'no')
    expect(loc('#toast')).to_contain_text('incomplete')
    expect(loc('#title')).to_have_text(title)
    shot('error')
    upload('source-label.ply',ply(True))
    expect(loc('#detail')).to_have_text('256 splats')
    expect(loc('#modelInfo')).to_contain_text('SH degree 3')
    expect(loc('#play')).to_be_disabled()
    click('#export')
    expect(loc('#movie')).to_be_disabled()
    expect(loc('#codecInfo')).to_contain_text('two')
    click('#publish .dismiss')
    click('#orbit')
    click('#export')
    exported = grab('#html','cloud.html')
    m = content(exported)
    assert 'Cape Ember' not in exported.read_text(encoding='utf8')
    assert len(base64.b64decode(m['base']))==256*32
    assert len(base64.b64decode(m['sh']))==256*16*4
    assert m['terms']==16
    for file in [saved,exported]:
        reopened = context.new_page()
        reopened.goto(file.resolve().as_uri())
        ready(reopened)
        expect(reopened.locator('#title')).to_have_text(title if file==saved else 'Untitled scene')
        expect(reopened.locator('#keys button')).to_have_count(4)
        reopened.click('#export')
        again = grab('#html','again.html',reopened)
        assert content(again)==content(file)
        reopened.close()
    print('Saved projects, labels, SH, metadata and failed imports',flush=True)

    upload('source-label.PLY',reencode_ply(ply(True),'59f',b'ascii'))
    expect(loc('#modelInfo')).to_contain_text('SH degree 3')
    click('#export')
    text_model = content(grab('#html','text-cloud.html'))
    for key in ['base','sh','terms','frame']:
        assert text_model[key]==m[key],key
    rgb = ply(False)
    upload('rgb-big.ply',reencode_ply(rgb,'3f3B',b'binary_big_endian'))
    expect(loc('#detail')).to_have_text('256 RGB points')
    click('#export')
    big = content(grab('#html','rgb-big.html'))
    text_rgb = reencode_ply(rgb,'3f3B',b'ascii')
    upload('rgb-text.ply',text_rgb)
    click('#export')
    assert content(grab('#html','rgb-text.html'))==big
    click('#orbit')
    invalid = text_rgb.rsplit(b'\n',1)[0]+b'\n0 1 2 0 256 5'
    loc('#files').set_input_files({'name':'broken.ply','mimeType':'application/octet-stream','buffer':invalid})
    click('#confirm')
    ready()
    expect(loc('#toast')).to_contain_text('vertex 256')
    expect(loc('#keys button')).to_have_count(4)
    shot('text-error')
    click('#export')
    retained = content(grab('#html','retained.html'))
    assert retained['base']==big['base'] and len(retained['project']['keys'])==4
    upload('rgb.ply',rgb)
    click('#export')
    assert content(grab('#html','rgb-little.html'))==big
    print('ASCII, little- and big-endian PLY, vertex errors and retained edits',flush=True)
    expect(loc('#detail')).to_contain_text('RGB points')
    expect(loc('#points')).to_have_attribute('aria-pressed','true')
    loc('#up').select_option('x')
    loc('#sky').select_option('2')
    click('#splats')
    click('#undo')
    expect(loc('#points')).to_have_attribute('aria-pressed','true')
    loc('#files').set_input_files({'name':'source-label.splat','mimeType':'application/octet-stream',
                                   'buffer':base64.b64decode(m['base'])})
    click('#confirm')
    ready()
    expect(loc('#detail')).to_have_text('256 splats')
    loc('#name').fill('很长的标题' * 12)
    loc('#name').press('Tab')
    page.emulate_media(color_scheme='dark')
    for width,height in [(390,844),(320,600),(820,420),(1024,768)]:
        page.set_viewport_size({'width':width,'height':height})
        expect(loc('#close')).to_be_in_viewport()
        expect(loc('#screen')).to_be_in_viewport()
        shot('panel-'+str(width))
        click('#close')
        assert page.evaluate('document.documentElement.scrollWidth')<=width
        assert len(loc('#title').inner_text())==52
        assert loc('#title').evaluate('e=>e.scrollWidth>e.clientWidth && getComputedStyle(e).textOverflow==="ellipsis"')
        shot('compact-'+str(width))
        click('#edit')
    # The nearer of two opaque ellipsoids must change when orbiting 180°.
    page.set_viewport_size({'width':1024,'height':696})
    sample = bytearray()
    for z, rgb in [(-1,(255,0,0)),(1,(0,0,255))]:
        sample.extend(struct.pack('<6f8B',0,0,z,.44,.44,.15,*rgb,255,255,128,128,128))
    # Balance the two axes to prevent automatic broadside framing.
    for x in [-1,1]:
        sample.extend(struct.pack('<6f8B',x,0,0,.05,.05,.05,0,255,0,255,255,128,128,128))
    loc('#files').set_input_files({'name':'depth.splat','mimeType':'application/octet-stream',
                                   'buffer':bytes(sample)})
    click('#confirm')
    ready()
    click('#orbit')
    def centre():
        page.wait_for_timeout(230)
        return loc('#screen').evaluate("""c=>{
            const gl=c.getContext('webgl2'), pixel=new Uint8Array(4)
            gl.readPixels(c.width>>1,c.height>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
            return [...pixel]
        }""")
    red = centre()
    click('#keys button:nth-child(3)')
    blue = centre()
    assert red[0]>200 and red[2]<50 and blue[2]>200 and blue[0]<50,(red,blue)
    page.evaluate("""()=>{
        const gl=document.querySelector('#screen').getContext('webgl2')
        window.lose=gl.getExtension('WEBGL_lose_context')
        lose.loseContext()
    }""")
    expect(loc('#problem')).to_be_visible()
    page.wait_for_timeout(250)
    page.evaluate('()=>lose.restoreContext()')
    expect(loc('#problem')).to_be_hidden(timeout=15000)
    ready()
    assert centre()==blue
    print('Front/back occlusion and restored WebGL frame',flush=True)
    assert not errors,errors
    assert not requests,requests
    context.close()
    print('RGB, .splat, narrow layouts, dark mode and offline operation',flush=True)


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    instance = pw.chromium.launch(channel=options.channel,args=['--enable-unsafe-swiftshader'])
    try:
        run(instance, (options.output or Path(tmp)).resolve())
    finally:
        instance.close()
