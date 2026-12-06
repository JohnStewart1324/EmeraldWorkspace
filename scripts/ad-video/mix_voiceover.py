"""Lay the Kokoro narration over the long ad and normalise loudness for social feeds (-14 LUFS)."""
import json, subprocess, sys
import imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = sys.argv[1] if len(sys.argv) > 1 else "af_heart"
VIDEO = "out/emerald-ad-long-9x16.mp4"
OUT = sys.argv[2] if len(sys.argv) > 2 else "out/emerald-ad-long-9x16-voiceover.mp4"
meta = json.load(open(f"vo/{VOICE}.json"))
inputs, fc, labels = ["-i", VIDEO], [], []
for n, m in enumerate(meta, start=1):
    inputs += ["-i", m["path"]]
    lead = m.get("lead", 0.25)
    ms = int((m["start"] + lead) * 1000)
    fc.append(f"[{n}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[a{n}]")
    labels.append(f"[a{n}]")
fc.append(f"{''.join(labels)}amix=inputs={len(labels)}:normalize=0:dropout_transition=0,"
          "highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=120,"
          "apad,atrim=0:69.0,loudnorm=I=-14:TP=-1.5:LRA=7[vo]")
subprocess.run([FF, "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "0:v", "-map", "[vo]",
                "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", OUT], check=True)
print(OUT)
