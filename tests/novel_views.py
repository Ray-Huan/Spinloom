"""Compare two exported camera models on 24 intermediate Blender views.

Render the test set with scripts/render_sample.py --count 48. The studio
only sees its bundled 24 views. The odd reference images stay in Python.
"""
import argparse
import base64
from io import BytesIO
import json
from math import pi, radians, tan
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('reference', type=Path)
parser.add_argument('--output', type=Path)
parser.add_argument('--channel', default='chrome', choices=['chrome','msedge'])
args = parser.parse_args()


def camera_zoom():
    # Match the orthographic fit in turntable() using only the original masks.
    extents = []
    for path in sorted((root/'fixtures/camera').glob('*.webp')):
        with Image.open(path) as image:
            assert image.size == (640,640)
            y,x = np.where(np.asarray(image.convert('RGBA'))[:,:,3]>=128)
        drift = max(abs(x.min()+x.max()-639), abs(y.min()+y.max()-639))
        extents.append(max(x.max()-x.min()+1,y.max()-y.min()+1)+drift)
    assert len(extents)==24
    return max(extents)*.585


def set_path(document,zoom):
    start = '<script type="application/json" id="splat-data">'
    head,raw = document.split(start,1)
    content,tail = raw.split('</script>',1)
    scene = json.loads(content)
    assert scene['project']['look']['projection']=='orthographic'
    # Both models are in hull coordinates. Set the same framing and camera
    # path without changing any encoded positions, colours or shader code.
    scene['frame'] = dict(center=[0,0,0],radius=1)
    distance = 320/(zoom*tan(radians(43)/2))
    scene['project']['keys'] = [
        dict(az=pi*(2*i+1)/24,el=radians(12),d=distance,fov=43,target=[0,0,0])
        for i in range(24)]
    return head+start+json.dumps(scene).replace('<',r'\u003c')+'</script>'+tail


def measure(context,path,reference,output):
    page = context.new_page()
    page.set_viewport_size(dict(width=640,height=640))
    page.goto(path.as_uri())
    expect(page.locator('#desk')).not_to_have_attribute('inert','',timeout=20000)
    expect(page.locator('#keys button')).to_have_count(24)
    results = []
    last = None
    for i,(pixels,mask) in enumerate(reference):
        page.locator('#keys button').nth(i).evaluate('b=>b.click()')
        page.wait_for_timeout(220)
        uri = page.locator('#screen').evaluate('c=>c.toDataURL()')
        raw = base64.b64decode(uri.split(',')[1])
        assert raw!=last, 'Frame did not change'
        last = raw
        if output:
            (output/f'{path.stem}-{2*i+1:02}.png').write_bytes(raw)
        with Image.open(BytesIO(raw)) as image:
            assert image.size == (640,640)
            delta = np.asarray(image.convert('RGB'),dtype=float)[mask]-pixels
        results.append(float(np.mean(np.abs(delta))))
    page.close()
    return results


def run(browser,work):
    context = browser.new_context(offline=True,accept_downloads=True,device_scale_factor=1)
    errors = []
    context.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
    page = context.new_page()
    page.goto((root/'docs/index.html').as_uri())
    expect(page.locator('#refine')).to_be_visible(timeout=30000)
    page.click('#export')
    with page.expect_download() as quick:
        page.click('#saveCinema')
    quick.value.save_as(work/'quick.html')
    page.click('#refine')
    page.click('#startFit')
    expect(page.locator('#refined')).to_be_visible(timeout=120000)
    with page.expect_download() as trained:
        page.click('#saveRefined')
    trained.value.save_as(work/'trained.html')
    page.close()
    zoom = camera_zoom()
    reference = []
    for i in range(1,48,2):
        with Image.open(args.reference/f'ring-{i:02}.webp') as image:
            assert image.size == (640,640)
            rgba = np.asarray(image.convert('RGBA'))
        mask = rgba[:,:,3]==255
        assert np.count_nonzero(mask)>20000
        reference.append((rgba[mask,:3],mask))
    results = {}
    for method in ('quick','trained'):
        exported = (work/(method+'.html')).read_text(encoding='utf-8')
        path = work/(method+'-angles.html')
        path.write_text(set_path(exported,zoom),encoding='utf-8')
        results[method] = measure(context,path,reference,args.output)
        print(method,'foreground RGB MAE',round(float(np.mean(results[method])),3),flush=True)
    assert not errors, errors
    wins = sum(a>b for a,b in zip(results['quick'],results['trained']))
    print('Lower error on',wins,'of 24 intermediate views')
    if args.output:
        (work/'errors.json').write_text(json.dumps(results,indent=2))
    assert wins>=18 and np.mean(results['trained'])<np.mean(results['quick'])
    context.close()


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    instance = pw.chromium.launch(channel=args.channel)
    try:
        work = (args.output or Path(tmp)).resolve()
        work.mkdir(exist_ok=True,parents=True)
        run(instance,work)
    finally:
        instance.close()
