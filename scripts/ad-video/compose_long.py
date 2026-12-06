"""Compose the long (about 70 s) vertical Emerald ad from recorded scenes and text cards."""
import asyncio, os, subprocess, sys
from playwright.async_api import async_playwright
import compose as C   # reuses page(), frame/mask/caption/end html, FORMATS, FF

F = C.FORMATS["9x16"]; FF = C.FF; LAY = "layers_long"; SEG = "segments"; OUT = sys.argv[1] if len(sys.argv) > 1 else "out"
for d in (LAY, SEG, OUT): os.makedirs(d, exist_ok=True)
XF = 0.3; HOLD = 0.8
SCENES = [
    ("clip", "s1_overview", 0.6, 4.3, "All your money.<br><em>One screen.</em>", "Emerald"),
    ("clip", "l2_chart", 0.4, 5.0, "Watch your<br><em>net worth grow.</em>", "Net worth"),
    ("clip", "s2_accounts", 0.3, 3.2, "Bank and brokerage,<br><em>together.</em>", "Accounts"),
    ("card", "import", 4.5),
    ("clip", "s3_spending", 0.3, 5.6, "Income and spending,<br><em>every month.</em>", "Cash flow"),
    ("clip", "l5_groceries", 0.4, 5.0, "Tap a category to<br><em>see every purchase.</em>", "Spending"),
    ("clip", "l6_budget", 0.3, 6.0, "Plan a budget<br><em>that adds up.</em>", "Budgeting"),
    ("clip", "s4_subs", 0.3, 5.3, "Catch every<br><em>subscription.</em>", "Subscriptions"),
    ("clip", "l8_activity", 0.3, 5.8, "Every trade and<br><em>dividend, tracked.</em>", "Investments"),
    ("clip", "s5_fire", 0.5, 5.7, "Know when you<br><em>can retire.</em>", "FIRE planner"),
    ("clip", "l11_ai", 0.4, 3.8, "Ask Emerald AI<br><em>about your portfolio.</em>", "Emerald AI"),
    ("card", "secure", 4.5),
    ("card", "install", 4.5),
    ("end", "end", 5.5),
]
CHIP = "display:inline-block;padding:18px 34px;margin:10px;border-radius:999px;border:2px solid #3f8f67;color:#cfeedd;font-size:38px;font-weight:600;background:#0d3324"
def card_html(kicker, title, extra):
    return C.page(F, f"""<div class="bg"></div><div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;
      justify-content:center;text-align:center;padding:0 90px"><div class="kicker" style="font-size:28px">{kicker}</div>
      <h1 style="font-size:92px">{title}</h1><div style="margin-top:70px">{extra}</div></div>""", transparent=False)
CARDS = {
    "import": card_html("Statement imports", "Upload a statement.<br><em>No bank login needed.</em>",
        "".join(f'<span style="{CHIP}">{t}</span>' for t in ["CSV", "PDF", "OFX", "QFX"]) +
        '<p style="margin-top:46px;color:#a9d8bd;font-size:38px;line-height:1.4">Or link accounts through Plaid<br>on Plus and Pro.</p>'),
    "secure": card_html("Private and secure", "Your records are<br><em>yours alone.</em>",
        "".join(f'<p style="color:#cfeedd;font-size:42px;margin:22px 0;font-weight:500">✓&nbsp; {t}</p>' for t in
                ["Multi-factor sign in", "Encrypted storage", "Visible only to your account"])),
    "install": card_html("Works on your phone", "Install it on<br><em>your home screen.</em>",
        '<p style="color:#cfeedd;font-size:44px;line-height:1.45;font-weight:500">Sign in with Face ID<br>or your fingerprint.</p>'),
}

async def layers():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="msedge")
        pg = await b.new_page(viewport={"width": F["W"], "height": F["H"]})
        async def shot(html, name, transparent=True):
            await pg.set_content(html, wait_until="networkidle"); await pg.evaluate("document.fonts.ready")
            await pg.screenshot(path=f"{LAY}/{name}.png", omit_background=transparent)
        await shot(C.bg_html(F), "bg", False); await shot(C.frame_html(F), "frame"); await shot(C.screen_mask_html(F), "mask")
        await shot(C.end_html(F), "end", False)
        for k, h in CARDS.items(): await shot(h, f"card_{k}", False)
        for i, sc in enumerate(SCENES):
            if sc[0] == "clip": await shot(C.caption_html(F, sc[4], sc[5]), f"cap{i}")
        await b.close()

ENC = ["-r", "30", "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p"]
def segment(i, sc):
    out = f"{SEG}/{i:02d}.mp4"
    if sc[0] in ("card", "end"):
        name = f"card_{sc[1]}" if sc[0] == "card" else "end"
        d = sc[2]
        # gentle push-in so text cards are not static
        vf = (f"scale={F['W']*2}:-1,zoompan=z='1+0.03*on/({d}*30)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={int(d*30)}:s={F['W']}x{F['H']}:fps=30,format=yuv420p")
        subprocess.run([FF, "-y", "-loglevel", "error", "-loop", "1", "-i", f"{LAY}/{name}.png", "-vf", vf, "-t", f"{d}", *ENC, out], check=True)
        return out, d
    _, clip, s, e, _, _ = sc
    d = e - s + HOLD
    sx, sy, sw, sh = F["sx"], F["sy"], F["sw"], F["sh"]
    fc = ";".join([
        f"[1:v]trim=start={s}:end={e},setpts=PTS-STARTPTS,fps=30,scale={sw}:{sh}:flags=lanczos,tpad=stop_mode=clone:stop_duration={HOLD},"
        f"pad={F['W']}:{F['H']}:{sx}:{sy}:color=black,format=rgba[scr]",
        "[2:v]format=gray[m]", "[scr][m]alphamerge[sm]", "[0:v]format=rgba[bg]", "[bg][sm]overlay=0:0:shortest=1[v0]",
        "[v0][3:v]overlay=0:0[v1]",
        f"[4:v]format=rgba,fade=t=in:st=0.15:d=0.3:alpha=1[cap]" if i else "[4:v]format=rgba[cap]",
        "[v1][cap]overlay=0:0,format=yuv420p[out]"])
    lp = lambda f: ["-loop", "1", "-t", f"{d}", "-i", f]
    subprocess.run([FF, "-y", "-loglevel", "error", *lp(f"{LAY}/bg.png"), "-i", f"clips/{clip}.mp4", *lp(f"{LAY}/mask.png"),
                    *lp(f"{LAY}/frame.png"), *lp(f"{LAY}/cap{i}.png"), "-filter_complex", fc, "-map", "[out]", "-t", f"{d}", *ENC, out], check=True)
    return out, d

def main():
    if "--no-layers" not in sys.argv: asyncio.run(layers())
    segs = [segment(i, sc) for i, sc in enumerate(SCENES)]
    inputs = sum([["-i", p] for p, _ in segs], [])
    fc, prev, t = [], "0:v", segs[0][1]
    for k in range(1, len(segs)):
        off = t - XF
        fc.append(f"[{prev}][{k}:v]xfade=transition=fade:duration={XF}:offset={off:.3f}[x{k}]")
        prev = f"x{k}"; t = off + segs[k][1]
    out = f"{OUT}/emerald-ad-long-9x16.mp4"
    subprocess.run([FF, "-y", "-loglevel", "error", *inputs, "-f", "lavfi", "-t", f"{t}", "-i", "anullsrc=r=48000:cl=stereo",
                    "-filter_complex", ";".join(fc + [f"[{prev}]scale=in_range=auto:out_range=tv,format=yuv420p[final]"]), "-map", "[final]", "-map", f"{len(segs)}:a", "-t", f"{t:.3f}",
                    "-r", "30", "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p",
                    "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out], check=True)
    print(out, f"{t:.1f}s")

if __name__ == "__main__":
    main()
