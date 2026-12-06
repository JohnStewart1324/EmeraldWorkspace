"""Record each ad scene from the local Emerald demo at phone size (CDP screencast)."""
import time, asyncio, base64, json, os, shutil, subprocess, sys
import imageio_ffmpeg
from playwright.async_api import async_playwright

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
URL = "http://localhost:5173/"
W, H, DPR = 390, 844, 3
OUT = sys.argv[1] if len(sys.argv) > 1 else "clips"
FPS = 30

TOUCH_JS = """
(() => {
  if (window.__touchViz) return; window.__touchViz = true;
  const style = document.createElement('style');
  style.textContent = `.tv-dot{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
    background:rgba(16,120,74,.28);border:2px solid rgba(16,120,74,.55);pointer-events:none;z-index:2147483647;
    animation:tvp .55s ease-out forwards}@keyframes tvp{0%{transform:scale(.4);opacity:1}100%{transform:scale(1.35);opacity:0}}
    html{scrollbar-width:none} ::-webkit-scrollbar{display:none}`;
  document.documentElement.appendChild(style);
  window.__tap = (x, y) => { const d = document.createElement('div'); d.className='tv-dot';
    d.style.left = x+'px'; d.style.top = y+'px'; document.body.appendChild(d); setTimeout(()=>d.remove(), 700); };
  window.__smoothScroll = (to, ms) => new Promise(r => { const s = window.scrollY, t0 = performance.now();
    const ease = t => t<.5 ? 4*t*t*t : 1-Math.pow(-2*t+2,3)/2;
    const step = now => { const k = Math.min(1,(now-t0)/ms); window.scrollTo(0, s+(to-s)*ease(k)); k<1 ? requestAnimationFrame(step) : r(); };
    requestAnimationFrame(step); });
})();
"""

class Recorder:
    def __init__(self, page, cdp):
        self.page, self.cdp, self.frames = page, cdp, []
    async def start(self):
        self.frames = []; self.t0 = time.time()
        self.cdp.on("Page.screencastFrame", self._on)
        await self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 95,
            "maxWidth": W*DPR, "maxHeight": H*DPR, "everyNthFrame": 1})
    def _on(self, ev):
        self.frames.append((ev["metadata"]["timestamp"], ev["data"]))
        asyncio.ensure_future(self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]}))
    async def stop(self, name):
        await asyncio.sleep(0.3)
        t1 = time.time()
        await self.cdp.send("Page.stopScreencast")
        self.cdp.remove_listener("Page.screencastFrame", self._on)
        d = os.path.join(OUT, name + "_frames"); shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
        lines = []
        fr = self.frames
        fr = [(min(self.t0, fr[0][0]), fr[0][1])] + fr[1:]
        for i, (ts, data) in enumerate(fr):
            p = os.path.join(d, f"{i:05d}.jpg")
            with open(p, "wb") as f: f.write(base64.b64decode(data))
            dur = (fr[i+1][0] - ts) if i+1 < len(fr) else max(t1 - ts, 0.05)
            lines.append(f"file '{os.path.abspath(p)}'\nduration {max(dur, 0.001):.4f}")
        lines.append(f"file '{os.path.abspath(p)}'")
        lst = os.path.join(d, "list.txt")
        with open(lst, "w") as f: f.write("\n".join(lines).replace("\\", "/"))
        out = os.path.join(OUT, name + ".mp4")
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
            "-vf", f"fps={FPS},scale={W*DPR}:{H*DPR}:flags=lanczos,format=yuv420p",
            "-c:v", "libx264", "-crf", "12", "-preset", "slow", out], check=True)
        shutil.rmtree(d)
        print(f"{name}: {len(fr)} frames, {t1-fr[0][0]:.1f}s -> {out}")

async def tap(page, locator):
    await locator.scroll_into_view_if_needed()
    box = await locator.bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    await page.evaluate("([x,y]) => window.__tap(x,y)", [x, y])
    await page.wait_for_timeout(180)
    await locator.click()

async def dismiss_banner(page):
    banner = page.get_by_text("Brokerage data import failed")
    if await banner.count():
        btn = banner.locator("xpath=ancestor::*[.//button][1]").get_by_role("button").first
        await btn.click()
        await page.wait_for_timeout(300)

async def fresh(page, tab=None):
    await page.goto(URL)
    await page.wait_for_selector("text=Total Balance")
    await page.evaluate(TOUCH_JS)
    await page.wait_for_timeout(4000)
    await dismiss_banner(page)
    if tab:
        await page.get_by_role("button", name=tab, exact=True).click()
        await page.wait_for_timeout(1200)
        await dismiss_banner(page)
    await page.evaluate("window.scrollTo(0,0)")
    await page.wait_for_timeout(500)

async def main(only):
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="msedge")
        ctx = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=DPR,
                                  is_mobile=True, has_touch=True, color_scheme="light")
        page = await ctx.new_page()
        cdp = await ctx.new_cdp_session(page)
        rec = Recorder(page, cdp)
        await page.goto(URL)
        rej = page.get_by_role("button", name="Reject non-essential")
        if await rej.count(): await rej.click()

        async def scene(name): return not only or name in only

        if await scene("l2_chart"):
            await fresh(page)
            yb = await page.get_by_text("Today's Gain", exact=False).first.evaluate("e => e.getBoundingClientRect().top + window.scrollY - 844 - 6")
            await page.evaluate(f"window.scrollTo(0,{yb})"); await page.wait_for_timeout(600)
            await rec.start()
            await page.wait_for_timeout(600)
            await tap(page, page.get_by_role("button", name="2Y", exact=True)); await page.wait_for_timeout(1800)
            await tap(page, page.get_by_role("button", name="YTD", exact=True)); await page.wait_for_timeout(1600)
            await rec.stop("l2_chart")

        if await scene("l5_groceries"):
            await fresh(page)
            await page.get_by_role("button", name="Open accounts menu").click(); await page.wait_for_timeout(800)
            await page.get_by_role("button", name="Checking").first.click(); await page.wait_for_timeout(1500)
            await dismiss_banner(page)
            await page.locator("select").filter(has_text="December").first.select_option(label="November"); await page.wait_for_timeout(800)
            head = page.get_by_text("spending by category").first
            y = await head.evaluate("e => e.getBoundingClientRect().top + window.scrollY - 70")
            await page.evaluate(f"window.scrollTo(0,{y})"); await page.wait_for_timeout(600)
            await rec.start()
            await page.wait_for_timeout(700)
            g = page.get_by_role("button", name="Groceries").first
            await tap(page, g); await page.wait_for_timeout(700)
            yg = await g.evaluate("e => e.getBoundingClientRect().top + window.scrollY - 90")
            await page.evaluate(f"window.__smoothScroll({yg}, 1100)"); await page.wait_for_timeout(1900)
            await rec.stop("l5_groceries")

        if await scene("l6_budget"):
            await fresh(page)
            await rec.start()
            await page.wait_for_timeout(500)
            await tap(page, page.get_by_role("button", name="Budgeting", exact=True)); await page.wait_for_timeout(1200)
            await dismiss_banner(page)
            await page.wait_for_timeout(600)
            y = await page.get_by_text("Category allocations").first.evaluate("e => e.getBoundingClientRect().top + window.scrollY - 90")
            await page.evaluate(f"window.__smoothScroll({y}, 1500)"); await page.wait_for_timeout(1700)
            await rec.stop("l6_budget")

        if await scene("l8_activity"):
            await fresh(page)
            await rec.start()
            await page.wait_for_timeout(400)
            await tap(page, page.get_by_role("button", name="Activity", exact=True)); await page.wait_for_timeout(1000)
            await dismiss_banner(page)
            await page.wait_for_timeout(400)
            await page.evaluate("window.__smoothScroll(window.scrollY + 900, 2200)"); await page.wait_for_timeout(1300)
            await rec.stop("l8_activity")

        if await scene("l11_ai"):
            await fresh(page)
            await rec.start()
            await page.wait_for_timeout(600)
            await tap(page, page.get_by_role("button", name="Chat with Emerald AI")); await page.wait_for_timeout(2600)
            await rec.stop("l11_ai")

        if await scene("l12_export"):
            await fresh(page)
            await rec.start()
            await page.wait_for_timeout(500)
            await tap(page, page.get_by_role("button", name="Open account settings")); await page.wait_for_timeout(1100)
            await tap(page, page.get_by_role("button", name="Data & Privacy")); await page.wait_for_timeout(2400)
            await rec.stop("l12_export")
        await b.close()

asyncio.run(main(set(sys.argv[2:])))
