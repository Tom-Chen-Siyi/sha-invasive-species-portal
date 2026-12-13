#!/usr/bin/env python3
"""Serve the portal and label uploaded videos with the trained YOLO model."""

from __future__ import annotations

import base64
import hmac
import cgi
import csv
import io
import json
import mimetypes
import os
import re
import shutil
import zipfile
import threading
import time
import uuid
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import anthropic
import cv2
import numpy as np
import torch
from ultralytics import YOLO
from ultralytics.engine.predictor import BasePredictor

# Importing ultralytics sets OpenCV to one thread, which made decoding and resizing a
# 5K frame take ~120 ms. Give OpenCV all cores back.
cv2.setNumThreads(os.cpu_count() or 4)

ROOT = Path(__file__).resolve().parent


def default_weights() -> Path:
    bundled = ROOT / "weights" / "best.pt"
    if bundled.is_file():
        return bundled
    if len(ROOT.parents) > 1:
        trained = ROOT.parents[1] / "runs" / "public_train" / "weights" / "best.pt"
        if trained.is_file():
            return trained
    return bundled


WEIGHTS = Path(os.environ["WEIGHTS"]) if os.environ.get("WEIGHTS") else default_weights()
UPLOADS = ROOT / "_uploads"
MAX_VIDEO_BYTES = 10 * 1024**3  # 10 GB
CAPTURES = ROOT / "_captures"
HITS = ROOT / "_detections"  # frames where the model found an invasive species, saved with boxes
REPORTS = ROOT / "_reports"
PICTURES = ROOT / "_pictures"  # labeled pictures from Picture Detection (+ Claude analysis), kept 3 days
LIBRARY = ROOT / "_library"  # one JSON record per video: saved (kept) or not (discarded when idle)
UNSAVED_IDLE_S = 30 * 60  # an unsaved video is discarded this long after its page stops asking for it
SESSION_ID = re.compile(r"[0-9a-f]{32}")
# Limits for visitors from outside this computer (e.g. through the Cloudflare tunnel). Requests made
# on this computer itself are never limited.
PUBLIC_AI_DAILY = int(os.environ.get("PORTAL_PUBLIC_AI_DAILY", "100"))  # Claude calls a day, all visitors together
PUBLIC_MAX_VIDEO_BYTES = int(float(os.environ.get("PORTAL_PUBLIC_MAX_GB", "2")) * 1024**3)
AI_USAGE = ROOT / "_ai_usage.json"  # {"date", "count"}: today's Claude calls by outside visitors
AI_USAGE_LOCK = threading.Lock()
PRIVATE_SUFFIXES = {".py", ".pyc", ".pt", ".onnx", ".env", ".toml"}


def take_public_ai_call() -> bool:
    """Count one Claude call by an outside visitor; False once today's allowance is used up."""
    today = time.strftime("%Y-%m-%d")
    with AI_USAGE_LOCK:
        try:
            usage = json.loads(AI_USAGE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            usage = {}
        if usage.get("date") != today:
            usage = {"date": today, "count": 0}
        if usage["count"] >= PUBLIC_AI_DAILY:
            return False
        usage["count"] += 1
        AI_USAGE.write_text(json.dumps(usage), encoding="utf-8")
        return True


PUBLIC_AI_LIMIT_MESSAGE = ("Today's AI allowance for this shared portal is used up. "
                           "AI analysis will be available again tomorrow.")
UPLOAD_MAX_AGE_S = 3 * 24 * 3600  # uploaded videos older than this are deleted automatically
CLEANUP_EVERY_S = 3600
TRAINING = ROOT / "_training"  # image folders labelled by the model and split into a dataset
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}
MAX_IMAGE_BYTES = 100 * 1024**2
HOST = os.environ.get("HOST", "127.0.0.1")
# Optional sign-in for a public deployment (e.g. Hugging Face Spaces): when PORTAL_PASSWORD is set,
# every page and API call needs this user name and password (HTTP Basic auth over HTTPS).
PORTAL_USER = os.environ.get("PORTAL_USER", "mdot")
PORTAL_PASSWORD = os.environ.get("PORTAL_PASSWORD", "")
PORT = int(os.environ.get("PORT", "8088"))
CONF = float(os.environ.get("CONF", "0.25"))
# Gap (seconds) that still counts as the same occurrence when building segments.
SEGMENT_GAP_S = 0.5
# YOLO runs on this many frames per second of video (every `step`-th frame), not on all
# 30/60. Roadside plants barely change in 1/10 s, and this lets analysis keep up with playback.
ANALYSIS_FPS = float(os.environ.get("ANALYSIS_FPS", "10"))
PLAY_GRACE_S = 2.5  # stop analysing this long after the last "playing" heartbeat
LOOKAHEAD_S = 10.0  # while playing, analyse up to this far ahead of the frame on screen
GRAB_LIMIT = 90  # frames: skip forward by decoding (grab ~7 ms each) rather than seeking (~500 ms)


def sample_step(fps: float) -> int:
    return max(1, int(round(fps / ANALYSIS_FPS)))


def load_claude() -> "anthropic.Anthropic | None":
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key and ANTHROPIC_ENV.is_file():
        for line in ANTHROPIC_ENV.read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("ANTHROPIC_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not key:
        return None
    return anthropic.Anthropic(api_key=key, timeout=90.0, max_retries=2)


def model_label() -> str:
    """Human-readable model name from weights/<name>.json, else the file name."""
    sidecar = WEIGHTS.with_suffix(".json")
    try:
        return json.loads(sidecar.read_text(encoding="utf-8")).get("label") or WEIGHTS.name
    except (OSError, ValueError):
        return WEIGHTS.name


def display_model_label() -> str:
    """Model name shown to users, e.g. "Plant detector v5 (2026-12-10)", without framework names."""
    label = model_label()
    version = re.search(r"\bv\d+\b", label)
    date = re.search(r"\d{4}-\d{2}-\d{2}", label)
    text = "Plant detector" + (f" {version.group(0)}" if version else "")
    return text + (f" ({date.group(0)})" if date else "")
# Ask AI: Claude API when a key is configured, else the local Ollama model, else portal text search.
# The key comes from the ANTHROPIC_API_KEY env var, or from ../anthropic.env (outside the served
# folder, so it is never downloadable). Never put the key in this file or under ROOT.
ANTHROPIC_ENV = ROOT.parent / "anthropic.env"
CLAUDE_MODEL = os.environ.get("PORTAL_CLAUDE_MODEL", "claude-opus-5-5")
CLAUDE_EFFORT = os.environ.get("PORTAL_CLAUDE_EFFORT", "low")  # chat answers from supplied context
OLLAMA_URL = "http://127.0.0.1:11434/api/chat"
CLAUDE = load_claude()
CHAT_MODEL = "llama3.2:latest"
CHAT_RULES = """You are the assistant for the MDOT SHA Invasive Species Knowledge and Decision Support Portal.
Answer questions about the four priority plants, identification, seasonal timing, preliminary management pathways, the demonstration map, video detection, and how to use the portal.
Use the portal context supplied with each question. If the context does not contain the answer, say that it is not in the portal.
When the context lists survey months or treatment months, use those months. Do not invent a different season, method, rate, or location.
If the context includes a focused species, map record, video frame, or photo, answer about that item.
Do not invent source titles or links. The page adds those separately.
Map locations and action statuses are demonstration data, not SHA-verified infestation records.
Guidance is preliminary. Do not give herbicide rates, doses, mixing instructions, or step-by-step application procedures. Do not authorize a treatment, permit, or product label. When control comes up, stay at the method and timing level already in the context, and remind the user to follow approved labels, permits, SHA procedures, and field review.
Reply in the same language the user used. Be concise and practical."""
NAMES = {
    0: "Callery pear",
    1: "Running bamboo",
    2: "Phragmites",
    3: "Tree-of-heaven",
}
COLORS = {
    0: (178, 109, 47),
    1: (138, 138, 21),
    2: (32, 138, 201),
    3: (85, 75, 201),
}


def preprocess(self, im):
    """Swap channels on CPU. MPS rejects this flip on uint8 tensors."""
    if not isinstance(im, torch.Tensor):
        im = self.pre_transform(im)
        im = torch.from_numpy(im[0]).unsqueeze(0) if len(im) == 1 else torch.from_numpy(np.stack(im))
        im = im.permute(0, 3, 1, 2)
        if im.shape[1] == 3:
            im = im.flip(1)
        im = im.contiguous().to(self.device)
        im = (im.half() if self.model.fp16 else im.float()).div_(255)
    else:
        im = im.to(self.device)
        im = im.half() if self.model.fp16 else im.float()
    return im


BasePredictor.preprocess = preprocess

MODEL = None
DEVICE = "cpu"
MODEL_ERROR = ""
LOCK = threading.Lock()
SESSIONS: dict[str, dict] = {}


def load_model() -> None:
    global MODEL, DEVICE, MODEL_ERROR
    try:
        if not WEIGHTS.is_file():
            raise FileNotFoundError(f"找不到模型权重: {WEIGHTS}")
        print("正在加载模型…", flush=True)
        DEVICE = "mps" if torch.backends.mps.is_available() else "cpu"
        model = YOLO(str(WEIGHTS))
        model.predict(source=np.zeros((64, 64, 3), dtype=np.uint8), imgsz=640, conf=CONF, device=DEVICE, verbose=False)
        MODEL = model
        print(f"模型已加载: {WEIGHTS.name} ({DEVICE})", flush=True)
    except Exception as exc:
        MODEL_ERROR = str(exc)
        print(f"模型加载失败: {exc}", flush=True)


def require_model() -> None:
    if MODEL is None:
        raise RuntimeError("Detection is not available right now. Please try again later." if MODEL_ERROR
                           else "Detection is still starting. Wait a few seconds and try again.")


def fit_frame(frame: np.ndarray, max_width: int = 1280) -> np.ndarray:
    height, width = frame.shape[:2]
    if width <= max_width:
        return frame
    scale = max_width / width
    return cv2.resize(frame, (max_width, int(height * scale)), interpolation=cv2.INTER_LINEAR)


def extract_detections(boxes) -> list[dict]:
    """Boxes sorted by confidence: class, name, conf, box = [x1, y1, x2, y2] in frame pixels."""
    detections = []
    if boxes is None or len(boxes) == 0:
        return detections
    for cls_id, conf, xyxy in zip(boxes.cls.tolist(), boxes.conf.tolist(), boxes.xyxy.tolist()):
        cls_id = int(cls_id)
        detections.append({
            "class_id": cls_id,
            "name": NAMES.get(cls_id, str(cls_id)),
            "conf": round(float(conf), 4),
            "box": [int(round(value)) for value in xyxy],
        })
    detections.sort(key=lambda item: -item["conf"])
    for number, item in enumerate(detections, 1):
        item["n"] = number
    return detections


def draw_boxes(frame: np.ndarray, boxes, numbered: bool = False) -> list[dict]:
    return draw_detections(frame, extract_detections(boxes), numbered)


def draw_detections(frame: np.ndarray, detections: list[dict], numbered: bool = False,
                    bold: bool = False) -> list[dict]:
    line, scale, weight, pad = (4, 0.75, 2, 12) if bold else (2, 0.5, 1, 8)
    for item in detections:
        cls_id, conf, name = item["class_id"], item["conf"], item["name"]
        x1, y1, x2, y2 = item["box"]
        color = COLORS.get(cls_id, (255, 255, 255))
        if bold:  # dark outline so the box shows on any background
            cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 0, 0), line + 3)
        cv2.rectangle(frame, (x1, y1), (x2, y2), color, line)
        label = f"{name} {conf:.2f}"  # no box number on the image
        (text_width, text_height), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, scale, weight)
        top = max(0, y1 - text_height - pad)
        left = max(0, min(x1, frame.shape[1] - text_width - pad))
        cv2.rectangle(frame, (left, top), (left + text_width + pad, top + text_height + pad), color, -1)
        cv2.putText(frame, label, (left + pad // 2, top + text_height + pad // 2 - 1), cv2.FONT_HERSHEY_SIMPLEX,
                    scale, (255, 255, 255), weight, cv2.LINE_AA)
    return detections


def read_frame(session: dict, index: int) -> np.ndarray:
    """Read one frame (resized for analysis) from the session's own decoder."""
    with session["cap_lock"]:
        cap = session["cap"]
        cursor = session["cursor"]
        if index < cursor or index - cursor > GRAB_LIMIT:
            cap.set(cv2.CAP_PROP_POS_FRAMES, index)
        else:
            for _ in range(index - cursor):
                cap.grab()
        ok, frame = cap.read()
        session["cursor"] = index + 1
    if not ok or frame is None:
        raise ValueError("This frame could not be read.")
    frame = fit_frame(frame)
    session.setdefault("size", [frame.shape[1], frame.shape[0]])
    return frame


def label_frame(session: dict, index: int) -> dict:
    cached = session["cache"].get(index)
    if cached is not None:
        return cached
    frame = read_frame(session, index)
    known = session["log"].get(index)
    if known is not None:  # background analysis already ran YOLO on this frame
        detections = draw_detections(frame, known)
    else:
        with LOCK:
            require_model()
            result = MODEL.predict(source=frame, imgsz=640, conf=CONF, device=DEVICE, verbose=False)[0]
        if index % session["step"] == 0 and index not in session["log"]:
            found = extract_detections(result.boxes)
            if found:
                save_hit(session, index, frame.copy(), found)
        detections = draw_boxes(frame, result.boxes)
        session["log"].setdefault(index, detections)
    ok_jpg, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
    if not ok_jpg:
        raise ValueError("This frame could not be prepared. Please try again.")
    payload = {
        "index": index,
        "time": index / session["fps"],
        "detections": detections,
        "image": base64.b64encode(encoded.tobytes()).decode("ascii"),
    }
    session["cache"][index] = payload
    if len(session["cache"]) > 24:
        oldest = min(session["cache"])
        if oldest != index:
            session["cache"].pop(oldest, None)
    return payload


def clock(seconds: float) -> str:
    minutes, rest = divmod(max(0.0, seconds), 60)
    return f"{int(minutes)}:{rest:05.2f}"


def capture_frame(session: dict, index: int) -> dict:
    """Grab the frame at `index`, run the model, save raw + labeled JPEG and a JSON record."""
    frame = read_frame(session, index)
    with LOCK:
        require_model()
        result = MODEL.predict(source=frame, imgsz=640, conf=CONF, device=DEVICE, verbose=False)[0]
        labeled = frame.copy()
        detections = draw_boxes(labeled, result.boxes, numbered=True)
        session["log"].setdefault(index, extract_detections(result.boxes))
    seconds = index / session["fps"]
    minutes, rest = divmod(seconds, 60)
    name = f"{session['stem']}_frame{index + 1:06d}_{int(minutes):02d}m{rest:05.2f}s.jpg"
    folder = CAPTURES / session["id"]
    folder.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(folder / name), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    labeled_name = name.replace(".jpg", "_labeled.jpg")
    cv2.imwrite(str(folder / labeled_name), labeled, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    ok_jpg, encoded = cv2.imencode(".jpg", labeled, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    record = {
        "name": name,
        "video": session["name"],
        "index": index,
        "frame": index + 1,
        "time": round(seconds, 3),
        "time_label": clock(seconds),
        "width": int(frame.shape[1]),
        "height": int(frame.shape[0]),
        "model": display_model_label(),
        "conf_threshold": CONF,
        "captured_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "detections": detections,
        "raw_url": f"_captures/{session['id']}/{name}",
        "labeled_url": f"_captures/{session['id']}/{labeled_name}",
    }
    (folder / name.replace(".jpg", ".json")).write_text(json.dumps(record, indent=1), encoding="utf-8")
    session["captures"].append(record)
    return {**record, "image": base64.b64encode(encoded.tobytes()).decode("ascii") if ok_jpg else ""}


def save_hit(session: dict, index: int, frame: np.ndarray, detections: list[dict]) -> None:
    """Save a frame where the model found an invasive species, with its boxes drawn."""
    if session.get("discarded"):
        return
    labeled = frame.copy()
    draw_detections(labeled, detections, numbered=True, bold=True)
    seconds = index / session["fps"]
    minutes, rest = divmod(seconds, 60)
    name = f"{session['stem']}_frame{index + 1:06d}_{int(minutes):02d}m{rest:05.2f}s.jpg"
    folder = HITS / session["id"]
    folder.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(folder / name), labeled, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    record = {
        "name": name, "index": index, "frame": index + 1,
        "time": round(seconds, 3), "time_label": clock(seconds),
        "width": int(frame.shape[1]), "height": int(frame.shape[0]),
        "species": sorted({d["name"] for d in detections}),
        "class_ids": sorted({d["class_id"] for d in detections}),
        "top_conf": max(d["conf"] for d in detections),
        "detections": detections,
        "url": f"_detections/{session['id']}/{name}",
    }
    with session["hits_lock"]:
        session["hits"].append(record)
        if len(session["hits"]) % 20 == 0:
            write_hits_index(session)


def best_hits(hits: list[dict], fps: float) -> list[dict]:
    """One image per continuous occurrence: for each species, runs of detected frames
    (gaps up to SEGMENT_GAP_S joined, as in the report) keep only the frame with that
    species' highest confidence. A frame that is the best for two species is shown once."""
    gap = max(1, int(round(fps * SEGMENT_GAP_S)))
    chosen: dict[int, dict] = {}
    class_ids = sorted({c for h in hits for c in h["class_ids"]})
    for cls in class_ids:
        frames = sorted((h for h in hits if cls in h["class_ids"]), key=lambda h: h["index"])
        runs: list[list[dict]] = []
        for h in frames:
            if runs and h["index"] - runs[-1][-1]["index"] <= gap:
                runs[-1].append(h)
            else:
                runs.append([h])
        for run in runs:
            conf = lambda h: max(d["conf"] for d in h["detections"] if d["class_id"] == cls)
            best = max(run, key=conf)
            name = next(d["name"] for d in best["detections"] if d["class_id"] == cls)
            occurrence = {
                "class_id": cls, "name": name, "conf": conf(best),
                "start": run[0]["time"], "end": run[-1]["time"],
                "start_label": run[0]["time_label"], "end_label": run[-1]["time_label"],
                "frames": len(run),
            }
            entry = chosen.setdefault(best["index"], {**best, "occurrences": []})
            entry["occurrences"].append(occurrence)
    return sorted(chosen.values(), key=lambda h: h["index"])


def hits_dict(session: dict, hits: list[dict]) -> dict:
    return {
        "session": session["id"], "video": session["name"], "model": display_model_label(),
        "conf_threshold": CONF, "fps": round(session["fps"], 3), "frames": session["frames"],
        "duration": round(session["frames"] / session["fps"], 3),
        "analysis_fps": round(session["fps"] / session["step"], 2),
        "analyzing": session.get("completing", False), "done": session.get("progress", 0),
        "total": len(range(0, session["frames"], session["step"])),
        "error": session.get("complete_error", ""),
        "frames_with_hits": len(hits),
        "hits": best_hits(hits, session["fps"]),
    }


def hits_payload(session: dict) -> dict:
    with session["hits_lock"]:
        hits = list(session["hits"])
    return hits_dict(session, hits)


def prune_hits(session: dict) -> None:
    """Delete saved frames that are not the best of any occurrence. Safe to repeat: a best
    frame stays best when its run grows, so a removed frame can never be needed again.
    Caller holds session["hits_lock"]."""
    keep = {h["index"] for h in best_hits(session["hits"], session["fps"])}
    folder = HITS / session["id"]
    for h in session["hits"]:  # metadata of every frame stays: it gives each occurrence's time range
        if h["index"] not in keep:
            (folder / h["name"]).unlink(missing_ok=True)


def write_hits_index(session: dict) -> None:
    """Keep a copy on disk so the gallery still opens after a server restart.
    Caller holds session["hits_lock"]."""
    if session.get("discarded"):
        return
    folder = HITS / session["id"]
    folder.mkdir(parents=True, exist_ok=True)
    payload = {**hits_dict(session, list(session["hits"])), "analyzing": False}
    (folder / "index.json").write_text(json.dumps(payload), encoding="utf-8")


def next_pending(session: dict, start: int) -> int | None:
    """First sampled frame at or after `start` that has no detections yet."""
    step, frames, log = session["step"], session["frames"], session["log"]
    index = -(-max(0, start) // step) * step
    while index < frames:
        if index not in log:
            return index
        index += step
    return None


def analyze_session(session: dict) -> None:
    """Background: run YOLO on every `step`-th frame, only while the video is playing.

    The page sends a heartbeat while it plays (see _detections), which sets
    session["window"] = (frame on screen, a few seconds ahead). The analyser only reads
    frames inside that window, waits when it is done with it, and stops as soon as the
    video is paused (session["stop"]) or the heartbeat stops (page closed).
    session["full"] (report page: "Label the remaining frames") lifts the window."""
    cap = cv2.VideoCapture(str(session["path"]))
    pos = 0  # index of the frame the decoder returns next
    try:
        while not session.get("stop"):
            if session.get("full"):
                lo, hi = 0, session["frames"] - 1
            else:
                if time.time() - session.get("play_seen", 0) > PLAY_GRACE_S:
                    break  # no longer playing
                lo, hi = session.get("window", (0, -1))
            target = next_pending(session, max(pos, lo))
            if target is None or target > hi:
                target = next_pending(session, lo)  # e.g. after jumping back
            if target is None or target > hi:
                if session.get("full"):
                    break  # whole video done
                time.sleep(0.05)  # caught up with the window: wait for playback
                continue
            if target < pos or target - pos > GRAB_LIMIT:
                cap.set(cv2.CAP_PROP_POS_FRAMES, target)
            else:
                while pos < target:
                    cap.grab()
                    pos += 1
            ok, frame = cap.read()
            pos = target + 1
            if not ok or frame is None:
                if target > 0 and target >= session.get("position", 0):
                    session["frames"] = target  # container over-reported its frame count
                    continue
                session["log"][target] = []
                continue
            frame = fit_frame(frame)
            session.setdefault("size", [frame.shape[1], frame.shape[0]])
            with LOCK:
                require_model()
                result = MODEL.predict(source=frame, imgsz=640, conf=CONF, device=DEVICE, verbose=False)[0]
            session["log"][target] = extract_detections(result.boxes)
            if session["log"][target]:
                save_hit(session, target, frame, session["log"][target])
            session["position"] = target
            session["progress"] = session.get("progress", 0) + 1
            if session.get("saved") and session["progress"] % 200 == 0:
                try:  # keep a saved video's progress on disk while it is being labelled
                    snapshot_session(session)
                except Exception as exc:
                    print(f"保存进度失败 {session['id']}: {exc}", flush=True)
    except Exception as exc:
        session["complete_error"] = str(exc)
    finally:
        cap.release()
        session["progress"] = sum(1 for i in range(0, session["frames"], session["step"]) if i in session["log"])
        session["completing"] = False
        session["full"] = False
        with session["hits_lock"]:
            if session["hits"] and not session.get("discarded"):
                prune_hits(session)  # safe at any time: a dropped frame is never the best again
                write_hits_index(session)
        if session.get("saved") and not session.get("discarded"):
            try:
                snapshot_session(session)
            except Exception as exc:
                print(f"保存视频结果失败 {session['id']}: {exc}", flush=True)


def start_analysis(session: dict) -> None:
    session["stop"] = False
    if session.get("completing"):
        return
    session["completing"] = True
    session["complete_error"] = ""
    threading.Thread(target=analyze_session, args=(session,), daemon=True).start()


def build_report(session: dict) -> dict:
    fps, frames = session["fps"], session["frames"]
    log = {i: d for i, d in session["log"].copy().items() if i < frames}
    step = session["step"]
    samples_total = len(range(0, frames, step))
    gap = max(1, int(round(fps * SEGMENT_GAP_S)))
    species, segments, rows = [], [], []
    for cls_id, name in NAMES.items():
        hits = sorted(i for i, dets in log.items() if any(d["class_id"] == cls_id for d in dets))
        confs = [d["conf"] for i in hits for d in log[i] if d["class_id"] == cls_id]
        if not hits:
            species.append({"class_id": cls_id, "name": name, "boxes": 0, "frames": 0})
            continue
        runs = [[hits[0], hits[0]]]
        for i in hits[1:]:
            if i - runs[-1][1] <= gap:
                runs[-1][1] = i
            else:
                runs.append([i, i])
        for start, end in runs:
            in_run = [(d["conf"], i) for i in hits if start <= i <= end for d in log[i] if d["class_id"] == cls_id]
            peak_conf, peak_idx = max(in_run)
            segments.append({
                "class_id": cls_id, "name": name,
                "start_frame": start + 1, "end_frame": end + 1,
                "start": round(start / fps, 3), "end": round((end + 1) / fps, 3),
                "frames_with": sum(1 for i in hits if start <= i <= end),
                "peak_conf": peak_conf, "peak_frame": peak_idx + 1, "peak_time": round(peak_idx / fps, 3),
            })
        best_conf, best_idx = max((d["conf"], i) for i in hits for d in log[i] if d["class_id"] == cls_id)
        species.append({
            "class_id": cls_id, "name": name, "boxes": len(confs), "frames": len(hits),
            "max_conf": best_conf, "mean_conf": round(sum(confs) / len(confs), 4),
            "best_frame": best_idx + 1, "best_time": round(best_idx / fps, 3),
            "first_time": round(hits[0] / fps, 3), "last_time": round(hits[-1] / fps, 3),
            "occurrences": len(runs),
        })
    segments.sort(key=lambda seg: (seg["start"], seg["class_id"]))
    for index in sorted(log):
        for d in log[index]:
            rows.append({"frame": index + 1, "time": round(index / fps, 3), "species": d["name"],
                         "class_id": d["class_id"], "conf": d["conf"], "box": d["box"]})
    return {
        "session": session["id"],
        "video": session["name"],
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S %Z"),
        "uploaded_at": session.get("uploaded_at", ""),
        "video_size": session.get("video_size"),
        "model": display_model_label(),
        "weights": WEIGHTS.name,
        "conf_threshold": CONF,
        "fps": round(fps, 3),
        "frames": frames,
        "duration": round(frames / fps, 3),
        "analysis_size": session.get("size"),
        "labeled_frames": len(log),
        "frames_with_detections": sum(1 for dets in log.values() if dets),
        "total_boxes": len(rows),
        "completing": session.get("completing", False),
        "progress": session.get("progress", 0),
        "step": step,
        "analysis_fps": round(fps / step, 2),
        "samples_total": samples_total,
        "samples_done": sum(1 for i in range(0, frames, step) if i in log),
        "complete_error": session.get("complete_error", ""),
        "segment_gap_s": SEGMENT_GAP_S,
        "species": species,
        "segments": segments,
        "captures": session["captures"],
        "detections": rows,
    }


def report_csv(report: dict) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["video", "frame", "time_s", "species", "confidence", "x1", "y1", "x2", "y2"])
    for row in report["detections"]:
        writer.writerow([report["video"], row["frame"], row["time"], row["species"], row["conf"], *row["box"]])
    return out.getvalue().encode("utf-8-sig")


# ---------------------------------------------------------------- upload cleanup

def cleanup_uploads() -> list[str]:
    """Delete uploaded videos older than UPLOAD_MAX_AGE_S (by file time).

    A video someone is watching right now (heartbeat within the last 10 minutes) is kept."""
    removed = []
    if not UPLOADS.is_dir():
        return removed
    now = time.time()
    kept = {r.get("video_file") for r in library_records() if r.get("saved") and r.get("keep_video")}
    for path in UPLOADS.iterdir():
        try:
            if not path.is_file() or now - path.stat().st_mtime < UPLOAD_MAX_AGE_S or path.name in kept:
                continue
            in_use = [sid for sid, sess in SESSIONS.items() if sess.get("path") == path]
            if any(now - SESSIONS[sid].get("touched", 0) < 600 for sid in in_use):
                continue
            for sid in in_use:
                sess = SESSIONS.pop(sid, None)
                if sess:
                    sess["stop"] = True
                    try:
                        with sess["cap_lock"]:
                            sess["cap"].release()
                    except Exception:
                        pass
            path.unlink()
            removed.append(path.name)
        except OSError as exc:
            print(f"清理上传视频失败 {path.name}: {exc}", flush=True)
    if removed:
        print(f"已自动删除 {len(removed)} 个超过 3 天的上传视频: {', '.join(removed)}", flush=True)
    return removed


def open_uploaded_video(session_id: str, dest: Path, original: str) -> dict:
    """A video file is on disk (whole upload or all chunks): open it as a new session."""
    cap = cv2.VideoCapture(str(dest))
    if not cap.isOpened():
        dest.unlink(missing_ok=True)
        raise ValueError("This video could not be opened.")
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0) or 30.0
    if frames < 1:
        cap.release()
        dest.unlink(missing_ok=True)
        raise ValueError("No readable frames were found in this video.")
    stem = re.sub(r"[^A-Za-z0-9_-]+", "_", Path(original).stem).strip("_")[:60] or "video"
    SESSIONS[session_id] = {
        "id": session_id,
        "name": original,
        "stem": stem,
        "cap": cap,
        "fps": fps,
        "frames": frames,
        "cursor": 0,
        "cap_lock": threading.Lock(),
        "hits_lock": threading.Lock(),
        "hits": [],
        "uploaded_at": time.strftime("%Y-%m-%d %H:%M:%S %Z"),
        "touched": time.time(),
        "video_size": [int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)],
        "step": sample_step(fps),
        "cache": {},
        "path": dest,
        "log": {},
        "captures": [],
    }
    write_record({"id": session_id, "video": original, "video_file": dest.name,
                  "uploaded_at": SESSIONS[session_id]["uploaded_at"], "saved": False})
    for other_id, other in SESSIONS.items():  # one video at a time
        if other_id != session_id and other.get("completing"):
            other["stop"] = True
            other["full"] = False
    return {"id": session_id, "fps": fps, "frames": frames, "step": SESSIONS[session_id]["step"]}


# ---- chunked upload: the browser sends the video in pieces (Cloudflare allows at most 100 MB
# per request), each appended at its offset; a lost piece is simply sent again.
UPLOAD_CHUNK = 32 * 1024 * 1024
UPLOAD_PARTS: dict[str, dict] = {}
UPLOAD_PARTS_LOCK = threading.Lock()
VIDEO_SUFFIXES = {".mp4", ".mov", ".webm", ".avi", ".mkv", ".m4v"}


def cleanup_partial_uploads() -> None:
    """Drop uploads that stopped arriving an hour ago (tab closed mid-upload)."""
    now = time.time()
    with UPLOAD_PARTS_LOCK:
        for upload_id, part in list(UPLOAD_PARTS.items()):
            if now - part["touched"] > 3600:
                UPLOAD_PARTS.pop(upload_id, None)
                part["path"].unlink(missing_ok=True)


def cleanup_pictures() -> None:
    """Delete Picture Detection results older than UPLOAD_MAX_AGE_S."""
    if not PICTURES.is_dir():
        return
    now = time.time()
    for folder in PICTURES.iterdir():
        if folder.is_dir() and SESSION_ID.fullmatch(folder.name) and now - folder.stat().st_mtime > UPLOAD_MAX_AGE_S:
            shutil.rmtree(folder, ignore_errors=True)


def cleanup_loop() -> None:
    last_uploads = 0.0
    while True:
        try:
            discard_unsaved()
            cleanup_partial_uploads()
            if time.time() - last_uploads >= CLEANUP_EVERY_S:
                last_uploads = time.time()
                cleanup_uploads()
                cleanup_pictures()
        except Exception as exc:
            print(f"自动清理出错: {exc}", flush=True)
        time.sleep(300)


# ---------------------------------------------------------------- video library
# Every uploaded video gets a record in _library/<id>.json. Pressing "Save" on the detection
# page marks it saved: the video, its detection gallery, report and captures are kept and it
# is listed under "Saved videos". An unsaved video is deleted with all of its results once its
# page has stopped asking for it for UNSAVED_IDLE_S (and at the next server start).

LIBRARY_LOCK = threading.Lock()


def read_record(session_id: str) -> dict | None:
    try:
        return json.loads((LIBRARY / f"{session_id}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def write_record(record: dict) -> None:
    LIBRARY.mkdir(exist_ok=True)
    target = LIBRARY / f"{record['id']}.json"
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(record, indent=1), encoding="utf-8")
    temp.replace(target)


def library_records() -> list[dict]:
    if not LIBRARY.is_dir():
        return []
    out = []
    for path in LIBRARY.glob("*.json"):
        if SESSION_ID.fullmatch(path.stem):  # skips <id>.log.json
            record = read_record(path.stem)
            if record:
                out.append(record)
    return out


def occurrence_counts(hits: list[dict]) -> dict:
    counts: dict[str, int] = {}
    for hit in hits:
        for occ in hit.get("occurrences", []):
            counts[occ["name"]] = counts.get(occ["name"], 0) + 1
    return counts


def snapshot_session(session: dict) -> dict:
    """Write the gallery index, the report and the library record of a saved video."""
    with session["hits_lock"]:
        if session["hits"]:
            prune_hits(session)
        write_hits_index(session)
        hits = best_hits(list(session["hits"]), session["fps"])
    report = {**build_report(session), "completing": False}
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / f"{session['id']}.json").write_text(json.dumps(report), encoding="utf-8")
    # every analysed frame (with or without boxes), so the video can be reopened and labelling continued
    LIBRARY.mkdir(exist_ok=True)
    log_path = LIBRARY / f"{session['id']}.log.json"
    temp = log_path.with_suffix(".tmp")
    temp.write_text(json.dumps({"step": session["step"], "frames": session["frames"], "size": session.get("size"),
                                "log": {str(i): d for i, d in session["log"].copy().items()}}), encoding="utf-8")
    temp.replace(log_path)
    with LIBRARY_LOCK:
        record = read_record(session["id"]) or {}
        record.update({
            "id": session["id"], "video": session["name"], "video_file": session["path"].name,
            "uploaded_at": session.get("uploaded_at", ""), "saved": True, "keep_video": True,
            "saved_at": record.get("saved_at") or time.strftime("%Y-%m-%d %H:%M:%S"),
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "duration": round(session["frames"] / session["fps"], 3), "frames": session["frames"],
            "video_size": session.get("video_size"), "model": display_model_label(),
            "samples_done": report["samples_done"], "samples_total": report["samples_total"],
            "images": len(hits), "occurrences": occurrence_counts(hits),
            "captures": len(session["captures"]), "total_boxes": report["total_boxes"],
        })
        write_record(record)
    return record


RESTORE_LOCK = threading.Lock()


def restore_session(session_id: str) -> dict | None:
    """Reopen a saved video after a server restart, with what was already analysed, so its
    labelling can continue. Frames analysed before the per-frame log existed (only frames with
    boxes are known from the report) are simply analysed again."""
    if not SESSION_ID.fullmatch(session_id):
        return None
    with RESTORE_LOCK:
        if session_id in SESSIONS:
            return SESSIONS[session_id]
        record = read_record(session_id)
        if not record or not record.get("saved") or not record.get("video_file"):
            return None
        path = UPLOADS / record["video_file"]
        if not path.is_file():
            return None
        cap = cv2.VideoCapture(str(path))
        if not cap.isOpened():
            return None
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0) or 30.0
        frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        report_path = REPORTS / f"{session_id}.json"
        report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.is_file() else {}
        frames = min(frames, int(report.get("frames") or frames)) or frames
        log: dict[int, list] = {}
        size = report.get("analysis_size")
        saved_log = LIBRARY / f"{session_id}.log.json"
        if saved_log.is_file():
            data = json.loads(saved_log.read_text(encoding="utf-8"))
            log = {int(i): d for i, d in data["log"].items()}
            size = data.get("size") or size
        else:
            for row in report.get("detections", []):
                log.setdefault(row["frame"] - 1, []).append({
                    "class_id": row["class_id"], "name": row["species"], "conf": row["conf"], "box": row["box"]})
            for dets in log.values():
                dets.sort(key=lambda d: -d["conf"])
                for number, d in enumerate(dets, 1):
                    d["n"] = number
        name = record.get("video") or path.name
        stem = re.sub(r"[^A-Za-z0-9_-]+", "_", Path(name).stem).strip("_")[:60] or "video"
        session = {
            "id": session_id, "name": name, "stem": stem, "cap": cap, "fps": fps, "frames": frames,
            "cursor": 0, "cap_lock": threading.Lock(), "hits_lock": threading.Lock(), "hits": [],
            "uploaded_at": record.get("uploaded_at", ""), "touched": time.time(),
            "video_size": record.get("video_size") or [int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)],
            "step": sample_step(fps), "cache": {}, "path": path, "log": log,
            "captures": report.get("captures", []), "saved": True, "restored": True,
        }
        if size:
            session["size"] = list(size)
        session["progress"] = sum(1 for i in range(0, frames, session["step"]) if i in log)
        session["position"] = max(log) if log else 0
        width, height = session.get("size") or session["video_size"]
        for index in sorted(i for i, d in log.items() if d):  # one record per frame with boxes, as save_hit makes
            dets = log[index]
            seconds = index / fps
            minutes, rest = divmod(seconds, 60)
            frame_name = f"{stem}_frame{index + 1:06d}_{int(minutes):02d}m{rest:05.2f}s.jpg"
            session["hits"].append({
                "name": frame_name, "index": index, "frame": index + 1,
                "time": round(seconds, 3), "time_label": clock(seconds), "width": int(width), "height": int(height),
                "species": sorted({d["name"] for d in dets}), "class_ids": sorted({d["class_id"] for d in dets}),
                "top_conf": max(d["conf"] for d in dets), "detections": dets,
                "url": f"_detections/{session_id}/{frame_name}",
            })
        SESSIONS[session_id] = session
        print(f"已重新打开保存的视频 {name} ({session_id[:8]}): 已分析 {session['progress']} 帧", flush=True)
        return session


def discard_session(session_id: str) -> None:
    """Delete one video and everything made from it (explicit paths under this portal only)."""
    if not SESSION_ID.fullmatch(session_id):
        return
    session = SESSIONS.pop(session_id, None)
    record = read_record(session_id) or {}
    if session:
        session["discarded"] = True
        session["stop"] = True
        session["full"] = False
        try:
            with session["cap_lock"]:
                session["cap"].release()
        except Exception:
            pass
    video = session["path"] if session else (UPLOADS / record["video_file"] if record.get("video_file") else None)
    if video is not None and video.parent == UPLOADS and video.name.startswith(session_id):
        video.unlink(missing_ok=True)
    for folder in (HITS / session_id, CAPTURES / session_id):
        if folder.is_dir():
            shutil.rmtree(folder, ignore_errors=True)
    (REPORTS / f"{session_id}.json").unlink(missing_ok=True)
    (LIBRARY / f"{session_id}.json").unlink(missing_ok=True)
    (LIBRARY / f"{session_id}.log.json").unlink(missing_ok=True)


def discard_unsaved(startup: bool = False) -> list[str]:
    now = time.time()
    removed = []
    for record in library_records():
        if record.get("saved"):
            continue
        session = SESSIONS.get(record["id"])
        if startup or session is None or now - session.get("touched", 0) > UNSAVED_IDLE_S:
            discard_session(record["id"])
            removed.append(record.get("video", record["id"]))
    if removed:
        print(f"已删除 {len(removed)} 个未保存的视频及其检测结果: {', '.join(removed)}", flush=True)
    return removed


def migrate_library() -> None:
    """First run: list the results that already exist (from before the library) as saved,
    so nothing is lost. Their video files still follow the 3-day rule (keep_video False)."""
    if LIBRARY.is_dir():
        return
    LIBRARY.mkdir()
    ids = {p.name for p in HITS.iterdir() if p.is_dir()} if HITS.is_dir() else set()
    ids |= {p.stem for p in REPORTS.glob("*.json")} if REPORTS.is_dir() else set()
    for session_id in sorted(i for i in ids if SESSION_ID.fullmatch(i)):
        index, report = HITS / session_id / "index.json", REPORTS / f"{session_id}.json"
        hits_data = json.loads(index.read_text(encoding="utf-8")) if index.is_file() else {}
        rep = json.loads(report.read_text(encoding="utf-8")) if report.is_file() else {}
        if not hits_data and not rep:
            continue
        hits = hits_data.get("hits", [])
        if hits and "occurrences" not in hits[0]:
            hits = best_hits(hits, hits_data.get("fps") or 30)
        video = next((p.name for p in UPLOADS.glob(session_id + ".*")), "") if UPLOADS.is_dir() else ""
        stamp = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(
            max(p.stat().st_mtime for p in (index, report) if p.is_file())))
        write_record({
            "id": session_id, "video": hits_data.get("video") or rep.get("video") or "video",
            "video_file": video, "uploaded_at": rep.get("uploaded_at", ""), "saved": True,
            "keep_video": False, "legacy": True, "saved_at": stamp, "updated_at": stamp,
            "duration": hits_data.get("duration") or rep.get("duration"),
            "frames": hits_data.get("frames") or rep.get("frames"), "video_size": rep.get("video_size"),
            "model": hits_data.get("model") or rep.get("model", ""),
            "samples_done": rep.get("samples_done", hits_data.get("done")),
            "samples_total": rep.get("samples_total", hits_data.get("total")),
            "images": len(hits), "occurrences": occurrence_counts(hits),
            "captures": len(rep.get("captures", [])), "total_boxes": rep.get("total_boxes"),
        })


# ---------------------------------------------------------------- training datasets

JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
JOB_ID = re.compile(r"^[0-9a-f]{32}$")


def job_dir(job_id: str) -> Path:
    if not JOB_ID.match(job_id or ""):
        raise ValueError("This dataset could not be found.")
    return TRAINING / job_id


def save_job(job: dict) -> None:
    folder = job_dir(job["id"])
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "job.json.tmp"
    tmp.write_text(json.dumps({k: v for k, v in job.items() if not k.startswith("_")}, ensure_ascii=False))
    tmp.replace(folder / "job.json")


def get_job(job_id: str) -> dict:
    folder = job_dir(job_id)
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None and (folder / "job.json").is_file():
            job = json.loads((folder / "job.json").read_text())
            if job.get("state") in {"uploading", "labelling"}:  # the server restarted mid-way
                job["state"] = "interrupted"
            JOBS[job_id] = job
    if job is None:
        raise ValueError("This dataset could not be found.")
    return job


def safe_relative(name: str) -> Path:
    """A relative path inside the uploaded folder, with no way out of it."""
    parts = [re.sub(r"[^\w.\- ]+", "_", part).strip() for part in name.replace("\\", "/").split("/")]
    parts = [part for part in parts if part and part not in {".", ".."}]
    if not parts:
        raise ValueError("Invalid file name.")
    return Path(*parts)


def split_counts(n: int, ratios: list[float]) -> list[int]:
    """Split n items by ratios; every split that has a share gets at least one item when n allows."""
    total = sum(ratios)
    raw = [n * r / total for r in ratios]
    counts = [int(x) for x in raw]
    for i in sorted(range(len(raw)), key=lambda i: -(raw[i] - counts[i]))[: n - sum(counts)]:
        counts[i] += 1
    for i, r in enumerate(ratios):  # give a small class one image in val/test before train gets them all
        if r > 0 and counts[i] == 0:
            donor = max(range(len(counts)), key=lambda j: counts[j])
            if counts[donor] > 1:
                counts[donor] -= 1
                counts[i] += 1
    return counts


def run_training_job(job: dict) -> None:
    import random
    folder = job_dir(job["id"])
    raw = folder / "raw"
    out = folder / "dataset"
    preview = folder / "preview"
    try:
        require_model()
        if out.exists():
            shutil.rmtree(out)
        if preview.exists():
            shutil.rmtree(preview)
        for split in ("train", "val", "test"):
            (out / "images" / split).mkdir(parents=True, exist_ok=True)
            (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        preview.mkdir(parents=True, exist_ok=True)
        files = sorted(p for p in raw.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
        job.update(state="labelling", total=len(files), done=0, failed=[], error="", previews=[])
        save_job(job)
        conf = float(job["conf"])
        items = []
        for index, path in enumerate(files):
            if job.get("cancel"):
                raise RuntimeError("Cancelled.")
            frame = cv2.imread(str(path), cv2.IMREAD_COLOR)
            if frame is None:
                job["failed"].append(str(path.relative_to(raw)))
            else:
                with LOCK:
                    result = MODEL.predict(source=frame, imgsz=640, conf=conf, device=DEVICE, verbose=False)[0]
                dets = extract_detections(result.boxes)
                h, w = frame.shape[:2]
                lines = []
                for d in dets:
                    x1, y1, x2, y2 = d["box"]
                    x1, x2 = max(0, x1), min(w, x2)
                    y1, y2 = max(0, y1), min(h, y2)
                    if x2 <= x1 or y2 <= y1:
                        continue
                    lines.append(f"{d['class_id']} {(x1 + x2) / 2 / w:.6f} {(y1 + y2) / 2 / h:.6f} "
                                 f"{(x2 - x1) / w:.6f} {(y2 - y1) / h:.6f}")
                rel = path.relative_to(raw)
                flat = "__".join(rel.with_suffix("").parts)[:150]
                item = {"src": str(rel), "name": f"{index:05d}_{flat}{path.suffix.lower()}", "labels": lines,
                        "classes": sorted({d["class_id"] for d in dets}),
                        "top": dets[0]["class_id"] if dets else -1,
                        "dets": [{"name": d["name"], "conf": d["conf"]} for d in dets]}
                items.append(item)
                if dets and len(job["previews"]) < 48:
                    shown = fit_frame(frame.copy(), 960)
                    scale = shown.shape[1] / w
                    scaled = [dict(d, box=[int(v * scale) for v in d["box"]]) for d in dets]
                    pname = f"{len(job['previews']):03d}.jpg"
                    draw_detections(shown, scaled, bold=True)
                    cv2.imwrite(str(preview / pname), shown, [cv2.IMWRITE_JPEG_QUALITY, 85])
                    job["previews"].append({"file": pname, "src": str(rel), "dets": item["dets"][:4]})
            job["done"] = index + 1
            if index % 20 == 0:
                save_job(job)

        if not job["keep_empty"]:
            empty = [it for it in items if not it["labels"]]
            items = [it for it in items if it["labels"]]
        else:
            empty = []
        # Split per main species (the most confident box), so every species shows up in all three sets.
        rng = random.Random(int(job["seed"]))
        groups: dict[int, list[dict]] = {}
        for item in items:
            groups.setdefault(item["top"], []).append(item)
        names = ["train", "val", "test"]
        for key in sorted(groups):
            group = sorted(groups[key], key=lambda it: it["name"])
            rng.shuffle(group)
            counts = split_counts(len(group), job["split"])
            start = 0
            for split, count in zip(names, counts):
                for item in group[start:start + count]:
                    item["split"] = split
                start += count
        stats = {split: {"images": 0, "empty": 0, "boxes": {str(c): 0 for c in NAMES}, "with": {str(c): 0 for c in NAMES}}
                 for split in names}
        manifest = io.StringIO()
        writer = csv.writer(manifest)
        writer.writerow(["split", "image", "source", "boxes", "species"])
        for item in items:
            split = item["split"]
            shutil.copy2(raw / item["src"], out / "images" / split / item["name"])
            (out / "labels" / split / (Path(item["name"]).stem + ".txt")).write_text(
                "\n".join(item["labels"]) + ("\n" if item["labels"] else ""))
            st = stats[split]
            st["images"] += 1
            if not item["labels"]:
                st["empty"] += 1
            for line in item["labels"]:
                st["boxes"][line.split()[0]] += 1
            for c in item["classes"]:
                st["with"][str(c)] += 1
            writer.writerow([split, item["name"], item["src"], len(item["labels"]),
                             "; ".join(f"{d['name']} {d['conf']:.2f}" for d in item["dets"])])
        (out / "manifest.csv").write_text("﻿" + manifest.getvalue())
        (out / "data.yaml").write_text(
            "# Labelled automatically by " + model_label() + f" at confidence {conf}.\n"
            "# Check the labels before training on them: the model's mistakes become training labels.\n"
            "path: .\ntrain: images/train\nval: images/val\ntest: images/test\n"
            "names:\n" + "".join(f"  {c}: {n}\n" for c, n in NAMES.items()))
        job.update(stats=stats, kept=len(items), dropped_empty=len(empty), state="packing")
        save_job(job)
        zip_path = folder / "dataset.zip"
        tmp = folder / "dataset.zip.tmp"
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as archive:
            for path in sorted(out.rglob("*")):
                if path.is_file():
                    archive.write(path, str(Path(job["slug"]) / path.relative_to(out)))
        tmp.replace(zip_path)
        job.update(state="done", finished_at=time.strftime("%Y-%m-%d %H:%M:%S"), zip_bytes=zip_path.stat().st_size)
    except Exception as exc:
        job.update(state="cancelled" if job.get("cancel") else "error", error=str(exc))
        print(f"训练数据任务 {job['id']} 失败: {exc}", flush=True)
    finally:
        save_job(job)


def job_summary(job: dict) -> dict:
    keys = ("id", "name", "state", "created_at", "finished_at", "uploaded", "upload_bytes", "total", "done",
            "conf", "split", "seed", "keep_empty", "kept", "dropped_empty", "stats", "previews", "error",
            "zip_bytes", "model", "skipped")
    data = {k: job.get(k) for k in keys}
    data["failed"] = (job.get("failed") or [])[:20]
    data["failed_count"] = len(job.get("failed") or [])
    return data



# ---------------------------------------------------------------- Claude analysis of saved images

ANALYSIS_EFFORT = os.environ.get("PORTAL_ANALYSIS_EFFORT", "medium")
ANALYSIS_SLOTS = threading.BoundedSemaphore(2)  # at most two images sent to Claude at a time
ANALYSIS_LOCKS: dict[str, threading.Lock] = {}
SAFE_IMAGE = re.compile(r"^[A-Za-z0-9_.-]+\.jpg$")

ANALYSIS_VERSION = 3  # bump when the schema changes: older cached analyses are regenerated
ANALYSIS_SCHEMA = {
    "type": "object",
    "properties": {
        "species": {
            "type": "array",
            "description": "One entry per invasive species the model boxed in this image.",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "visible_in_image": {"type": "string", "enum": ["yes", "partly", "unclear"]},
                    "life_cycle_key": {"type": "string", "description": "2-5 words, e.g. 'Deciduous tree, spring bloom'."},
                    "life_cycle": {"type": "string", "description": "One short sentence."},
                    "growth_stage": {"type": "string", "description": "2-5 words, e.g. 'Flowering, mature tree'."},
                    "stage_evidence": {"type": "string", "description": "One short sentence: what in the image shows it."},
                    "off_main_road": {"type": "string", "enum": ["yes", "no", "uncertain"]},
                    "road_note": {"type": "string", "description": "One short sentence: where it sits relative to the road."},
                    "action_key": {"type": "string", "description": "2-5 words naming the main method, e.g. 'Cut-stump treatment'."},
                    "action": {"type": "string", "description": "One or two short sentences: how to handle it, from the portal guidance."},
                    "timing": {"type": "string", "description": "A few words."},
                },
                "required": ["name", "visible_in_image", "life_cycle_key", "life_cycle", "growth_stage", "stage_evidence",
                             "off_main_road", "road_note", "action_key", "action", "timing"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["species"],
    "additionalProperties": False,
}

ANALYSIS_RULES = """You review frames from roadside video for the MDOT SHA Invasive Species Portal (Maryland).
A YOLO model found invasive plants in this frame and drew numbered boxes on it. For each species it boxed, give a brief field note:
Each question starts with a 2-5 word key phrase (life_cycle_key, growth_stage, off_main_road, action_key) shown as a highlighted label, then one short sentence.
- life_cycle: its yearly growth cycle in one short sentence.
- growth_stage: the stage the boxed plants appear to be in, judged only from the image, and stage_evidence: what shows it.
- off_main_road: whether the plants are off the main travelled roadway, and road_note: where they sit.
- action and timing: how to handle them, taken from the portal's management methods and pathway for that species and suited to the stage and position.
Be brief: short plain sentences for SHA field staff, no lists, no repetition. Do not invent product names, rates or permits.
The model can be wrong: if a box does not look like the species, set visible_in_image to "unclear" and say so in stage_evidence.
The recording date is unknown; do not assume a month."""


def species_key(class_id: int) -> str:
    return {0: "callery", 1: "bamboo", 2: "phragmites", 3: "tree"}.get(class_id, "")


def analyze_hit_image(folder: Path, hit: dict, portal: dict) -> dict:
    if CLAUDE is None:
        raise RuntimeError("AI analysis is not available right now.")
    image = (folder / hit["name"]).read_bytes()
    boxes = "\n".join(f"#{d.get('n', i + 1)} {d['name']} (model confidence {d['conf']:.2f}), box x1,y1,x2,y2 = {d['box']}"
                      for i, d in enumerate(hit["detections"]))
    info = {}
    for d in hit["detections"]:
        key = species_key(d["class_id"])
        if key and key in portal and key not in info:
            info[key] = portal[key]
    system = ANALYSIS_RULES + "\n\nPortal information for the species in this frame (JSON):\n" + json.dumps(info, ensure_ascii=False)
    with ANALYSIS_SLOTS:
        response = CLAUDE.beta.messages.create(
            model=CLAUDE_MODEL,
            max_tokens=8000,
            system=system,
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                             "data": base64.standard_b64encode(image).decode("ascii")}},
                {"type": "text", "text": (hit.get("context") or f"Frame {hit['frame']} at {hit['time_label']} of the video.")
                 + f" Boxes drawn by the model:\n{boxes}"},
            ]}],
            output_config={"effort": ANALYSIS_EFFORT, "format": {"type": "json_schema", "schema": ANALYSIS_SCHEMA}},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    if response.stop_reason == "refusal":
        raise RuntimeError("This image could not be analyzed. Please try another one.")
    if response.stop_reason == "max_tokens":
        raise RuntimeError("The analysis was cut off. Please try again.")
    text = "".join(block.text for block in response.content if block.type == "text")
    result = json.loads(text)
    result.update(image=hit["name"], model=response.model, created_at=time.strftime("%Y-%m-%d %H:%M:%S"),
                  version=ANALYSIS_VERSION)
    return result



class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print("[%s] %s" % (self.log_date_time_string(), fmt % args), flush=True)

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _static(self, path: str) -> None:
        relative = path.lstrip("/") or "index.html"
        file_path = (ROOT / relative).resolve()
        parts = Path(relative).parts
        # The detected images (_detections/<id>/*.jpg) and captures (_captures/<id>/*.png) are shown
        # by the pages; every other runtime file, the source code and the model weights stay private.
        shown_image = len(parts) == 3 and parts[0] in {HITS.name, CAPTURES.name} and \
            not parts[1].startswith(".") and file_path.suffix.lower() in {".jpg", ".jpeg", ".png"}
        hidden = not shown_image and (any(part.startswith(("_", ".")) for part in parts) or
                                      file_path.suffix.lower() in PRIVATE_SUFFIXES)
        if hidden or (ROOT not in file_path.parents and file_path != ROOT):
            self._json(404, {"error": "Not found."})
            return
        if file_path.is_dir():
            file_path = file_path / "index.html"
        if not file_path.is_file():
            self._json(404, {"error": "Not found."})
            return
        data = file_path.read_bytes()
        mime = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        if file_path.suffix.lower() in {".html", ".js", ".css"}:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _remote(self) -> bool:
        """True unless the page was opened on this computer itself (the Cloudflare tunnel always
        adds Cf-Connecting-IP / Cf-Ray, and other proxies add X-Forwarded-For / Forwarded)."""
        forwarded = any(self.headers.get(h) for h in ("Cf-Connecting-IP", "Cf-Ray", "X-Forwarded-For", "Forwarded"))
        return forwarded or self.client_address[0] not in ("127.0.0.1", "::1")

    def _authorized(self) -> bool:
        if not PORTAL_PASSWORD or not self._remote():
            return True
        header = self.headers.get("Authorization", "")
        if header.startswith("Basic "):
            try:
                user, _, password = base64.b64decode(header[6:]).decode("utf-8").partition(":")
            except Exception:
                user = password = ""
            if hmac.compare_digest(user.encode(), PORTAL_USER.encode()) and \
                    hmac.compare_digest(password.encode(), PORTAL_PASSWORD.encode()):
                return True
        body = b"Sign in to use the MDOT SHA Invasive Species Portal."
        self.close_connection = True  # a POST body may be left unread
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="MDOT SHA Invasive Species Portal", charset="UTF-8"')
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        return False

    def do_GET(self) -> None:
        if not self._authorized():
            return
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path == "/api/detect/frame":
            self._frame(parse_qs(parsed.query))
            return
        if path == "/api/detect/hits":
            self._hits(parse_qs(parsed.query))
            return
        if path == "/api/detect/hits.zip":
            self._hits_zip(parse_qs(parsed.query))
            return
        if path == "/api/detect/detections":
            self._detections(parse_qs(parsed.query))
            return
        if path == "/api/detect/info":
            self._json(200, {"model": display_model_label(), "conf": CONF,
                             "device": DEVICE, "ready": MODEL is not None, "error": MODEL_ERROR})
            return
        if path == "/api/detect/report":
            self._report(parse_qs(parsed.query))
            return
        if path == "/api/detect/library":
            self._library()
            return
        if path == "/api/detect/video":
            self._video(parse_qs(parsed.query))
            return
        if path.startswith("/api/train/"):
            self._train_get(path, parse_qs(parsed.query))
            return
        self._static(path)

    def do_POST(self) -> None:
        if not self._authorized():
            return
        path = unquote(urlparse(self.path).path)
        if path == "/api/chat":
            self._chat()
            return
        if path == "/api/detect/photo":
            self._photo()
            return
        if path == "/api/detect/capture":
            self._capture()
            return
        if path == "/api/detect/pause":
            self._pause()
            return
        if path == "/api/detect/complete":
            self._complete()
            return
        if path == "/api/detect/save":
            self._save()
            return
        if path == "/api/detect/open":
            self._open()
            return
        if path == "/api/detect/library/delete":
            self._library_delete()
            return
        if path.startswith("/api/train/"):
            self._train_post(path, parse_qs(urlparse(self.path).query))
            return
        if path == "/api/detect/hit-analysis":
            self._hit_analysis()
            return
        if path == "/api/detect/picture-analysis":
            self._picture_analysis()
            return
        if path == "/api/detect/upload/start":
            self._upload_start()
            return
        if path == "/api/detect/upload/chunk":
            self._upload_chunk(parse_qs(urlparse(self.path).query))
            return
        if path == "/api/detect/upload/finish":
            self._upload_finish(parse_qs(urlparse(self.path).query))
            return
        if path != "/api/detect/upload":
            self._json(404, {"error": "Not found."})
            return
        self._upload()

    def _chat(self) -> None:
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > 80_000:
                raise ValueError("Please enter a question (it may be too long).")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            raw_messages = payload.get("messages") or []
            if not isinstance(raw_messages, list) or not raw_messages:
                raise ValueError("No question was received.")
            messages = []
            for item in raw_messages[-8:]:
                role = item.get("role")
                content = str(item.get("content") or "").strip()
                if role not in {"user", "assistant"} or not content:
                    continue
                messages.append({"role": role, "content": content[:2000]})
            if not messages or messages[-1]["role"] != "user":
                raise ValueError("No question was received.")
            page = str(payload.get("page") or "Portal").strip()[:180]
            context = str(payload.get("context") or "").strip()[:14000]
            prompt = CHAT_RULES + "\nCurrent page: " + page + "\n\nPortal context:\n" + context
            if CLAUDE is not None:
                if self._remote() and not take_public_ai_call():
                    self._stream_text(PUBLIC_AI_LIMIT_MESSAGE)
                    return
                self._chat_claude(prompt, messages, context)
                return
            body = json.dumps({
                "model": CHAT_MODEL,
                "stream": True,
                "keep_alive": "10m",
                "messages": [{"role": "system", "content": prompt}, *messages],
                "options": {"temperature": 0.2, "num_predict": 420},
            }).encode("utf-8")
            request = urllib.request.Request(
                OLLAMA_URL,
                data=body,
                headers={"Content-Type": "application/json"},
            )
            try:
                response = urllib.request.urlopen(request, timeout=20)
            except urllib.error.URLError:
                self._stream_text(portal_fallback(messages[-1]["content"], context))
                return
            self.protocol_version = "HTTP/1.1"
            self.close_connection = True
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            try:
                with response:
                    for line in response:
                        if not line.strip():
                            continue
                        event = json.loads(line.decode("utf-8"))
                        token = (event.get("message") or {}).get("content") or ""
                        if token:
                            self._chunk(json.dumps({"token": token}).encode("utf-8"))
                        if event.get("done"):
                            break
                self._chunk(json.dumps({"done": True}).encode("utf-8"))
                self._chunk(b"", last=True)
            except Exception as exc:
                self._chunk(json.dumps({"error": str(exc)}).encode("utf-8"))
                self._chunk(b"", last=True)
            return
        except Exception as exc:
            self._chat_error(str(exc))

    def _start_stream(self) -> None:
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

    def _chat_claude(self, prompt: str, messages: list[dict], context: str) -> None:
        """Stream a Claude answer in the same SSE format the page already reads."""
        self._start_stream()
        sent = False
        try:
            with CLAUDE.beta.messages.stream(
                model=CLAUDE_MODEL,
                max_tokens=16000,
                system=prompt,
                messages=messages,
                output_config={"effort": CLAUDE_EFFORT},
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",  # on a safety decline, the API retries on a fallback model
            ) as stream:
                for text in stream.text_stream:
                    if text:
                        sent = True
                        self._chunk(json.dumps({"token": text}).encode("utf-8"))
                final = stream.get_final_message()
            if final.stop_reason == "refusal":
                self._chunk(json.dumps({"token": "\n\nThe assistant declined to answer this request. Try rephrasing it, or check the species pages directly."}).encode("utf-8"))
            elif final.stop_reason == "max_tokens":
                self._chunk(json.dumps({"token": "\n\n(The answer was cut off. Ask for a shorter answer.)"}).encode("utf-8"))
            self._chunk(json.dumps({"done": True}).encode("utf-8"))
        except anthropic.AuthenticationError:
            print("Claude API: key rejected (401). Check anthropic.env.", flush=True)
            self._claude_failed(sent, messages, context, "The Claude API key was rejected.")
        except anthropic.PermissionDeniedError:
            print("Claude API: permission denied (403).", flush=True)
            self._claude_failed(sent, messages, context, "The Claude API key is not allowed to use this model.")
        except anthropic.RateLimitError:
            print("Claude API: rate limited (429).", flush=True)
            self._claude_failed(sent, messages, context, "The Claude API is busy right now.")
        except anthropic.APIStatusError as exc:
            print(f"Claude API error {exc.status_code}: {exc.message}", flush=True)
            self._claude_failed(sent, messages, context, "The Claude API returned an error.")
        except anthropic.APIConnectionError as exc:
            print(f"Claude API: connection failed: {exc}", flush=True)
            self._claude_failed(sent, messages, context, "Could not reach the Claude API.")
        except (BrokenPipeError, ConnectionResetError):
            return  # the visitor closed the page
        try:
            self._chunk(b"", last=True)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _claude_failed(self, sent: bool, messages: list[dict], context: str, reason: str) -> None:
        try:
            if sent:
                self._chunk(json.dumps({"error": reason + " The answer above is incomplete."}).encode("utf-8"))
            else:
                text = reason + " Here is what the portal says instead: " + portal_fallback(messages[-1]["content"], context)
                self._chunk(json.dumps({"token": text}).encode("utf-8"))
                self._chunk(json.dumps({"done": True}).encode("utf-8"))
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _stream_text(self, text: str) -> None:
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        self._chunk(json.dumps({"token": text}).encode("utf-8"))
        self._chunk(json.dumps({"done": True}).encode("utf-8"))
        self._chunk(b"", last=True)

    def _chunk(self, data: bytes, last: bool = False) -> None:
        if last:
            self.wfile.write(b"0\r\n\r\n")
        else:
            payload = b"data: " + data + b"\n\n"
            self.wfile.write(f"{len(payload):X}\r\n".encode("ascii") + payload + b"\r\n")
        self.wfile.flush()

    def _chat_error(self, message: str) -> None:
        if self.wfile.closed:
            return
        try:
            self._json(502, {"error": message})
        except Exception:
            return

    def _photo(self) -> None:
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > 20_000_000:
                raise ValueError("The picture is empty or larger than 20 MB.")
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ={
                    "REQUEST_METHOD": "POST",
                    "CONTENT_TYPE": self.headers.get("Content-Type", ""),
                    "CONTENT_LENGTH": str(length),
                },
            )
            item = form["photo"] if "photo" in form else None
            if item is None or not getattr(item, "file", None):
                raise ValueError("No picture was received. Please upload it again.")
            suffix = Path(item.filename or "photo.jpg").suffix.lower()
            if suffix not in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
                raise ValueError("Please upload a JPG, PNG, WebP or BMP picture.")
            raw = item.file.read()
            frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                raise ValueError("This picture could not be opened.")
            frame = fit_frame(frame)
            with LOCK:
                result = MODEL.predict(source=frame, imgsz=640, conf=CONF, device=DEVICE, verbose=False)[0]
                detections = extract_detections(result.boxes)
            height, width = frame.shape[:2]
            labeled = frame.copy()
            draw_detections(labeled, detections, bold=True)
            ok_jpg, encoded = cv2.imencode(".jpg", labeled, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
            if not ok_jpg:
                raise ValueError("The labeled picture could not be created. Please try again.")
            picture_id = uuid.uuid4().hex
            folder = PICTURES / picture_id
            folder.mkdir(parents=True, exist_ok=True)
            (folder / "labeled.jpg").write_bytes(encoded.tobytes())
            (folder / "picture.json").write_text(json.dumps({
                "id": picture_id, "filename": Path(item.filename or "picture.jpg").name, "size": [int(width), int(height)],
                "detections": detections, "created_at": time.strftime("%Y-%m-%d %H:%M:%S")}), encoding="utf-8")
            self._json(200, {
                "picture": picture_id,
                "image": base64.b64encode(encoded.tobytes()).decode("ascii"),
                "detections": detections,
                "size": [int(width), int(height)],
                "model": display_model_label(), "conf_threshold": CONF,
            })
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _upload_start(self) -> None:
        try:
            payload = self._read_json()
            original = Path(str(payload.get("name") or "video.mp4")).name
            size = int(payload.get("size") or 0)
            suffix = Path(original).suffix.lower() or ".mp4"
            if suffix not in VIDEO_SUFFIXES:
                raise ValueError("Please upload an MP4, MOV, WebM, AVI, MKV or M4V video.")
            if size <= 0:
                raise ValueError("The video is empty.")
            if size > MAX_VIDEO_BYTES:
                raise ValueError(f"Videos can be up to {MAX_VIDEO_BYTES // 1024**3} GB.")
            if self._remote() and size > PUBLIC_MAX_VIDEO_BYTES:
                raise ValueError(f"Videos shared through this link can be up to {PUBLIC_MAX_VIDEO_BYTES / 1024**3:g} GB.")
            UPLOADS.mkdir(parents=True, exist_ok=True)
            free = shutil.disk_usage(UPLOADS).free
            if free < size + 1024**3:
                raise ValueError("There is not enough storage space for this upload right now.")
            upload_id = uuid.uuid4().hex
            dest = UPLOADS / f"{upload_id}{suffix}"
            dest.write_bytes(b"")
            with UPLOAD_PARTS_LOCK:
                UPLOAD_PARTS[upload_id] = {"path": dest, "name": original, "size": size, "received": 0,
                                           "lock": threading.Lock(), "touched": time.time()}
            self._json(200, {"upload": upload_id, "chunk": UPLOAD_CHUNK})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _upload_chunk(self, query: dict) -> None:
        try:
            upload_id = query.get("upload", [""])[0]
            offset = int(query.get("offset", ["-1"])[0])
            part = UPLOAD_PARTS.get(upload_id)
            if part is None:
                raise ValueError("This upload has expired. Please upload the file again.")
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > UPLOAD_CHUNK * 2:
                raise ValueError("Upload failed. Please upload the file again.")
            with part["lock"]:
                if offset != part["received"]:  # a resent or out-of-order piece: tell the page where to go on
                    self.rfile.read(length)
                    self._json(409, {"error": "offset", "received": part["received"]})
                    return
                if offset + length > part["size"]:
                    raise ValueError("Upload failed. Please upload the file again.")
                remaining = length
                with part["path"].open("ab") as handle:
                    while remaining > 0:
                        chunk = self.rfile.read(min(4 * 1024 * 1024, remaining))
                        if not chunk:
                            break
                        handle.write(chunk)
                        remaining -= len(chunk)
                if remaining:
                    with part["path"].open("r+b") as handle:  # cut the incomplete piece back off
                        handle.truncate(part["received"])
                    raise ValueError("The upload was interrupted. Please upload the file again.")
                part["received"] += length
                part["touched"] = time.time()
            self._json(200, {"received": part["received"]})
        except Exception as exc:
            self.close_connection = True
            self._json(400, {"error": str(exc)})

    def _upload_finish(self, query: dict) -> None:
        upload_id = query.get("upload", [""])[0]
        with UPLOAD_PARTS_LOCK:
            part = UPLOAD_PARTS.pop(upload_id, None)
        try:
            if part is None:
                raise ValueError("This upload has expired. Please upload the file again.")
            if part["received"] != part["size"]:
                raise ValueError("The upload is incomplete. Please upload the file again.")
            self._json(200, open_uploaded_video(upload_id, part["path"], part["name"]))
        except Exception as exc:
            if part is not None:
                part["path"].unlink(missing_ok=True)
            self._json(400, {"error": str(exc)})

    def _upload(self) -> None:
        """Stream the raw request body (the video file itself) straight to disk.

        The browser sends the file as the body with its name in X-Filename, so a
        multi-GB video is written once, in 8 MB chunks, without a temp copy."""
        dest = None
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                raise ValueError("The video is empty.")
            if length > MAX_VIDEO_BYTES:
                raise ValueError(f"Videos can be up to {MAX_VIDEO_BYTES // 1024**3} GB.")
            if self._remote() and length > PUBLIC_MAX_VIDEO_BYTES:
                raise ValueError(f"Videos shared through this link can be up to {PUBLIC_MAX_VIDEO_BYTES / 1024**3:g} GB.")
            content_type = self.headers.get("Content-Type", "")
            multipart = content_type.lower().startswith("multipart/form-data")
            first = b""
            original = unquote(self.headers.get("X-Filename", "") or "")
            if multipart:
                # Older page scripts send a form; read only the part header, then
                # stream the file bytes like a raw upload.
                match = re.search(r'boundary="?([^";]+)"?', content_type)
                if not match:
                    raise ValueError("Upload failed. Please upload the file again.")
                closing = b"\r\n--" + match.group(1).encode("latin-1")
                head = b""
                while b"\r\n\r\n" not in head:
                    piece = self.rfile.read(min(4096, length - len(head)))
                    if not piece or len(head) > 64 * 1024:
                        raise ValueError("Upload failed. Please upload the file again.")
                    head += piece
                part_head, first = head.split(b"\r\n\r\n", 1)
                name = re.search(rb'filename="([^"]*)"', part_head)
                original = original or (name.group(1).decode("utf-8", "replace") if name else "")
                remaining = length - len(head)
            original = Path(original or "video.mp4").name
            suffix = Path(original).suffix.lower() or ".mp4"
            if suffix not in {".mp4", ".mov", ".webm", ".avi", ".mkv", ".m4v"}:
                raise ValueError("Please upload an MP4, MOV, WebM, AVI, MKV or M4V video.")
            UPLOADS.mkdir(parents=True, exist_ok=True)
            free = shutil.disk_usage(UPLOADS).free
            if free < length + 1024**3:
                raise ValueError("There is not enough storage space for this upload right now.")
            session_id = uuid.uuid4().hex
            dest = UPLOADS / f"{session_id}{suffix}"
            if not multipart:
                remaining = length
            keep = len(closing) + 8 if multipart else 0  # hold back the trailing boundary
            pending = first
            with dest.open("wb") as handle:
                while remaining > 0:
                    chunk = self.rfile.read(min(8 * 1024 * 1024, remaining))
                    if not chunk:
                        raise ValueError("The upload was interrupted. Please upload the file again.")
                    remaining -= len(chunk)
                    pending += chunk
                    if len(pending) > keep:
                        handle.write(pending[: len(pending) - keep])
                        pending = pending[len(pending) - keep:]
                if multipart:
                    end = pending.rfind(closing)
                    if end < 0:
                        raise ValueError("The upload is incomplete. Please upload the file again.")
                    pending = pending[:end]
                handle.write(pending)
            self._json(200, open_uploaded_video(session_id, dest, original))
        except Exception as exc:
            if dest is not None and dest.exists() and not any(
                    sess.get("path") == dest for sess in SESSIONS.values()):
                dest.unlink(missing_ok=True)
            self.close_connection = True
            self._json(400, {"error": str(exc)})

    # ------------------------------------------------------------ training datasets

    def _train_post(self, path: str, query: dict) -> None:
        try:
            if path == "/api/train/upload":
                self._train_upload(query)
                return
            payload = self._read_json()
            if path == "/api/train/start":
                split = [float(x) for x in payload.get("split") or [70, 20, 10]]
                if len(split) != 3 or min(split) < 0 or split[0] <= 0 or sum(split) <= 0:
                    raise ValueError("Please check the train / validation / test split.")
                conf = float(payload.get("conf", CONF))
                if not 0.01 <= conf <= 0.95:
                    raise ValueError("Label confidence must be between 0.01 and 0.95.")
                name = str(payload.get("name") or "plant_images").strip()[:80] or "plant_images"
                job_id = uuid.uuid4().hex
                job = {"id": job_id, "name": name,
                       "slug": re.sub(r"[^A-Za-z0-9_-]+", "_", name).strip("_")[:60] or "dataset",
                       "state": "uploading", "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                       "uploaded": 0, "upload_bytes": 0, "skipped": 0, "conf": conf, "split": split,
                       "seed": int(payload.get("seed", 0)), "keep_empty": bool(payload.get("keep_empty", True)),
                       "model": display_model_label()}
                (job_dir(job_id) / "raw").mkdir(parents=True, exist_ok=True)
                with JOBS_LOCK:
                    JOBS[job_id] = job
                save_job(job)
                self._json(200, job_summary(job))
                return
            job = get_job(str(payload.get("job") or ""))
            if path == "/api/train/run":
                if job["state"] in {"labelling", "packing"}:
                    raise ValueError("This dataset is already being labeled.")
                if not job.get("uploaded"):
                    raise ValueError("No images have been uploaded yet.")
                job["cancel"] = False
                job["state"] = "labelling"
                save_job(job)
                threading.Thread(target=run_training_job, args=(job,), daemon=True).start()
                self._json(200, job_summary(job))
                return
            if path == "/api/train/cancel":
                job["cancel"] = True
                self._json(200, {"ok": True})
                return
            if path == "/api/train/delete":
                if job["state"] in {"labelling", "packing"}:
                    raise ValueError("Cancel the labeling in progress first.")
                with JOBS_LOCK:
                    JOBS.pop(job["id"], None)
                shutil.rmtree(job_dir(job["id"]), ignore_errors=True)
                self._json(200, {"ok": True})
                return
            self._json(404, {"error": "Not found."})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _train_upload(self, query: dict) -> None:
        """One image per request: the body is the file, X-Filename its path inside the chosen folder."""
        length = int(self.headers.get("Content-Length", "0") or "0")
        try:
            job = get_job((query.get("job") or [""])[0])
            if job["state"] != "uploading":
                raise ValueError("Labeling has already started, so no more images can be added.")
            rel = safe_relative(unquote(self.headers.get("X-Filename", "") or ""))
            if rel.suffix.lower() not in IMAGE_SUFFIXES:
                self.rfile.read(length)
                job["skipped"] = job.get("skipped", 0) + 1
                self._json(200, {"skipped": True})
                return
            if length <= 0 or length > MAX_IMAGE_BYTES:
                raise ValueError(f"{rel.name}: the image is empty or larger than 100 MB.")
            if shutil.disk_usage(TRAINING).free < length + 1024**3:
                raise ValueError("There is not enough storage space for this upload right now.")
            dest = job_dir(job["id"]) / "raw" / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            remaining = length
            with dest.open("wb") as handle:
                while remaining > 0:
                    chunk = self.rfile.read(min(4 * 1024 * 1024, remaining))
                    if not chunk:
                        raise ValueError("The upload was interrupted.")
                    handle.write(chunk)
                    remaining -= len(chunk)
            with JOBS_LOCK:
                job["uploaded"] = job.get("uploaded", 0) + 1
                job["upload_bytes"] = job.get("upload_bytes", 0) + length
            if job["uploaded"] % 50 == 0:
                save_job(job)
            self._json(200, {"ok": True})
        except Exception as exc:
            self.close_connection = True
            self._json(400, {"error": str(exc)})

    def _train_get(self, path: str, query: dict) -> None:
        try:
            if path == "/api/train/jobs":
                jobs = []
                if TRAINING.is_dir():
                    for folder in TRAINING.iterdir():
                        if JOB_ID.match(folder.name) and (folder / "job.json").is_file():
                            try:
                                jobs.append(job_summary(get_job(folder.name)))
                            except Exception:
                                pass
                jobs.sort(key=lambda j: j.get("created_at") or "", reverse=True)
                for job in jobs:
                    job.pop("previews", None)
                self._json(200, {"jobs": jobs, "model": display_model_label()})
                return
            job = get_job((query.get("job") or [""])[0])
            folder = job_dir(job["id"])
            if path == "/api/train/status":
                self._json(200, job_summary(job))
                return
            if path == "/api/train/preview":
                name = (query.get("file") or [""])[0]
                if not re.match(r"^\d{3}\.jpg$", name) or not (folder / "preview" / name).is_file():
                    raise ValueError("Preview not found.")
                data = (folder / "preview" / name).read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if path == "/api/train/dataset.zip":
                zip_path = folder / "dataset.zip"
                if job.get("state") != "done" or not zip_path.is_file():
                    raise ValueError("The dataset is not ready yet.")
                size = zip_path.stat().st_size
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", f'attachment; filename="{job["slug"]}_yolo_dataset.zip"')
                self.send_header("Content-Length", str(size))
                self.end_headers()
                with zip_path.open("rb") as handle:
                    shutil.copyfileobj(handle, self.wfile, 4 * 1024 * 1024)
                return
            self._json(404, {"error": "Not found."})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 10_000:
            raise ValueError("The request is empty or too long.")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def _session(self, session_id: str) -> dict:
        session = SESSIONS.get(session_id) or restore_session(session_id)
        if session is None:
            raise ValueError("This video session is no longer available. Upload the video again.")
        session["touched"] = time.time()
        return session

    def _capture(self) -> None:
        try:
            payload = self._read_json()
            session = self._session(str(payload.get("session", "")))
            index = int(payload.get("index", 0))
            if index < 0 or index >= session["frames"]:
                raise ValueError("This frame is outside the video.")
            result = capture_frame(session, index)
            if session.get("saved"):
                snapshot_session(session)
            self._json(200, result)
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _pause(self) -> None:
        """Video paused or ended: stop all detection for this session now."""
        try:
            session = self._session(str(self._read_json().get("session", "")))
            session["stop"] = True
            session["full"] = False
            session["play_seen"] = 0
            if session.get("saved") and not session.get("completing"):
                snapshot_session(session)
            self._json(200, {"ok": True})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _complete(self) -> None:
        try:
            session = self._session(str(self._read_json().get("session", "")))
            require_model()
            session["full"] = True
            start_analysis(session)
            self._json(200, {"ok": True})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _save(self) -> None:
        """Keep this video and its detections (listed under Saved videos)."""
        try:
            session = self._session(str(self._read_json().get("session", "")))
            session["saved"] = True
            self._json(200, snapshot_session(session))
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _open(self) -> None:
        """Reopen a saved video in the player: where it stopped, so labelling continues from there."""
        try:
            session_id = str(self._read_json().get("session", ""))
            session = self._session(session_id)
            if not session.get("saved"):
                raise ValueError("Only saved videos can be reopened.")
            session["full"] = False  # labelling follows playback again
            for other_id, other in SESSIONS.items():  # one video at a time
                if other_id != session_id and other.get("completing"):
                    other["stop"] = True
                    other["full"] = False
            total = len(range(0, session["frames"], session["step"]))
            done = sum(1 for i in range(0, session["frames"], session["step"]) if i in session["log"])
            resume = next_pending(session, 0)
            self._json(200, {
                "id": session_id, "name": session["name"], "fps": session["fps"], "frames": session["frames"],
                "step": session["step"], "resume": resume if resume is not None else 0, "complete": resume is None,
                "samples_done": done, "samples_total": total,
                "video_url": f"/api/detect/video?session={session_id}",
            })
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _video(self, query: dict) -> None:
        """Stream a saved video to the player, with HTTP Range so the browser can seek."""
        session_id = query.get("session", [""])[0]
        session = SESSIONS.get(session_id) or restore_session(session_id)
        if session is None or not session["path"].is_file():
            self._json(404, {"error": "This video is not available."})
            return
        path = session["path"]
        size = path.stat().st_size
        start, end, status = 0, size - 1, 200
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", (self.headers.get("Range") or "").strip())
        if match and (match.group(1) or match.group(2)):
            if match.group(1):
                start = int(match.group(1))
                end = min(int(match.group(2)), size - 1) if match.group(2) else size - 1
            else:  # last N bytes
                start = max(0, size - int(match.group(2)))
            status = 206
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        self.send_response(status)
        self.send_header("Content-Type", mimetypes.guess_type(path.name.lower())[0] or "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "private, max-age=3600")
        self.end_headers()
        try:
            with path.open("rb") as handle:
                handle.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = handle.read(min(1024 * 1024, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the player seeks or stops: it closes the connection

    def _library(self) -> None:
        records = [r for r in library_records() if r.get("saved")]
        for r in records:
            r["active"] = r["id"] in SESSIONS
            live = SESSIONS.get(r["id"])
            if live:  # labelling may be running right now: report its live progress
                r["completing"] = bool(live.get("completing"))
                r["samples_done"] = sum(1 for i in range(0, live["frames"], live["step"]) if i in live["log"])
                r["samples_total"] = len(range(0, live["frames"], live["step"]))
                r["complete_error"] = live.get("complete_error", "")
            r["has_video"] = bool(r.get("video_file")) and (UPLOADS / r["video_file"]).is_file()
            r["has_report"] = (REPORTS / f"{r['id']}.json").is_file() or r["active"]
            r["has_hits"] = (HITS / r["id"] / "index.json").is_file() or r["active"]
        records.sort(key=lambda r: r.get("saved_at", ""), reverse=True)
        self._json(200, {"videos": records, "can_delete": not self._remote()})

    def _library_delete(self) -> None:
        if self._remote():
            self._json(403, {"error": "Videos can only be deleted on the computer that runs the portal."})
            return
        try:
            session_id = str(self._read_json().get("session", ""))
            record = read_record(session_id) if SESSION_ID.fullmatch(session_id) else None
            if not record or not record.get("saved"):
                raise ValueError("This video is not in the library.")
            discard_session(session_id)
            self._json(200, {"ok": True})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _hits_source(self, query: dict) -> tuple[dict, Path]:
        session_id = query.get("session", [""])[0]
        if not re.fullmatch(r"[0-9a-f]{32}", session_id):
            raise ValueError("Unknown video session.")
        folder = HITS / session_id
        if session_id in SESSIONS:
            SESSIONS[session_id]["touched"] = time.time()
            return hits_payload(SESSIONS[session_id]), folder
        saved = folder / "index.json"
        if saved.is_file():
            payload = json.loads(saved.read_text(encoding="utf-8"))
            if payload["hits"] and "occurrences" not in payload["hits"][0]:  # saved before grouping
                payload["frames_with_hits"] = len(payload["hits"])
                payload["hits"] = best_hits(payload["hits"], payload["fps"])
            return payload, folder
        raise ValueError("This video session is no longer available. Upload the video again.")

    def _hit_analysis(self) -> None:
        """Claude's structured analysis of one saved invasive-species image, cached next to it."""
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > 200_000:
                raise ValueError("Request is empty or too long")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            name = str(payload.get("name") or "")
            if not SAFE_IMAGE.match(name):
                raise ValueError("Unknown image")
            hits, folder = self._hits_source({"session": [str(payload.get("session") or "")]})
            hit = next((h for h in hits["hits"] if h["name"] == name), None)
            if hit is None or not (folder / name).is_file():
                raise ValueError("This image is no longer saved")
            cache = folder / "analysis" / (name[:-4] + ".json")
            lock = ANALYSIS_LOCKS.setdefault(str(cache), threading.Lock())
            with lock:  # two tabs asking for the same image wait for one answer
                cached = json.loads(cache.read_text(encoding="utf-8")) if cache.is_file() else None
                if cached and cached.get("version") == ANALYSIS_VERSION and not payload.get("refresh"):
                    self._json(200, cached)
                    return
                if payload.get("cached_only"):
                    self._json(200, {"cached": False})
                    return
                if self._remote() and not take_public_ai_call():
                    self._json(429, {"error": PUBLIC_AI_LIMIT_MESSAGE})
                    return
                portal = payload.get("portal") if isinstance(payload.get("portal"), dict) else {}
                result = analyze_hit_image(folder, hit, portal)
                cache.parent.mkdir(exist_ok=True)
                cache.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
            self._json(200, result)
        except anthropic.AuthenticationError:
            self._json(502, {"error": "AI analysis is not available right now."})
        except anthropic.RateLimitError:
            self._json(429, {"error": "AI analysis is busy. Please try again in a minute."})
        except anthropic.APIStatusError as exc:
            print(f"Claude API error {exc.status_code}: {exc.message}", flush=True)
            self._json(502, {"error": f"AI analysis failed (error {exc.status_code}). Please try again."})
        except anthropic.APIConnectionError:
            self._json(502, {"error": "AI analysis could not be reached. Please try again later."})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _picture_analysis(self) -> None:
        """Claude's analysis of a picture from Picture Detection: same prompt, schema and cache
        rules as the video images (see _hit_analysis)."""
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0 or length > 200_000:
                raise ValueError("Request is empty or too long")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            picture_id = str(payload.get("picture") or "")
            folder = PICTURES / picture_id
            if not SESSION_ID.fullmatch(picture_id) or not (folder / "picture.json").is_file():
                raise ValueError("This picture is no longer saved. Upload it again.")
            meta = json.loads((folder / "picture.json").read_text(encoding="utf-8"))
            if not meta["detections"]:
                raise ValueError("No invasive species were found in this picture, so there is nothing to analyze.")
            hit = {"name": "labeled.jpg", "detections": meta["detections"],
                   "context": "A single roadside picture uploaded to the portal (not a video frame)."}
            cache = folder / "analysis.json"
            lock = ANALYSIS_LOCKS.setdefault(str(cache), threading.Lock())
            with lock:
                cached = json.loads(cache.read_text(encoding="utf-8")) if cache.is_file() else None
                if cached and cached.get("version") == ANALYSIS_VERSION and not payload.get("refresh"):
                    self._json(200, cached)
                    return
                if self._remote() and not take_public_ai_call():
                    self._json(429, {"error": PUBLIC_AI_LIMIT_MESSAGE})
                    return
                portal = payload.get("portal") if isinstance(payload.get("portal"), dict) else {}
                result = analyze_hit_image(folder, hit, portal)
                result["image"] = meta.get("filename", "picture")
                cache.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
            self._json(200, result)
        except anthropic.AuthenticationError:
            self._json(502, {"error": "AI analysis is not available right now."})
        except anthropic.RateLimitError:
            self._json(429, {"error": "AI analysis is busy. Please try again in a minute."})
        except anthropic.APIStatusError as exc:
            print(f"Claude API error {exc.status_code}: {exc.message}", flush=True)
            self._json(502, {"error": f"AI analysis failed (error {exc.status_code}). Please try again."})
        except anthropic.APIConnectionError:
            self._json(502, {"error": "AI analysis could not be reached. Please try again later."})
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _hits(self, query: dict) -> None:
        try:
            payload, _ = self._hits_source(query)
            self._json(200, payload)
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _hits_zip(self, query: dict) -> None:
        """All saved invasive-species frames, plus a CSV of their boxes, as one ZIP."""
        try:
            payload, folder = self._hits_source(query)
            buffer = io.BytesIO()
            rows = io.StringIO()
            writer = csv.writer(rows)
            writer.writerow(["image", "frame", "time_s", "box_no", "species", "confidence", "x1", "y1", "x2", "y2"])
            with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
                for hit in payload["hits"]:
                    image = folder / hit["name"]
                    if image.is_file():
                        archive.write(image, f"images/{hit['name']}")
                    analysis = folder / "analysis" / (hit["name"][:-4] + ".json")
                    if analysis.is_file():
                        archive.write(analysis, f"ai_analysis/{analysis.name}")
                    for d in hit["detections"]:
                        writer.writerow([hit["name"], hit["frame"], hit["time"], d.get("n", ""), d["name"], d["conf"], *d["box"]])
                archive.writestr("detections.csv", "\ufeff" + rows.getvalue())
            body = buffer.getvalue()
            stem = re.sub(r"[^A-Za-z0-9_-]+", "_", Path(payload["video"]).stem)[:60] or "video"
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{stem}_invasive_species_frames.zip"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _detections(self, query: dict) -> None:
        """Boxes for sampled frames in [from, to] (analysis-frame pixels; `size` gives that frame).
        `want` is the frame on screen: if it is not analysed and far from the analyser, jump there."""
        try:
            session = self._session(query.get("session", [""])[0])
            step, frames, fps = session["step"], session["frames"], session["fps"]
            first = max(0, int(query.get("from", ["0"])[0]))
            last = min(frames - 1, int(query.get("to", [str(first)])[0]), first + step * 300)
            want = query.get("want", [None])[0]
            log = session["log"]
            if want is not None and query.get("play", ["0"])[0] == "1":
                # heartbeat from a playing video: analyse from the frame on screen to a bit ahead
                want = max(0, min(frames - 1, int(want)))
                session["window"] = (want - want % step, min(frames - 1, want + int(fps * LOOKAHEAD_S)))
                session["play_seen"] = time.time()
                start_analysis(session)
            items = {}
            index = -(-first // step) * step
            while index <= last:
                found = log.get(index)
                if found is not None:
                    items[str(index)] = [{k: d[k] for k in ("class_id", "name", "conf", "box")} for d in found]
                index += step
            marks = None
            if query.get("marks", ["0"])[0] == "1":
                marks = [[i, max(d, key=lambda x: x["conf"])["class_id"]]
                         for i, d in sorted(log.copy().items()) if d and i < frames]
            occurrences = None
            if marks is not None:
                with session["hits_lock"]:
                    occurrences = sum(len(h["occurrences"]) for h in best_hits(list(session["hits"]), fps))
            self._json(200, {
                "items": items, "step": step, "frames": frames, "fps": fps, "marks": marks,
                "occurrences": occurrences,
                "size": session.get("size"), "analyzing": session.get("completing", False),
                "position": session.get("position", 0), "done": session.get("progress", 0),
                "total": len(range(0, frames, step)), "error": session.get("complete_error", ""),
            })
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _report(self, query: dict) -> None:
        try:
            session_id = query.get("session", [""])[0]
            saved = REPORTS / f"{session_id}.json" if re.fullmatch(r"[0-9a-f]{32}", session_id) else None
            # a saved video not open since a restart shows its saved report; "Label the remaining
            # frames" (POST /api/detect/complete) reopens it through _session -> restore_session
            if session_id not in SESSIONS and saved is not None and saved.is_file():
                report = json.loads(saved.read_text(encoding="utf-8"))
                report["saved_copy"] = True
                session = {"stem": re.sub(r"[^A-Za-z0-9_-]+", "_", Path(report["video"]).stem)[:60] or "video"}
            else:
                session = self._session(session_id)
                report = build_report(session)
            if query.get("format", ["json"])[0] == "csv":
                body = report_csv(report)
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="{session["stem"]}_detections.csv"')
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if not report["completing"] and not report.get("saved_copy"):
                REPORTS.mkdir(exist_ok=True)
                (REPORTS / f"{session['id']}.json").write_text(json.dumps(report), encoding="utf-8")
            self._json(200, report)
        except Exception as exc:
            self._json(400, {"error": str(exc)})

    def _frame(self, query: dict) -> None:
        try:
            session_id = query.get("session", [""])[0]
            index = int(query.get("index", ["0"])[0])
            session = SESSIONS.get(session_id)
            if session is None:
                raise ValueError("Please upload a video first.")
            if index < 0 or index >= session["frames"]:
                raise ValueError("This frame is outside the video.")
            payload = label_frame(session, index)
            self._json(200, payload)
        except Exception as exc:
            self._json(400, {"error": str(exc)})


def portal_fallback(question: str, context: str) -> str:
    words = [word.lower() for word in re.findall(r"[A-Za-z][A-Za-z-]{3,}", question)]
    chunks = [chunk.strip() for chunk in re.split(r"\n+", context) if len(chunk.strip()) > 40]
    scored = []
    for chunk in chunks:
        lowered = chunk.lower()
        score = sum(1 for word in words if word in lowered)
        if score:
            scored.append((score, chunk))
    scored.sort(key=lambda item: item[0], reverse=True)
    picked = []
    for _, chunk in scored:
        if chunk not in picked:
            picked.append(chunk)
        if len(picked) == 4:
            break
    if not picked:
        return "That detail is not in the portal content. Ask about one of the four species, a survey season, the map, or decision support. This is preliminary guidance, not a label, permit, or field confirmation."
    return " ".join(picked)[:1400] + " This is preliminary portal guidance, not a label, permit, or field confirmation."


def main() -> None:
    print("正在加载模型…", flush=True)
    load_model()
    print(f"模型已加载: {WEIGHTS.name} ({DEVICE})", flush=True)
    TRAINING.mkdir(parents=True, exist_ok=True)
    migrate_library()
    discard_unsaved(startup=True)
    threading.Thread(target=cleanup_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"网站已启动: http://{HOST}:{PORT}/" + ("  (需要登录)" if PORTAL_PASSWORD else ""), flush=True)
    print(f"视频检测: http://{HOST}:{PORT}/detect.html", flush=True)
    print(f"Ask AI: {'Claude API (' + CLAUDE_MODEL + ', effort ' + CLAUDE_EFFORT + ')' if CLAUDE else 'local Ollama (' + CHAT_MODEL + ') — no ANTHROPIC_API_KEY'}", flush=True)
    print("关闭这个窗口，或按 Ctrl+C，即可退出", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
