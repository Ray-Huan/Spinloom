"""Exercise the built app in an offline Chromium context. Optional fixtures stay local."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--video', type=Path, help='Optional short WebM or MP4 with one complete spin')
parser.add_argument('--calibrated', type=Path, help='Optional Middlebury ring (PNG and *_par.txt)')
parser.add_argument('--output', type=Path, help='Keep downloads and screenshots for inspection')
parser.add_argument('--web', help='Check a deployed studio URL, then go offline')
args = parser.parse_args()


def run(browser, destination):
    context = browser.new_context(viewport={'width': 1400, 'height': 890}, offline=not args.web,
                                  reduced_motion='reduce', accept_downloads=True)
    errors, requests = [], []
    context.on('page', lambda p: p.on('pageerror', lambda e: errors.append(str(e)[:250])))
    context.on('request', lambda r: requests.append(r.url) if r.url.startswith('http') else None)
    tab = context.new_page()
    tab.set_default_timeout(25000)
    tab.goto(args.web or (root/'docs/index.html').as_uri())
    if args.web:
        context.set_offline(True)
    loc = tab.locator
    click = tab.click
    expect(loc('#metrics')).to_be_visible(timeout=25000)
    expect(loc('#strip button')).to_have_count(24)
    print('Sample',loc('#triangles').inner_text(),loc('#fit').inner_text(),flush=True)
    tab.screenshot(path=destination/'studio.png',full_page=True)
    for i in [1,2,0]:
        b = loc('#styles button').nth(i)
        b.click()
        expect(b).to_have_attribute('aria-pressed','true')
    click('#larger')
    expect(loc('#zoom')).not_to_have_text('100%')
    click('#home')
    expect(loc('#zoom')).to_have_text('100%')
    click('#screen')
    before = loc('#angle').inner_text()
    tab.keyboard.press('ArrowRight')
    expect(loc('#angle')).not_to_have_text(before)

    for kind in ['Glb','Viewer','Photos','Cinema']:
        click('#export')
        with tab.expect_download() as event:
            click('#save'+kind)
        download = event.value
        path = destination/download.suggested_filename
        download.save_as(path)
        binary = path.read_bytes()
        assert len(binary)>30000 and b'ring-01.webp' not in binary
        print('Download',path.name,len(binary),flush=True)
        if kind=='Glb':
            assert binary[:4]==b'glTF' and int.from_bytes(binary[8:12],'little')==len(binary)
            continue
        player = context.new_page()
        player.goto(path.resolve().as_uri())
        if kind=='Cinema':
            expect(player.locator('#loading')).to_be_hidden(timeout=20000)
            expect(player.locator('#problem')).to_be_hidden()
            expect(player.locator('#title')).to_have_text('环拍作品')
            expect(player.locator('#loop')).to_have_attribute('aria-pressed','true')
            assert '余晖海岬' not in binary.decode('utf8')
            player.screenshot(path=destination/'Cinema.png', full_page=True)
            player.click('#edit')
            expect(player.locator('#keys button')).to_have_count(4)
            player.click('#keys button:nth-child(2)')
            expect(player.locator('#time')).to_have_text('00:02.5')
            player.close()
            continue
        expect(player.locator('main')).to_have_attribute('aria-busy','false',timeout=15000)
        expect(player.locator('#readout')).not_to_be_empty(timeout=15000)
        expect(player.locator('#problem')).to_be_hidden()
        player.click('#larger')
        expect(player.locator('#zoom')).not_to_have_text('100%')
        if kind=='Viewer':
            player.locator('#styles button').nth(1).click()
        else:
            expect(player.locator('#readout')).to_contain_text('/ 24')
            pixels = player.locator('[data-flat]').evaluate(
                "c => c.getContext('2d').getImageData(c.width/2, c.height/2, 1, 1).data[3]")
            assert pixels > 0
        player.screenshot(path=destination/(kind+'.png'))
        player.close()

    click('#inspect')
    expect(loc('#difference')).to_be_checked()
    click('#eraseMask')
    rect = loc('#screen').bounding_box()
    x,y = rect['x']+rect['width']/2, rect['y']+rect['height']/2
    tab.mouse.move(x,y)
    tab.mouse.down()
    tab.mouse.move(x+24,y+30,steps=5)
    tab.mouse.up()
    expect(loc('#undo')).to_be_enabled()
    expect(loc('#metrics')).to_be_hidden()
    click('#undo')
    expect(loc('#redo')).to_be_enabled()
    click('#redo')
    click('#undo')
    click('#done')
    click('[data-level="64"]')
    click('#generate')
    expect(loc('#metrics')).to_be_visible(timeout=25000)
    print('Rebuilt after editing',loc('#fit').inner_text(),flush=True)
    click('[data-level="144"]')
    click('#generate')
    click('#stop')
    expect(loc('#progress')).to_be_hidden()
    expect(loc('#metrics')).to_be_hidden()
    expect(loc('#strip button')).to_have_count(24)

    # A failed import must leave the current photo set intact.
    loc('#input').set_input_files({'name':'corrupt.png','mimeType':'image/png','buffer':b'bad'})
    expect(loc('#notice.problem')).to_be_visible()
    expect(loc('#strip button')).to_have_count(24)
    click('#dismiss')
    sample = sorted((root/'fixtures/camera').glob('*.webp'))
    loc('#input').set_input_files([sample[1],sample[0]])
    expect(loc('#strip button')).to_have_count(2)
    expect(loc('#filename')).to_have_text(sample[0].name)
    expect(loc('#generate')).to_be_disabled()
    click('#later')
    expect(loc('#counter')).to_have_text('2 / 2')
    click('#earlier')
    expect(loc('#filename')).to_have_text(sample[0].name)
    click('#remove')
    expect(loc('#export')).to_be_disabled()
    click('#remove')
    expect(loc('#empty')).to_be_visible()
    tab.screenshot(path=destination/'empty.png')
    loc('#input').set_input_files(sample[:2])
    expect(loc('#strip button')).to_have_count(2)
    with tab.expect_file_chooser() as chooser:
        click('#append')
    chooser.value.set_files(sample[2:5])
    expect(loc('#strip button')).to_have_count(5)
    expect(loc('#generate')).to_be_enabled()
    print('Cancel, import error, sort, reorder, remove and append passed.',flush=True)

    if args.video:
        with tab.expect_file_chooser() as chooser:
            click('#open')
        chooser.value.set_files(args.video.resolve())
        expect(loc('#videoDialog')).to_be_visible(timeout=20000)
        loc('#samples').select_option('12')
        click('#extract')
        expect(loc('#strip button')).to_have_count(12,timeout=30000)
        click('#generate')
        expect(loc('#metrics')).to_be_visible(timeout=25000)
        print('Video',loc('#triangles').inner_text(),loc('#fit').inner_text(),flush=True)
    if args.calibrated:
        photos = sorted(args.calibrated.glob('*.png'))
        poses = next(args.calibrated.glob('*_par.txt'))
        with tab.expect_file_chooser() as chooser:
            click('#open')
        chooser.value.set_files(photos+[poses])
        expect(loc('#strip button')).to_have_count(len(photos),timeout=20000)
        expect(loc('#calibrated')).to_be_visible()
        click('#generate')
        expect(loc('#metrics')).to_be_visible(timeout=30000)
        print('Calibrated',loc('#triangles').inner_text(),loc('#fit').inner_text(),flush=True)
        tab.screenshot(path=destination/'calibrated.png')
        click('#export')
        with tab.expect_download() as event:
            click('#saveCinema')
        project = destination/'calibrated-cinema.html'
        event.value.save_as(project)
        assert poses.name not in project.read_text(encoding='utf8')
        cinema = context.new_page()
        cinema.goto(project.resolve().as_uri())
        expect(cinema.locator('#loading')).to_be_hidden(timeout=20000)
        expect(cinema.locator('#problem')).to_be_hidden()
        expect(cinema.locator('#loop')).to_have_attribute('aria-pressed','true')
        print('Calibrated cinema',cinema.locator('#detail').inner_text(),flush=True)
        cinema.screenshot(path=destination/'calibrated-cinema.png')
        cinema.close()
        with tab.expect_file_chooser() as chooser:
            click('#append')
        chooser.value.set_files(sample[:1])
        expect(loc('#notice.problem')).to_be_visible()
        expect(loc('#calibrated')).to_be_visible()
        expect(loc('#strip button')).to_have_count(len(photos))

    click('#language')
    click('#theme')
    for width,height in [(820,1180),(375,812),(320,640)]:
        tab.set_viewport_size({'width':width,'height':height})
        assert tab.evaluate('document.documentElement.scrollWidth')<=width
        tab.screenshot(path=destination/f'compact-{width}.png',full_page=True)
    assert not errors, errors
    assert len(requests) <= (1 if args.web else 0), requests
    print('Browser checks passed.',flush=True)
    context.close()


if __name__=='__main__':
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        folder = args.output or Path(tmp)
        folder.mkdir(exist_ok=True, parents=True)
        browser = p.chromium.launch(args=['--enable-unsafe-swiftshader'])
        run(browser,folder)
        browser.close()
