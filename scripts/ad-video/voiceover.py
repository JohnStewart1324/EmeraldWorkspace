"""Generate the Emerald ad narration with Kokoro (local, Apache 2.0), fitted to each scene.

python voiceover.py [voice]   e.g. am_michael, am_fenrir, af_heart
Each line is sped up or slowed slightly (0.95x to 1.1x) so it fills its scene
without running into the next one.
"""
import json, sys
import soundfile as sf
from kokoro_onnx import Kokoro

VOICE = sys.argv[1] if len(sys.argv) > 1 else "am_michael"
LEAD, TAIL = 0.1, 0.2   # silence before a line, and minimum gap before the next scene
LINES = [  # (scene start in the 69 s video, scene length, line)
    (0.0, 4.2, "Meet Emerald. All of your money, finally in one clear view."),
    (4.2, 5.1, "Watch your net worth grow, with checking, savings and investments together."),
    (9.3, 3.4, "Your bank and brokerage, side by side."),
    (12.7, 4.2, "Just upload a statement from your bank. No bank login needed."),
    (16.9, 5.8, "See what came in, and what went out, month by month, with clear totals at a glance."),
    (22.7, 5.1, "Tap any category, like groceries, to see every purchase behind it."),
    (27.8, 6.2, "Set your income, give every dollar a job, and see exactly what's left to spend."),
    (34.0, 5.5, "Emerald spots your subscriptions for you, so you know what's coming before it hits."),
    (39.5, 6.0, "Every trade, deposit and dividend from your brokerage, organized in one place."),
    (45.5, 5.7, "Then plan ahead, and see exactly when you could reach financial independence."),
    (51.2, 3.9, "Got a question? Just ask Emerald AI, right in the app."),
    (55.1, 4.2, "Your records stay private, with multi-factor sign in."),
    (59.3, 4.2, "Install it on your phone, and sign in with Face ID."),
    (63.5, 5.5, "That's Emerald. Every account, in one clear view. Sign up and start free today."),
]
k = Kokoro("tts-model/kokoro-v1.0.onnx", "tts-model/voices-v1.0.bin")
meta = []
for i, (start, room, text) in enumerate(LINES):
    target = room - LEAD - TAIL
    speed = 1.0
    for _ in range(3):
        audio, sr = k.create(text, voice=VOICE, speed=speed, lang="en-us")
        d = len(audio) / sr
        if target * 0.86 <= d <= target: break
        speed = max(0.95, min(1.1, speed * d / (target * 0.95)))
    path = f"vo/{VOICE}_{i:02d}.wav"
    sf.write(path, audio, sr)
    meta.append({"i": i, "start": start, "lead": LEAD, "room": room, "dur": round(d, 2), "path": path})
    flag = "OK" if d <= target else "TOO LONG"
    print(f"{i:2d} {d:4.2f}s of {target:.2f}s  x{speed:.2f}  {flag}  {text}")
json.dump(meta, open(f"vo/{VOICE}.json", "w"), indent=1)
