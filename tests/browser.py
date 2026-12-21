"""Optional browser test. Run with python3 -m tests.browser [--screenshots]."""
import os
from pathlib import Path
import sys
import tempfile

from playwright.sync_api import sync_playwright, expect
from scripts.local import Lab, ROOT, compile_java


def check(page, url, token):
    page.goto(url)
    expect(page.locator("#active")).to_have_text("Blue")
    page.locator(".green button").click()
    page.fill("#secret", "wrong")
    page.click("#confirm")
    expect(page.locator("#error")).to_contain_text("incorrecto")
    page.fill("#secret", token)
    page.click("#confirm")
    expect(page.locator("#active")).to_have_text("Green")
    page.click(".preview button")
    page.click("#confirm")
    expect(page.locator("#result")).to_contain_text("bloqueado")
    expect(page.locator("#events li").first).to_contain_text("Bloqueo")
    assert page.request.get(url + "/live").json()["slot"] == "green"
    # Return from Overview with the operator session still in memory.
    page.click("#theme")
    page.click('a[href="#summary-view"]')
    expect(page.locator("h1")).to_have_text("Resumen")
    page.click(".brand")
    expect(page.locator("h1")).to_have_text("Despliegues")
    expect(page.locator("html")).to_have_class("dark")
    assert "theme=dark" in page.url and page.url.endswith("#deploy")
    expect(page.locator("#accessText")).to_have_text("Cerrar sesión")
    page.click(".langs [lang=es]")
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.click(".langs [lang=en]")
    expect(page.locator("#accessText")).to_have_text("Cerrar sesión")
    assert token not in page.url
    page.click("#rollback")
    expect(page.locator("#authFields")).to_be_hidden()
    page.click("#confirm")
    expect(page.locator("#active")).to_have_text("Blue")
    expect(page.locator("#events li").first).to_contain_text("Reversión")
    assert page.request.get(url + "/live").json()["slot"] == "blue"
    assert not page.context.storage_state()["origins"]
    page.reload()
    expect(page.locator("#accessText")).to_have_text("Acceso de operador")
    expect(page.locator("html")).to_have_class("dark")
    page.click("#theme")
    expect(page.locator("#events li")).to_have_count(4)
    assert not page.input_value("#secret")
    assert token not in page.content()
    page.locator('[lang="en"]').click()
    expect(page.locator("h1")).to_have_text("Deployments")
    expect(page.locator("#events li").first).to_contain_text("Rollback")
    expect(page.locator("#blocks")).to_have_text("1")
    page.click("#rollback")
    expect(page.locator("#dialogTitle")).to_have_text("Roll back to Green")
    page.click("#cancel")
    page.reload()
    expect(page.locator("#accessText")).to_have_text("Operator access")
    assert page.evaluate("document.fonts.load('600 16px Manrope').then(f => f.length > 0)")
    for width in [320, 390, 768, 1024, 1360]:
        page.set_viewport_size({"width":width, "height":920})
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), width
        if "--screenshots" in sys.argv and width in [390, 1360]:
            name = "mobile-en" if width == 390 else "dashboard-en"
            page.screenshot(path=ROOT / "docs" / (name + ".png"), full_page=True)
    page.locator('[lang="es"]').click()
    expect(page.locator("h1")).to_have_text("Despliegues")
    expect(page.locator("#blocks")).to_have_text("1")
    page.evaluate("document.fonts.ready")
    for width in [320, 390, 768, 1024, 1360]:
        page.set_viewport_size({"width":width, "height":920})
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), width
        if "--screenshots" in sys.argv and width in [390, 1360]:
            name = "mobile" if width == 390 else "dashboard"
            page.screenshot(path=ROOT / "docs" / (name + ".png"), full_page=True)


if __name__ == "__main__":
    compile_java()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as playwright:
        data = Path(tmp)
        with Lab(18940, data).running() as lab:
            browser = playwright.chromium.launch(executable_path=os.getenv("BROWSER_BIN"))
            page = browser.new_page(locale="es-ES", timezone_id="Europe/Madrid")
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            check(page, lab.url, (data / "operator.token").read_text().strip())
            browser.close()
            assert not errors, errors
            print("PASS: operator access, rejection, promotion, readiness gate, rollback, logout, five widths")
