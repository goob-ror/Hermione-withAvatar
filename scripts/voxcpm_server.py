"""
Hermione's voice: a small local VoxCPM2 text-to-speech service.

Run by the app (lib/tts/voxcpm.ts) with the Python in tools/voxcpm/.venv:
    python scripts/voxcpm_server.py --port 8765

  GET  /health  -> {"ready": bool, "loading": bool, "error": str|null, "voice": str, "sample_rate": int}
  POST /tts     {"text": "...", "lang": "en"|"id", "style": "(optional)"} -> audio/wav (16-bit mono, 48 kHz)
  POST /stream  same body -> raw 16-bit mono PCM as it is generated (X-Sample-Rate header):
                the first audio arrives in ~0.2 s instead of after the whole line.

Speed (RTX 4060 Laptop): torch.compile needs Triton (pip "triton-windows" on
Windows); with it generation is ~1.1x real time instead of ~1.7x. The first
start compiles for a few minutes; later starts reuse the compile cache (~45 s).
Each language's reference clip is encoded once at load (prompt cache), not per line.

Listens on 127.0.0.1 only and never goes online (HF_HUB_OFFLINE is set by the
app). One request is generated at a time — the 8 GB GPU has room for one.

The voice stays the same everywhere: on first start a voice is designed from
VOXCPM_VOICE_EN / _ID and saved per language as tools/voxcpm/voice/reference-<lang>.wav
(+ .txt transcript); every line clones its language's clip. English is the
default; Indonesian is used only when the app asks for it. Replace those files
(10-20 s of clean speech + exact transcript) to use another voice.
"""
import argparse
import io
import json
import os
import sys
import threading
import time
import wave
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# HERMIONE_VOICE_HOME (set by the app): the voice environment; else the project layout.
VOICE_DIR = os.path.join(os.environ.get("HERMIONE_VOICE_HOME") or os.path.join(ROOT, "tools", "voxcpm"), "voice")
# One reference clip per language. Every line is spoken as a continuation of its
# language's clip, so it inherits that clip's accent, pace and tone — English
# never picks up an Indonesian accent (and vice versa). English is the default.
# The reference lines are slow and full of pauses on purpose: the pace carries over.
LANGS = {
    "en": {
        "design": os.environ.get(
            "VOXCPM_VOICE_EN",
            # Chosen by the operator from three candidates (≈150 words/min).
            "A composed woman in her late twenties from London, warm and reassuring, unhurried measured pace, clear refined British accent",
        ),
        "line": "Hello, I'm Hermione. There's no rush... take your time. We'll work through it together, one step at a time.",
    },
    "id": {
        "design": os.environ.get(
            "VOXCPM_VOICE_ID",
            "A young woman in her twenties, warm, clear and friendly voice, natural pace, confident",
        ),
        "line": "Halo, aku Hermione. Senang sekali bisa membantumu hari ini. Ayo kita mulai!",
    },
}
DEFAULT_LANG = "en"


def ref_paths(lang):
    return os.path.join(VOICE_DIR, f"reference-{lang}.wav"), os.path.join(VOICE_DIR, f"reference-{lang}.txt")
STEPS = int(os.environ.get("VOXCPM_STEPS", "10"))
# torch.compile (needs Triton). VOXCPM_OPTIMIZE=0 turns it off (faster start, slower speech).
OPTIMIZE = os.environ.get("VOXCPM_OPTIMIZE", "1") != "0"
# Encoded reference clips, per language: "clone" = continuation of the clip with its
# transcript (most faithful voice); "ref" = reference only, which also accepts a
# delivery style like "(amused, a light laugh in her voice)".
prompt_caches = {}
MAX_CHARS = 600

state = {"ready": False, "loading": True, "error": None, "languages": list(LANGS), "sample_rate": 48000}
model = None
gpu = threading.Lock()
cache: "OrderedDict[str, bytes]" = OrderedDict()


def log(msg):
    print(f"[voxcpm] {msg}", flush=True)


def to_wav(samples, rate):
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


def load():
    global model
    try:
        import torch
        from voxcpm import VoxCPM
        import soundfile as sf

        t = time.time()
        # Loading briefly needs ~15 GB of Windows commit (RAM + page file).
        # (Building in bfloat16 to save memory made generation run away — don't.)
        model = VoxCPM.from_pretrained("openbmb/VoxCPM2", load_denoiser=False, optimize=OPTIMIZE)
        # Drop the CPU-side loading copies (weights file, float32 build) now that
        # the model is on the GPU, so the service doesn't keep ~15 GB reserved.
        import gc

        gc.collect()
        torch.cuda.empty_cache()
        log(f"GPU memory after load: {torch.cuda.memory_allocated() / 1024**3:.1f} GB")
        state["sample_rate"] = model.tts_model.sample_rate
        log(f"model loaded in {time.time() - t:.1f}s")
        os.makedirs(VOICE_DIR, exist_ok=True)
        for lang, voice in LANGS.items():
            wav_path, txt_path = ref_paths(lang)
            if os.path.exists(wav_path):
                continue
            log(f"designing Hermione's {lang} voice (first start only)")
            wav = model.generate(text=f"({voice['design']}){voice['line']}", cfg_value=2.0, inference_timesteps=STEPS)
            sf.write(wav_path, wav, state["sample_rate"])
            with open(txt_path, "w", encoding="utf-8") as f:
                f.write(voice["line"])
        for lang in LANGS:
            wav_path, txt_path = ref_paths(lang)
            ref_text = open(txt_path, encoding="utf-8").read().strip() if os.path.exists(txt_path) else ""
            tm = model.tts_model
            prompt_caches[lang] = {
                "clone": tm.build_prompt_cache(prompt_text=ref_text, prompt_wav_path=wav_path, reference_wav_path=wav_path)
                if ref_text
                else tm.build_prompt_cache(reference_wav_path=wav_path),
                "ref": tm.build_prompt_cache(reference_wav_path=wav_path),
            }
        # Warm-up: the first generations pay one-off GPU setup / compile costs.
        speak("Hello.")
        speak("Hello.", style="cheerful")
        state["ready"] = True
        log("ready")
    except Exception as e:  # noqa: BLE001 — report any load failure to the app
        state["error"] = f"{type(e).__name__}: {e}"
        state["loading"] = False
        log(f"failed to load: {state['error']}")
        # Give the memory back: a half-loaded model holds many GB. The app sees
        # the exit (and this message) and retries later.
        time.sleep(3)
        os._exit(3)
    finally:
        state["loading"] = False


def _target(text, style, lang):
    """The prompt cache and text for a line: a style uses the reference-only clone."""
    lang = lang if lang in LANGS else DEFAULT_LANG
    caches = prompt_caches[lang]
    if style:
        return caches["ref"], f"({style}){text}"
    return caches["clone"], text


def speak(text, style="", lang=DEFAULT_LANG, steps=None):
    lang = lang if lang in LANGS else DEFAULT_LANG
    steps = steps or STEPS
    key = f"{lang}|{style}|{steps}|{text}"
    if key in cache:
        cache.move_to_end(key)
        return cache[key]
    prompt_cache, line = _target(text, style, lang)
    with gpu:
        wav, _, _ = model.tts_model.generate_with_prompt_cache(
            target_text=line, prompt_cache=prompt_cache, inference_timesteps=steps, cfg_value=2.0, retry_badcase=True
        )
    data = to_wav(wav.squeeze(0).float().cpu().numpy(), state["sample_rate"])
    remember(key, data)
    return data


def remember(key, data):
    cache[key] = data
    if len(cache) > 80:
        cache.popitem(last=False)


def speak_stream(text, style="", lang=DEFAULT_LANG, steps=None):
    """Yield 16-bit PCM chunks as they are generated (cached lines come in one piece)."""
    import numpy as np

    lang = lang if lang in LANGS else DEFAULT_LANG
    steps = steps or STEPS
    key = f"{lang}|{style}|{steps}|{text}"
    if key in cache:
        cache.move_to_end(key)
        data = cache[key]
        yield data[44:]  # the cached WAV minus its header
        return
    prompt_cache, line = _target(text, style, lang)
    parts = []
    with gpu:
        for wav, _, _ in model.tts_model.generate_with_prompt_cache_streaming(
            target_text=line, prompt_cache=prompt_cache, inference_timesteps=steps, cfg_value=2.0
        ):
            chunk = (np.clip(wav.squeeze(0).float().cpu().numpy(), -1.0, 1.0) * 32767).astype("<i2").tobytes()
            parts.append(chunk)
            yield chunk
    pcm = b"".join(parts)
    remember(key, to_wav(np.frombuffer(pcm, dtype="<i2").astype("float32") / 32767, state["sample_rate"]))


# ── Speech recognition (push-to-talk) ────────────────────────────────────────
# Whisper small, loaded on first use. On the GPU (fp16, ~0.9 GB) when there is
# room — ~0.4 s per sentence — else on the CPU (~4 s), so it never squeezes the
# voice model out of VRAM. HERMIONE_ASR_DEVICE=cpu|cuda forces one.
ASR_MODEL = os.environ.get("HERMIONE_ASR_MODEL", "openai/whisper-small")
# Measured on the RTX 4060 Laptop: with the voice loaded ~1.1 GB is free; Whisper
# peaks at ~0.8 GB and the voice keeps its speed (0.86x) beside it.
ASR_GPU_MIN_FREE_MB = 900
ASR_LANGS = {"en": "english", "id": "indonesian"}
asr = {"pipe": None, "error": None, "device": None}
asr_lock = threading.Lock()


def asr_device(torch):
    forced = os.environ.get("HERMIONE_ASR_DEVICE", "").lower()
    if forced in ("cpu", "cuda"):
        return "cuda" if forced == "cuda" and torch.cuda.is_available() else "cpu"
    if not torch.cuda.is_available():
        return "cpu"
    free_mb = torch.cuda.mem_get_info()[0] / 2**20
    return "cuda" if free_mb >= ASR_GPU_MIN_FREE_MB else "cpu"


def asr_pipe():
    with asr_lock:
        if asr["pipe"] is None and asr["error"] is None:
            try:
                t = time.time()
                import torch
                from transformers import pipeline

                device = asr_device(torch)
                kw = {"torch_dtype": torch.float16} if device == "cuda" else {}
                asr["pipe"] = pipeline("automatic-speech-recognition", model=ASR_MODEL, device=device, **kw)
                asr["device"] = device
                log(f"speech recognition ({ASR_MODEL}) on {device}, loaded in {time.time() - t:.1f}s")
            except Exception as e:  # noqa: BLE001
                asr["error"] = f"{type(e).__name__}: {e}"
                log(f"speech recognition failed to load: {asr['error']}")
        return asr["pipe"]


def transcribe(pcm16, lang=""):
    """16 kHz mono 16-bit PCM → text. `lang` "en"/"id" pins the language; else Whisper detects it."""
    import numpy as np

    pipe = asr_pipe()
    if pipe is None:
        raise RuntimeError(asr["error"] or "speech recognition is unavailable")
    audio = np.frombuffer(pcm16, dtype="<i2").astype("float32") / 32768.0
    kwargs = {"task": "transcribe"}
    if lang in ASR_LANGS:
        kwargs["language"] = ASR_LANGS[lang]
    with asr_lock:
        out = pipe({"raw": audio, "sampling_rate": 16000}, generate_kwargs=kwargs)
    return " ".join(str(out.get("text", "")).split())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # keep the app's log quiet
        pass

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self.send_json(200, state)
        if self.path == "/asr/warm":
            # Load recognition ahead of the first push-to-talk (a few seconds on CPU).
            threading.Thread(target=asr_pipe, daemon=True).start()
            return self.send_json(200, {"ready": asr["pipe"] is not None, "device": asr["device"], "error": asr["error"]})
        self.send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path.startswith("/asr"):
            return self.handle_asr()
        if self.path == "/shutdown":
            # The app frees the GPU (game running, hidden for a long time). Local only.
            self.send_json(200, {"ok": True})
            log("asked to unload; exiting")
            threading.Timer(0.2, lambda: os._exit(0)).start()
            return
        if self.path not in ("/tts", "/stream"):
            return self.send_json(404, {"error": "not found"})
        if not state["ready"]:
            return self.send_json(503, {"error": state["error"] or "still loading"})
        try:
            length = min(int(self.headers.get("Content-Length", "0")), 20_000)
            req = json.loads(self.rfile.read(length) or b"{}")
            text = " ".join(str(req.get("text", "")).split())[:MAX_CHARS]
            style = " ".join(str(req.get("style", "")).split())[:120]
            lang = str(req.get("lang") or DEFAULT_LANG).lower()
            # Diffusion steps per chunk: fewer = faster, rougher. Default VOXCPM_STEPS.
            steps = req.get("steps")
            steps = max(4, min(20, int(steps))) if isinstance(steps, (int, float)) else None
            if not text:
                return self.send_json(400, {"error": "text is required"})
            t = time.time()
            if self.path == "/stream":
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("X-Sample-Rate", str(state["sample_rate"]))
                self.end_headers()
                for chunk in speak_stream(text, style, lang, steps):
                    self.wfile.write(chunk)
                    self.wfile.flush()
                return
            data = speak(text, style, lang, steps)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Gen-Seconds", f"{time.time() - t:.2f}")
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:  # noqa: BLE001
            log(f"tts failed: {e}")
            self.send_json(500, {"error": str(e)})

    def handle_asr(self):
        """POST /asr?lang=en|id, body: 16 kHz mono 16-bit PCM (≤ 60 s) → {"text", "ms"}."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 16000 * 2 * 60:
                return self.send_json(400, {"error": "send 16 kHz mono 16-bit PCM, at most 60 seconds"})
            pcm = self.rfile.read(length)
            lang = ""
            if "?" in self.path:
                from urllib.parse import parse_qs

                lang = (parse_qs(self.path.split("?", 1)[1]).get("lang") or [""])[0].lower()
            t = time.time()
            text = transcribe(pcm, lang)
            self.send_json(200, {"text": text, "ms": int((time.time() - t) * 1000)})
        except Exception as e:  # noqa: BLE001
            log(f"asr failed: {e}")
            self.send_json(500, {"error": str(e)})


def watch_parent(pid):
    """Exit when the app that started us dies (even a crash), so the model never
    stays loaded on the GPU with nobody to stop it."""
    def wait():
        if os.name == "nt":
            import ctypes
            SYNCHRONIZE = 0x00100000
            handle = ctypes.windll.kernel32.OpenProcess(SYNCHRONIZE, False, pid)
            if not handle:
                log(f"parent {pid} is already gone; stopping")
                os._exit(0)
            ctypes.windll.kernel32.WaitForSingleObject(handle, 0xFFFFFFFF)
        else:
            while True:
                time.sleep(2)
                if os.getppid() != pid:
                    break
        log("the app stopped; unloading the voice")
        os._exit(0)

    threading.Thread(target=wait, daemon=True).start()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--parent-pid", type=int, default=0, help="exit when this process ends")
    args = p.parse_args()
    if args.parent_pid:
        watch_parent(args.parent_pid)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    threading.Thread(target=load, daemon=True).start()
    log(f"listening on 127.0.0.1:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
