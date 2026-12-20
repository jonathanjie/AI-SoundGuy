"""Playwright review. All browser responses are provided locally from the HTML artifact."""

import json
import os
import shutil
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

pagefile = Path(sys.argv[1] if len(sys.argv) > 1 else "AI-SoundGuy-Helium.html").resolve()
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"), args=["--mute-audio"]
    )
    page = browser.new_page(viewport={"width": 1410, "height": 1030})
    q = page.locator
    requests = []
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("request", lambda req: requests.append(req.url[:100]))
    page.set_default_timeout(4000)
    url = "http://127.0.0.1:8654/review"
    page.route(
        url,
        lambda route: route.fulfill(
            status=200, body=pagefile.read_bytes(), content_type="text/html; charset=utf-8"
        ),
    )
    page.goto(url, wait_until="load")

    def wait_for(expr):
        for _ in range(100):
            if page.evaluate(expr):
                return
            page.wait_for_timeout(32)
        raise AssertionError((expr, errors))

    print("Load", q("h1").inner_text(), errors)
    page.screenshot(path="desktop-review.png", full_page=True)
    assert q("[data-track]").count() == 9
    assert q("[data-pair]").count() == 12
    assert q("#matrix tr").count() == 12
    assert q("#prev").is_disabled()
    assert q("#current").inner_text() == "Full mix"
    assert q("#levels tr").count() == 3
    assert "Bass fader +6 dB" in q("#verdict").inner_text()
    assert "Drums high shelf +9 dB" in q("#verdict").inner_text()
    assert (
        q("#prompt")
        .text_content()
        .endswith(
            " ".join(
                f"{v:.1f}" for v in json.loads(Path("measurements/01.json").read_text())["Pad"]["b"]
            )
        )
    )
    q("#play").click()
    wait_for("isPlaying && ctx.currentTime-startTime>.13")
    assert page.evaluate(
        "parts.length===18 && parts.every(p=>p.node.buffer.sampleRate===24000 && p.node.buffer.length===96000)"
    )
    t0 = page.evaluate("startTime")
    q('[data-track="3"]').click()
    q("#test").click()
    wait_for("parts[7].gain.gain.value>.999 && parts[0].gain.gain.value<.001")
    assert q("#current").inner_text() == "Bass"
    assert page.evaluate("startTime") == t0
    q("#diff").click()
    wait_for("parts[6].gain.gain.value<-.999 && parts[7].gain.gain.value>.999")
    assert page.evaluate("mono(selected(),'d').some(v=>v!==0)")
    q('[data-track="1"]').click()
    wait_for("parts[2].gain.gain.value<-.999 && parts[3].gain.gain.value>.999")
    assert page.evaluate("mono(selected(),'d').every(v=>v===0)")
    q("#play").click()
    assert page.evaluate("!isPlaying && !parts.length && playHead>0")
    q("#loop").uncheck()
    q("#waveform").press("End")
    q("#play").click()
    wait_for("!isPlaying && playHead===0")
    q("#next").click()
    q('[data-track="3"]').click()
    print("Playback, synchronized A/B, gain routing and null test passed.")
    assert q("#current").inner_text() == "Bass"
    assert "−4.5" in q("#levels").inner_text()
    q("#hide").click()
    assert q("#board").is_hidden() and q("#verdict").is_hidden()
    q("#hide").click()
    assert q("#board").is_visible() and q("#verdict").is_visible()
    q('[data-row="11"] button').click()
    assert q("#next").is_disabled() and q("#pair").input_value() == "11"
    q("#pair").select_option("6")
    assert page.evaluate("row().tracks.every(t=>mono(t,'d').every(v=>v===0))")
    for n in range(12):
        q("#pair").select_option(str(n))
        assert page.evaluate("""row().tracks.every(t=>{
            let a=mono(t,'a'),b=mono(t,'b');
            const rms=pcm=>10*Math.log10(pcm.reduce((acc,v)=>acc+v*v,0)/pcm.length);
            return Math.abs(rms(a)-t.a[0])<=.051 && Math.abs(rms(b)-t.b[0])<=.051;
        })""")
    print("All 216 audio excerpts match the meter data. Case selectors and hidden answers passed.")
    q("#pair").select_option("1")
    q('[data-track="3"]').click()
    q("#test").click()
    for width in [1210, 1030, 935, 800, 668, 430, 390, 360, 320]:
        page.set_viewport_size({"width": width, "height": 852})
        size = page.evaluate("""[innerWidth,document.documentElement.scrollWidth,
               document.querySelector('.levels').offsetWidth,document.querySelector('.levels').scrollWidth]""")
        assert size[0] == size[1] and abs(size[2] - size[3]) <= 1, size
        if width in (390, 935):
            page.screenshot(path=f"view-{width}.png", full_page=True)
    print("9 widths checked. Browser requests", requests, "errors", errors)
    assert requests == [url] and not errors
    browser.close()
