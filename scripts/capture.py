"""Capture only read-only performance views on a disposable runner."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

out = Path('build/views')
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    page = browser.new_page(viewport={'width':1360,'height':1000}, device_scale_factor=1.5)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    for language, theme in [('es','light'), ('en','dark')]:
        page.goto(f'http://127.0.0.1:8080/?lang={language}&theme={theme}#load')
        expect(page.locator('.plot button').first).to_be_visible()
        page.evaluate('document.fonts.ready')
        page.screenshot(path=out / f'load-{language}.png', full_page=True)
        page.locator('.choices button').nth(1).click()
        page.locator('.choices button').last.click()
        assert 1 <= page.locator('.plot button').count() <= 10
        with page.expect_download() as download:
            page.locator('.download').click()
        assert download.value.path().read_bytes() == Path('build/performance.json').read_bytes()
        page.click('#theme')
        for view in ['summary-view','timeline','network','security','deploy','load']:
            page.click('#menu')
            page.click(f'#drawer a[href="#{view}"]')
            for width in [320,390,768,1360]:
                page.set_viewport_size({'width':width,'height':1000})
                assert page.evaluate('document.body.scrollWidth <= innerWidth'), (width,view)
    browser.close()
    assert not errors, errors
