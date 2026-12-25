"""Record the captioned demo video and the screenshots from the running site (Playwright + Edge).
Start the site first:  node pipeline/serve.mjs     Then:  python -I tools/record_demo.py
"""
import shutil, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SHOTS, VID = ROOT / "docs/screens", ROOT / "docs/video"
URL = "http://localhost:4173/"
FFMPEG = shutil.which("ffmpeg") or "D:/Tools/ffmpeg-9.1/bin/ffmpeg.exe"
OVERLAY = """() => { if (window.__o) return; window.__o = 1; const s = document.createElement('style');
s.textContent = `#cap{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);width:max-content;max-width:1080px;background:#16203a;color:#fff;
font:600 20px/1.35 "Segoe UI",sans-serif;padding:11px 20px;border-radius:10px;z-index:9999;text-align:center}#cap:empty{display:none}
#card{position:fixed;inset:0;background:#16203a;color:#fff;z-index:10000;display:flex;flex-direction:column;align-items:center;justify-content:center;
font-family:"Segoe UI",sans-serif;text-align:center}#card h1{font-size:52px;margin:0 0 14px}#card p{font-size:23px;max-width:880px;line-height:1.45;margin:6px;color:#d5dcee}
#card:empty{display:none}.__hit{outline:3px solid #e07b00!important;outline-offset:3px}`;
document.documentElement.append(s); for (const i of ['cap','card']) { const d = document.createElement('div'); d.id = i; document.documentElement.append(d); } }"""

def main():
    SHOTS.mkdir(parents=True, exist_ok=True); VID.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        br = p.chromium.launch(channel="msedge", headless=True)
        size = {"width": 1280, "height": 800}
        ctx = br.new_context(viewport=size, record_video_dir=str(VID), record_video_size=size, color_scheme="light", locale="en-US")
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(URL); pg.wait_for_selector("tr[data-act], table tr"); pg.evaluate(OVERLAY)
        cap = lambda t, s=4: (pg.evaluate("t=>document.getElementById('cap').textContent=t", t), time.sleep(s))
        def card(h, s):
            pg.evaluate("h=>document.getElementById('card').innerHTML=h", h); time.sleep(s)
            pg.evaluate("()=>document.getElementById('card').innerHTML=''")
        def shot(n):
            pg.evaluate("()=>document.getElementById('cap').style.visibility='hidden'")
            pg.screenshot(path=str(SHOTS / f"{n}.png"))
            pg.evaluate("()=>document.getElementById('cap').style.visibility=''")
        def go(sel, click=True):
            l = pg.locator(sel).first; l.scroll_into_view_if_needed()
            l.evaluate("e=>{e.classList.add('__hit');setTimeout(()=>e.classList.remove('__hit'),900)}"); time.sleep(.9)
            if click: l.click()
            time.sleep(.5)
        top = lambda: (pg.evaluate("()=>window.scrollTo({top:0,behavior:'smooth'})"), time.sleep(.8))
        steps(pg, cap, card, shot, go, top)
        path = pg.video.path(); ctx.close(); br.close()
    out = VID / "syllabus_passport_demo.mp4"
    subprocess.run([FFMPEG, "-y", "-i", path, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-r", "30", str(out)], check=True, capture_output=True)
    Path(path).unlink()
    print("page errors:", errs, "| video:", out, out.stat().st_size)

def steps(pg, cap, card, shot, go, top):
    card("<h1>Syllabus Passport</h1><p>You take a course on exchange. Will it count when you get home?</p><p>The rule is public. Nobody applies it to your two syllabi for you. This does.</p>", 6)
    cap("Home course: Linear Algebra, 34 teaching units. Taken abroad: MIT 18.06. Rule: a Shanghai Jiao Tong college guide.", 5); shot("01_result")
    cap("21 of 34 units are clearly covered. 12 more are disputed. The guide asks for about 70%, so the answer is “needs confirmation”.", 6)
    go("tr:has-text('Composition and Invertibility')")
    cap("Click a unit: the home line, the MIT lines it was matched to, and all three model runs. You can overrule any of them.", 6); shot("02_evidence")
    pg.locator("text=Reading A").first.scroll_into_view_if_needed(); time.sleep(.5)
    cap("Hours: the same course is 2.25 credits or 3, depending on how the rule defines a class hour. The tool shows both and says who to ask.", 7); shot("03_hours")
    top(); go("[data-act=options]")
    cap("“Make it count” searches for the smallest change that closes the gap.", 5); shot("04_make_it_count")
    top(); sel = pg.locator("select").nth(1); sel.select_option(index=2); time.sleep(.6)
    cap("Same two courses, Zhejiang University's written rule. Here it is enough for the instructor to confirm three units.", 6); shot("05_other_rule")
    go("[data-view=review]")
    cap("Reviewer view. The instructor answers those three units.", 2)
    for name in ["Vector Spaces and Their Subspaces", "Linear Transformation", "Inner Product Spaces"]:
        row = pg.locator("tr", has=pg.get_by_text(name, exact=True)).first
        row.scroll_into_view_if_needed(); row.click(); time.sleep(.6); go("[data-act=decide][data-rel=equivalent]")
    top(); cap("The result is counted again: it now meets the written requirements. The decision itself stays with the university.", 6); shot("06_reviewer")
    print("verdict after review:", pg.locator("main").inner_text().split("Save as plan A")[0].strip().splitlines()[-1])
    go("[data-view=packet]")
    cap("The packet for the instructor: every line of the working, with the original rule text and its page.", 6); shot("07_packet")
    top(); go("[data-view=own]"); go("[data-act=sample]")
    cap("Now any two courses. Paste both topic lists and type in your university's rule. This pair is invented.", 6); shot("08_your_courses")
    go("#own-form button.primary")
    cap("The page suggests matching lines from shared words. Nothing counts as covered until you confirm it.", 6); shot("09_suggestions")
    for _ in range(7): pg.locator(".evidence [data-rel=equivalent]").first.click(); time.sleep(.7)
    pg.locator("#chk-prior").check(); top()
    cap("Seven rows confirmed and approval ticked: the rule is met. The packet and an English email are ready.", 6); shot("10_own_result")
    print("own verdict:", pg.locator(".verdict .big").inner_text())
    pg.evaluate("()=>document.getElementById('cap').textContent=''")
    card("<h1>The model proposes. Code counts. The instructor decides.</h1><p>Real public syllabi and three real rule documents, all quoted with sources.</p><p>Runs in the browser. No account, nothing uploaded.</p>", 6)

main()
