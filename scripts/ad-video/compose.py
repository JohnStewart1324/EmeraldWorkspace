"""Compose the Emerald ad: brand background, phone frame, captions, end card.

Run record.py first (it writes ./clips). Then: python compose.py OUT_DIR [9x16-a ...]
Needs: playwright, imageio-ffmpeg (uses the installed Microsoft Edge).
"""
import asyncio, base64, os, subprocess, sys
import imageio_ffmpeg
from playwright.async_api import async_playwright

FF = imageio_ffmpeg.get_ffmpeg_exe()
CLIPS = "clips"; LAY = "layers"; OUT = sys.argv[1] if len(sys.argv) > 1 else "out"
os.makedirs(LAY, exist_ok=True); os.makedirs(OUT, exist_ok=True)
LOGO = "data:image/png;base64," + base64.b64encode(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "frontend", "public", "emerald-favicon-512.png"), "rb").read()).decode()
XF = 0.25  # crossfade between scenes
END = 3.0  # end card length

SCENES = [  # clip, start, end, caption (html), kicker
    ("s1_overview", 0.6, 4.3, None, "Net worth"),
    ("s2_accounts", 0.3, 2.9, "Bank and brokerage,<br><em>together.</em>", "Accounts"),
    ("s3_spending", 0.3, 4.6, "See where every<br><em>dollar goes.</em>", "Spending"),
    ("s4_subs", 0.3, 4.4, "Catch every<br><em>subscription.</em>", "Subscriptions"),
    ("s5_fire", 0.6, 5.5, "Know when you<br><em>can retire.</em>", "FIRE planner"),
]
HOOKS = {
    "a": "All your money.<br><em>One screen.</em>",
    "b": "Your net worth,<br><em>finally in one place.</em>",
    "c": "Still checking five apps<br><em>to see your money?</em>",
}
FORMATS = {
    # canvas, screen rect (x, y, w, h), bezel, caption box (x, y, w, h, align, size)
    "9x16": dict(W=1080, H=1920, sx=262, sy=600, sw=556, sh=1203, bz=16,
                 cap=(70, 150, 940, 400, "center", 92)),
    "1x1": dict(W=1080, H=1080, sx=650, sy=150, sw=356, sh=770, bz=13,
                cap=(70, 0, 540, 1080, "left", 74)),
}
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">'

def page(f, body, transparent=True):
    bg = "transparent" if transparent else "#06140e"
    return f"""<!doctype html><html><head>{FONTS}<style>
    *{{box-sizing:border-box;margin:0;padding:0}}
    html,body{{width:{f['W']}px;height:{f['H']}px;background:{bg};overflow:hidden;font-family:Inter,sans-serif}}
    .bg{{position:absolute;inset:0;background:
      radial-gradient(ellipse 70% 45% at 50% 62%, #1d6b46aa, transparent 70%),
      radial-gradient(ellipse 80% 50% at 15% 0%, #134a31, transparent 70%),
      linear-gradient(160deg,#0d3a26 0%,#082518 45%,#04110b 100%)}}
    h1{{font-family:'Cormorant Garamond',serif;font-weight:700;color:#eafff3;line-height:1.02;letter-spacing:-.5px}}
    h1 em{{font-style:normal;color:#71dfa7}}
    .kicker{{font-weight:600;letter-spacing:.32em;text-transform:uppercase;color:#7fcfa3;font-size:24px;margin-bottom:22px}}
    </style></head><body>{body}</body></html>"""

def bg_html(f):
    return page(f, '<div class="bg"></div>', transparent=False)

def frame_html(f):
    sx, sy, sw, sh, bz = f["sx"], f["sy"], f["sw"], f["sh"], f["bz"]
    r = int(sw * 0.115)
    # bezel ring drawn with a thick border; screen area left transparent
    return page(f, f"""<div style="position:absolute;left:{sx-bz}px;top:{sy-bz}px;width:{sw+2*bz}px;height:{sh+2*bz}px;
      border-radius:{r+bz}px;border:{bz}px solid #0b1410;box-shadow:0 0 0 2px #3c6a52, 0 40px 90px #000a, 0 0 120px #2fae7433;"></div>
      <div style="position:absolute;left:{sx-bz+1}px;top:{sy-bz+1}px;width:{sw+2*bz-2}px;height:{sh+2*bz-2}px;border-radius:{r+bz}px;
      box-shadow:inset 0 0 0 {bz-1}px #0b1410;"></div>""")

def screen_mask_html(f):
    sx, sy, sw, sh = f["sx"], f["sy"], f["sw"], f["sh"]
    r = int(sw * 0.115)
    return page(f, f'<div style="position:absolute;left:{sx}px;top:{sy}px;width:{sw}px;height:{sh}px;border-radius:{r}px;background:#fff"></div>')

def caption_html(f, text, kicker):
    x, y, w, h, align, size = f["cap"]
    jc = "center" if align == "center" else "flex-start"
    return page(f, f"""<div style="position:absolute;left:{x}px;top:{y}px;width:{w}px;height:{h}px;display:flex;flex-direction:column;
      justify-content:center;align-items:{jc};text-align:{align}">
      <div class="kicker">{kicker}</div><h1 style="font-size:{size}px">{text}</h1></div>""")

def end_html(f):
    sq = f["H"] == f["W"]
    s = 0.85 if sq else 1.0
    return page(f, f"""<div class="bg"></div>
    <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center">
      <div style="display:flex;align-items:center;gap:{int(26*s)}px">
        <img src="{LOGO}" style="width:{int(130*s)}px;height:{int(130*s)}px;border-radius:{int(30*s)}px;box-shadow:0 18px 50px #0008">
        <span style="font-family:'Cormorant Garamond',serif;font-weight:600;font-size:{int(118*s)}px;color:#eafff3">Emerald</span>
      </div>
      <h1 style="font-size:{int(84*s)}px;margin-top:{int(70*s)}px">Every account.<br><em>One clear view.</em></h1>
      <div style="margin-top:{int(70*s)}px;padding:{int(30*s)}px {int(64*s)}px;border-radius:999px;background:linear-gradient(180deg,#7fe6b1,#2fae74);
        color:#05301d;font-weight:700;font-size:{int(46*s)}px;box-shadow:0 20px 60px #2fae7455">Start free</div>
      <div style="margin-top:{int(40*s)}px;color:#a9d8bd;font-size:{int(40*s)}px;font-weight:500;letter-spacing:.02em">emeraldworkspace.com</div>
    </div>""", transparent=False)

async def render_layers():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="msedge")
        for fk, f in FORMATS.items():
            pg = await b.new_page(viewport={"width": f["W"], "height": f["H"]})
            async def shot(html, name, transparent=True):
                await pg.set_content(html, wait_until="networkidle")
                await pg.evaluate("document.fonts.ready")
                await pg.screenshot(path=f"{LAY}/{fk}_{name}.png", omit_background=transparent)
            await shot(bg_html(f), "bg", False)
            await shot(frame_html(f), "frame")
            await shot(screen_mask_html(f), "mask")
            await shot(end_html(f), "end", False)
            for i, (_, _, _, cap, kicker) in enumerate(SCENES):
                if cap: await shot(caption_html(f, cap, kicker), f"cap{i}")
            for hk, txt in HOOKS.items():
                await shot(caption_html(f, txt, "Emerald"), f"hook_{hk}")
            await pg.close()
        await b.close()

def build(fk, hook):
    f = FORMATS[fk]
    durs = [e - s for _, s, e, _, _ in SCENES]
    starts = []; t = 0
    for i, d in enumerate(durs):
        starts.append(t); t += d - XF
    L = t + XF  # length of the screen sequence
    T = L - 0.3 + END
    inputs, fc = [], []
    def inp(args):
        inputs.extend(args); return len([a for a in inputs if a == "-i"]) - 1
    i_bg = inp(["-loop", "1", "-t", f"{T}", "-i", f"{LAY}/{fk}_bg.png"])
    i_clips = [inp(["-i", f"{CLIPS}/{c}.mp4"]) for c, *_ in SCENES]
    i_mask = inp(["-loop", "1", "-t", f"{T}", "-i", f"{LAY}/{fk}_mask.png"])
    i_frame = inp(["-loop", "1", "-t", f"{T}", "-i", f"{LAY}/{fk}_frame.png"])
    caps = [f"{LAY}/{fk}_hook_{hook}.png"] + [f"{LAY}/{fk}_cap{i}.png" for i in range(1, len(SCENES))]
    i_caps = [inp(["-loop", "1", "-t", f"{T}", "-i", c]) for c in caps]
    i_end = inp(["-loop", "1", "-t", f"{T}", "-i", f"{LAY}/{fk}_end.png"])
    i_aud = inp(["-f", "lavfi", "-t", f"{T}", "-i", "anullsrc=r=48000:cl=stereo"])
    W, H, sx, sy, sw, sh = f["W"], f["H"], f["sx"], f["sy"], f["sw"], f["sh"]
    for k, (c, s, e, _, _) in enumerate(SCENES):
        fc.append(f"[{i_clips[k]}:v]trim=start={s}:end={e},setpts=PTS-STARTPTS,fps=30,scale={sw}:{sh}:flags=lanczos,format=yuv420p,setsar=1[c{k}]")
    prev = "c0"
    for k in range(1, len(SCENES)):
        off = starts[k]
        fc.append(f"[{prev}][c{k}]xfade=transition=fade:duration={XF}:offset={off:.3f}[x{k}]")
        prev = f"x{k}"
    # pad the screen to the full canvas, mask its corners, place on background
    fc.append(f"[{prev}]tpad=stop_mode=clone:stop_duration={END},pad={W}:{H}:{sx}:{sy}:color=black,format=rgba[scr]")
    fc.append(f"[{i_mask}:v]format=gray,setsar=1[m]")
    fc.append(f"[scr][m]alphamerge[scrm]")
    fc.append(f"[{i_bg}:v]format=rgba[bg]")
    fc.append(f"[bg][scrm]overlay=0:0:shortest=1[v0]")
    fc.append(f"[v0][{i_frame}:v]overlay=0:0[v1]")
    last = "v1"
    bounds = starts + [L]
    for k, ic in enumerate(i_caps):
        a = 0 if k == 0 else bounds[k] + XF / 2 - 0.05
        b = bounds[k + 1] + XF / 2 - 0.1 if k + 1 < len(SCENES) else L - 0.3
        fin = "" if k == 0 else f"fade=t=in:st={a:.3f}:d=0.25:alpha=1,"
        fc.append(f"[{ic}:v]format=rgba,{fin}fade=t=out:st={b-0.18:.3f}:d=0.18:alpha=1[cap{k}]")
        fc.append(f"[{last}][cap{k}]overlay=0:0[w{k}]"); last = f"w{k}"
    fc.append(f"[{i_end}:v]format=rgba,fade=t=in:st={L-0.3:.3f}:d=0.4:alpha=1[endc]")
    fc.append(f"[{last}][endc]overlay=0:0,format=yuv420p[out]")
    out = f"{OUT}/emerald-ad-{fk}-hook-{hook}.mp4"
    cmd = [FF, "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "[out]", "-map", f"{i_aud}:a",
           "-t", f"{T:.3f}", "-r", "30", "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-profile:v", "high",
           "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out]
    subprocess.run(cmd, check=True)
    print(f"{out}  {T:.1f}s")

if __name__ == "__main__":
    if "--no-layers" not in sys.argv: asyncio.run(render_layers())
    only = [a for a in sys.argv[2:] if not a.startswith("--")]
    for fk in FORMATS:
        for hook in HOOKS:
            if only and f"{fk}-{hook}" not in only: continue
            build(fk, hook)
