#!/usr/bin/env python3
"""ALFAJR · HR — office camera agent.

Runs on an office PC in the same network as the Imou (Dahua) cameras.
* Reads camera list + settings from Supabase (table hr_camera_devices) with the 'camera' account.
* Grabs RTSP frames with OpenCV, updates last_seen / status, uploads <camera_id>/latest.jpg once a minute.
* Runs YOLOv8n object detection for two classes only: person (0) and cell phone (67).
* Per configured zone it measures continuous episodes and writes hr_camera_events (status 'pending')
  with a factual comment and one event snapshot.

Privacy limits (by design): no face recognition, no identity inference (an employee is linked only
through a zone configured by the admin), no emotion / "laziness" judgement, no video recording,
no penalties - every event waits for an administrator's review.
"""
from __future__ import annotations

import json
import logging
import logging.handlers
import os
import signal
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|stimeout;10000000")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import requests  # noqa: E402

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Asia/Tashkent")
except Exception:  # tzdata missing on Windows -> fixed UTC+5 (Tashkent has no DST)
    TZ = timezone(timedelta(hours=5))

BASE = Path(__file__).resolve().parent
BUCKET = "hr-snapshots"
PERSON, PHONE = 0, 67
TYPE_RU = {"phone": "возможное использование телефона", "absence": "отсутствие в рабочей зоне",
           "presence": "появление в рабочей зоне", "motion": "движение"}

log = logging.getLogger("agent")
STOP = threading.Event()


# ---------------------------------------------------------------- config / logging
def load_config() -> dict:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "config.json"
    if not path.exists():
        sys.exit(f"Не найден {path}. Скопируйте config.example.json в config.json и заполните его.")
    cfg = json.loads(path.read_text(encoding="utf-8"))
    for k in ("supabase_url", "anon_key", "email", "password"):
        if not cfg.get(k) or "YOUR" in str(cfg.get(k)):
            sys.exit(f"В config.json не заполнено поле '{k}'.")
    cfg["supabase_url"] = cfg["supabase_url"].rstrip("/")
    defaults = {"interval_s": 3, "phone_alert_min": 15, "absence_min": 20, "phone_gap_s": 20,
                "presence_confirm_s": 10, "max_episode_min": 60, "latest_every_s": 60, "heartbeat_s": 30,
                "devices_every_s": 30, "conf": 0.35, "model": "yolov8n.pt", "work_hours": None,
                "motion_cooldown_min": 10, "jpeg_quality": 70, "max_width": 1280, "notify_admins": True}
    for k, v in defaults.items():
        cfg.setdefault(k, v)
    return cfg


def setup_logging() -> None:
    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(message)s", "%Y-%m-%d %H:%M:%S")
    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    fh = logging.handlers.RotatingFileHandler(BASE / "agent.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    fh.setFormatter(fmt)
    log.addHandler(sh)
    log.addHandler(fh)
    log.setLevel(logging.INFO)


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def mask(url: str) -> str:
    if "@" in url and "://" in url:
        head, rest = url.split("://", 1)
        cred, host = rest.split("@", 1)
        return f"{head}://{cred.split(':')[0]}:****@{host}"
    return url


# ---------------------------------------------------------------- Supabase (plain REST)
class Supabase:
    def __init__(self, cfg: dict):
        self.url, self.key = cfg["supabase_url"], cfg["anon_key"]
        self.email, self.password = cfg["email"], cfg["password"]
        self.s = requests.Session()
        self.token = self.refresh_token = None
        self.expires_at = 0.0
        self.lock = threading.Lock()

    def _auth(self, payload: dict, grant: str) -> None:
        r = self.s.post(f"{self.url}/auth/v1/token?grant_type={grant}", json=payload,
                        headers={"apikey": self.key}, timeout=20)
        if r.status_code != 200:
            raise RuntimeError(f"Вход не выполнен ({r.status_code}): {r.text[:200]}")
        d = r.json()
        self.token, self.refresh_token = d["access_token"], d.get("refresh_token")
        self.expires_at = time.time() + int(d.get("expires_in", 3600))

    def login(self) -> None:
        self._auth({"email": self.email, "password": self.password}, "password")
        log.info("Вход выполнен: %s", self.email)

    def ensure(self) -> None:
        with self.lock:
            if self.token and time.time() < self.expires_at - 120:
                return
            try:
                if self.refresh_token:
                    self._auth({"refresh_token": self.refresh_token}, "refresh_token")
                    return
            except Exception as e:  # refresh token expired -> full login
                log.warning("Обновление токена не удалось: %s", e)
            self.login()

    def h(self, extra: dict | None = None) -> dict:
        self.ensure()
        h = {"apikey": self.key, "Authorization": f"Bearer {self.token}"}
        h.update(extra or {})
        return h

    def get(self, table: str, params: dict) -> list:
        r = self.s.get(f"{self.url}/rest/v1/{table}", params=params, headers=self.h(), timeout=20)
        r.raise_for_status()
        return r.json()

    def patch(self, table: str, params: dict, body: dict) -> None:
        r = self.s.patch(f"{self.url}/rest/v1/{table}", params=params, json=body,
                         headers=self.h({"Prefer": "return=minimal"}), timeout=20)
        r.raise_for_status()

    def insert(self, table: str, body: dict) -> None:
        r = self.s.post(f"{self.url}/rest/v1/{table}", json=body,
                        headers=self.h({"Prefer": "return=minimal"}), timeout=20)
        r.raise_for_status()

    def rpc(self, fn: str, body: dict) -> None:
        r = self.s.post(f"{self.url}/rest/v1/rpc/{fn}", json=body, headers=self.h(), timeout=20)
        r.raise_for_status()

    def upload(self, path: str, data: bytes, upsert: bool = False) -> None:
        hdr = {"Content-Type": "image/jpeg", "x-upsert": "true" if upsert else "false"}
        r = self.s.post(f"{self.url}/storage/v1/object/{BUCKET}/{path}", data=data, headers=self.h(hdr), timeout=30)
        if r.status_code >= 400:
            raise RuntimeError(f"Загрузка {path} не удалась ({r.status_code}): {r.text[:200]}")


# ---------------------------------------------------------------- RTSP grabber (one thread per camera)
class Grabber(threading.Thread):
    """Continuously reads the stream so the buffer never gets stale; keeps only the newest frame."""

    def __init__(self, cam_id: str, name: str, url: str):
        super().__init__(daemon=True, name=f"grab-{name}")
        self.cam_id, self.cam_name, self.url = cam_id, name, url
        self.frame: np.ndarray | None = None
        self.frame_ts = 0.0
        self.lock = threading.Lock()
        self.stop_ev = threading.Event()

    def run(self) -> None:
        backoff = 5
        while not self.stop_ev.is_set() and not STOP.is_set():
            cap = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG)
            if not cap.isOpened():
                log.warning("[%s] нет соединения с %s, повтор через %d с", self.cam_name, mask(self.url), backoff)
                cap.release()
                self.stop_ev.wait(backoff)
                backoff = min(backoff * 2, 60)
                continue
            log.info("[%s] поток открыт", self.cam_name)
            backoff, fails = 5, 0
            while not self.stop_ev.is_set() and not STOP.is_set():
                ok, frame = cap.read()
                if not ok or frame is None:
                    fails += 1
                    if fails > 25:
                        log.warning("[%s] поток прерван, переподключение", self.cam_name)
                        break
                    time.sleep(0.2)
                    continue
                fails = 0
                with self.lock:
                    self.frame, self.frame_ts = frame, time.time()
            cap.release()
            self.stop_ev.wait(2)

    def latest(self) -> tuple[np.ndarray | None, float]:
        with self.lock:
            return (None if self.frame is None else self.frame.copy()), self.frame_ts

    def stop(self) -> None:
        self.stop_ev.set()




# ---------------------------------------------------------------- screen mode (Imou PC client grid)
class ScreenSource(threading.Thread):
    """Captures the monitor where the Imou PC client shows the camera grid (e.g. 3x3)."""
    _inst = None

    def __init__(self, cfg: dict):
        super().__init__(daemon=True, name="screen")
        sc = cfg.get("screen") or {}
        self.monitor = int(sc.get("monitor", 1))
        self.rows, self.cols = int(sc.get("rows", 3)), int(sc.get("cols", 3))
        self.region = sc.get("region")  # [left, top, width, height] of the grid area, null = whole monitor
        self.margin = int(sc.get("margin", 4))
        self.frame, self.ts, self.lock = None, 0.0, threading.Lock()
        self.interval = max(0.5, float(cfg.get("interval_s", 3)) * 0.8)

    @classmethod
    def get(cls, cfg: dict) -> "ScreenSource":
        if cls._inst is None:
            cls._inst = ScreenSource(cfg)
            cls._inst.start()
        return cls._inst

    def grab_once(self):
        import mss
        with mss.mss() as m:
            mon = m.monitors[min(self.monitor, len(m.monitors) - 1)]
            if self.region:
                l, t, w, h = self.region
                mon = {"left": mon["left"] + int(l), "top": mon["top"] + int(t), "width": int(w), "height": int(h)}
            img = np.array(m.grab(mon))[:, :, :3]
            return np.ascontiguousarray(img)

    def run(self) -> None:
        while not STOP.is_set():
            try:
                f = self.grab_once()
                with self.lock:
                    self.frame, self.ts = f, time.time()
            except Exception as e:
                log.warning("Снимок экрана не удался: %s", e)
            STOP.wait(self.interval)

    def tile(self, n: int):
        with self.lock:
            f, ts = self.frame, self.ts
        if f is None:
            return None, 0.0
        H, W = f.shape[:2]
        n = max(1, n) - 1
        r, c = n // self.cols, n % self.cols
        if r >= self.rows:
            return None, 0.0
        th, tw, m = H // self.rows, W // self.cols, self.margin
        crop = f[r * th + m:(r + 1) * th - m, c * tw + m:(c + 1) * tw - m]
        return crop.copy(), ts


class TileGrabber:
    """Same interface as Grabber, but reads tile N of the screen grid ('screen:N')."""

    def __init__(self, cam_id: str, name: str, url: str, cfg: dict):
        self.cam_id, self.cam_name, self.url = cam_id, name, url
        self.n = int(url.split(":", 1)[1] or 1)
        self.src = ScreenSource.get(cfg)

    def start(self) -> None:
        log.info("[%s] режим экрана: плитка %d", self.cam_name, self.n)

    def latest(self):
        return self.src.tile(self.n)

    def stop(self) -> None:
        pass


def make_grabber(cam_id: str, name: str, url: str, cfg: dict):
    if str(url).strip().lower().startswith("screen:"):
        return TileGrabber(cam_id, name, url.strip().lower(), cfg)
    return Grabber(cam_id, name, url)


def calibrate(cfg: dict) -> None:
    """Saves calib.jpg: screen with grid lines and tile numbers, to check the layout."""
    src = ScreenSource(cfg)
    f = src.grab_once()
    H, W = f.shape[:2]
    for r in range(src.rows):
        for c in range(src.cols):
            x, y = c * W // src.cols, r * H // src.rows
            cv2.rectangle(f, (x + src.margin, y + src.margin), (x + W // src.cols - src.margin, y + H // src.rows - src.margin), (0, 200, 255), 3)
            cv2.putText(f, f"screen:{r * src.cols + c + 1}", (x + 20, y + 50), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 200, 255), 3)
    cv2.imwrite(str(Path(__file__).with_name("calib.jpg")), f)
    print("Сохранено calib.jpg — откройте и проверьте, что каждая камера попала в свою рамку.")


# ---------------------------------------------------------------- episode tracking
@dataclass
class Episode:
    start: float | None = None
    last_true: float = 0.0
    snapshot: np.ndarray | None = None  # frame captured when the threshold is reached
    emitted_partial: bool = False


@dataclass
class CamState:
    grabber: Grabber
    last_heartbeat: float = 0.0
    last_latest: float = 0.0
    online: bool = False
    episodes: dict = field(default_factory=dict)  # (zone_name, kind) -> Episode
    presence_day: dict = field(default_factory=dict)  # zone_name -> date of first presence event
    prev_gray: np.ndarray | None = None
    last_motion_event: float = 0.0


def encode_jpeg(frame: np.ndarray, cfg: dict) -> bytes:
    h, w = frame.shape[:2]
    if w > cfg["max_width"]:
        frame = cv2.resize(frame, (cfg["max_width"], int(h * cfg["max_width"] / w)))
    ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), int(cfg["jpeg_quality"])])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return buf.tobytes()


def overlap(a: tuple, b: tuple) -> float:
    """Intersection area of boxes a and b (x1,y1,x2,y2) divided by area of a."""
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    area = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
    return ix * iy / area


def zone_box(z: dict, w: int, h: int) -> tuple:
    x, y = float(z.get("x", 0)) / 100 * w, float(z.get("y", 0)) / 100 * h
    return (x, y, x + float(z.get("w", 100)) / 100 * w, y + float(z.get("h", 100)) / 100 * h)


def fmt_dur(sec: float) -> str:
    m = int(round(sec / 60))
    if m < 1:
        return f"{int(sec)} сек"
    return f"{m // 60} ч {m % 60} мин" if m >= 60 else f"{m} мин"


# ---------------------------------------------------------------- agent
class Agent:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.sb = Supabase(cfg)
        self.devices: dict[str, dict] = {}
        self.states: dict[str, CamState] = {}
        self.last_devices = 0.0
        self.office: dict | None = None
        self.pending: list[tuple[dict, bytes | None]] = []  # events to retry after network errors
        from ultralytics import YOLO  # heavy import after config validation
        log.info("Загрузка модели %s …", cfg["model"])
        self.model = YOLO(cfg["model"])

    # ---- settings
    def refresh_devices(self) -> None:
        rows = self.sb.get("hr_camera_devices", {"select": "*", "order": "slot.asc"})
        wanted = {r["id"]: r for r in rows if r.get("status") != "disabled" and r.get("stream_url")}
        for cid in list(self.states):
            st = self.states[cid]
            r = wanted.get(cid)
            if r is None or r["stream_url"] != st.grabber.url:
                log.info("[%s] камера отключена или изменён адрес — остановка потока", st.grabber.cam_name)
                st.grabber.stop()
                del self.states[cid]
        for cid, r in wanted.items():
            if cid not in self.states:
                g = make_grabber(cid, r["name"], r["stream_url"], self.cfg)
                g.start()
                self.states[cid] = CamState(grabber=g)
                log.info("[%s] добавлена (зоны: %d, события: %s)", r["name"], len(r.get("zones") or []), ",".join(r.get("allowed_events") or []))
        self.devices = wanted
        if self.office is None:
            try:
                offs = self.sb.get("hr_office_locations", {"select": "work_days,start_time,end_time", "limit": "1"})
                self.office = offs[0] if offs else {}
            except Exception as e:
                log.warning("Не удалось прочитать рабочие часы офиса: %s", e)
                self.office = {}

    def work_now(self) -> bool:
        wh = self.cfg.get("work_hours") or {}
        o = self.office or {}
        start = str(wh.get("start") or o.get("start_time") or "09:00")[:5]
        end = str(wh.get("end") or o.get("end_time") or "18:00")[:5]
        days = wh.get("days") or o.get("work_days") or [1, 2, 3, 4, 5, 6]
        t = datetime.now(TZ)
        return t.isoweekday() in days and start <= t.strftime("%H:%M") < end

    # ---- events
    def emit(self, cam: dict, kind: str, start: float, duration: float | None, zone: dict | None,
             frame: np.ndarray | None, comment: str) -> None:
        if kind not in (cam.get("allowed_events") or []):
            return
        ev_id = str(uuid.uuid4())
        snap_path = f"{cam['id']}/{ev_id}.jpg" if frame is not None else None
        body = {"id": ev_id, "camera_id": cam["id"], "type": kind, "started_at": iso(start),
                "duration_s": int(duration) if duration is not None else None,
                "zone": (zone or {}).get("name") or None, "employee_id": (zone or {}).get("employee_id") or None,
                "snapshot_path": snap_path, "ai_comment": comment, "status": "pending"}
        data = encode_jpeg(frame, self.cfg) if frame is not None else None
        self.pending.append((body, data))
        log.info("[%s] СОБЫТИЕ %s: %s", cam["name"], kind, comment)

    def flush(self) -> None:
        keep = []
        for body, data in self.pending:
            try:
                if data is not None:
                    try:
                        self.sb.upload(body["snapshot_path"], data)
                    except RuntimeError as e:
                        if "409" not in str(e) and "Duplicate" not in str(e):
                            raise
                self.sb.insert("hr_camera_events", body)
                if self.cfg["notify_admins"]:
                    cam = self.devices.get(body["camera_id"], {})
                    try:
                        self.sb.rpc("hr_notify_admins", {"cat": "camera", "ttl": f"{cam.get('name', 'Камера')}: {TYPE_RU.get(body['type'], body['type'])}",
                                                         "bdy": body["ai_comment"] + " Требует проверки.", "lnk": f"#/cameras/{body['camera_id']}"})
                    except Exception as e:
                        log.warning("Уведомление не отправлено: %s", e)
            except requests.HTTPError as e:
                code = e.response.status_code if e.response is not None else 0
                if code in (400, 403, 404, 409, 422):
                    log.error("Событие отклонено сервером (%s): %s", code, e.response.text[:200] if e.response is not None else e)
                    continue
                keep.append((body, data))
            except Exception as e:
                log.warning("Событие не отправлено, повтор позже: %s", e)
                keep.append((body, data))
        self.pending = keep[-200:]

    # ---- per-camera processing
    def heartbeat(self, cam: dict, st: CamState, online: bool) -> None:
        t = time.time()
        if online == st.online and t - st.last_heartbeat < self.cfg["heartbeat_s"]:
            return
        body = {"status": "online" if online else "offline"}
        if online:
            body["last_seen"] = now_utc().isoformat()
        try:
            self.sb.patch("hr_camera_devices", {"id": f"eq.{cam['id']}", "status": "neq.disabled"}, body)
            if online != st.online:
                log.info("[%s] статус: %s", cam["name"], body["status"])
            st.online, st.last_heartbeat = online, t
        except Exception as e:
            log.warning("[%s] не удалось обновить статус: %s", cam["name"], e)

    def track(self, st: CamState, key: tuple, active: bool, t: float, frame: np.ndarray, gap: float,
              threshold: float, on_emit) -> None:
        ep: Episode = st.episodes.setdefault(key, Episode())
        max_s = self.cfg["max_episode_min"] * 60
        if active:
            if ep.start is None:
                ep.start = t
            ep.last_true = t
            length = t - ep.start
            if ep.snapshot is None and length >= threshold:
                ep.snapshot = frame
            if length >= max_s:  # very long episode: report it and start a new one
                on_emit(ep.start, length, ep.snapshot)
                st.episodes[key] = Episode(start=t, last_true=t)
        elif ep.start is not None and t - ep.last_true > gap:
            length = ep.last_true - ep.start
            if length >= threshold:
                on_emit(ep.start, length, ep.snapshot if ep.snapshot is not None else frame)
            st.episodes[key] = Episode()

    def process(self, cam: dict, st: CamState, frame: np.ndarray, work: bool) -> None:
        t = time.time()
        h, w = frame.shape[:2]
        allowed = set(cam.get("allowed_events") or [])
        zones = [z for z in (cam.get("zones") or []) if float(z.get("w", 0)) > 0 and float(z.get("h", 0)) > 0]
        if not zones:
            zones = [{"name": "Весь кадр", "employee_id": None, "x": 0, "y": 0, "w": 100, "h": 100}]

        # motion: simple frame difference, reported only outside working hours (security), no detection of people
        if "motion" in allowed:
            small = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, (320, int(320 * h / w))), cv2.COLOR_BGR2GRAY), (21, 21), 0)
            if st.prev_gray is not None and st.prev_gray.shape == small.shape and not work:
                diff = cv2.threshold(cv2.absdiff(st.prev_gray, small), 25, 255, cv2.THRESH_BINARY)[1]
                sh, sw = small.shape
                for z in zones:
                    x1, y1, x2, y2 = (int(v) for v in zone_box(z, sw, sh))
                    roi = diff[y1:y2, x1:x2]
                    if roi.size and (roi > 0).mean() > 0.02 and t - st.last_motion_event > self.cfg["motion_cooldown_min"] * 60:
                        st.last_motion_event = t
                        self.emit(cam, "motion", t, None, z, frame, f'В зоне "{z["name"]}" обнаружено движение вне рабочего времени.')
                        break
            st.prev_gray = small

        needs_ai = work and bool(allowed & {"phone", "absence", "presence"})
        if not needs_ai:
            return
        res = self.model.predict(frame, classes=[PERSON, PHONE], conf=float(self.cfg["conf"]), verbose=False)[0]
        persons, phones = [], []
        for b in res.boxes:
            box = tuple(float(v) for v in b.xyxy[0].tolist())
            (persons if int(b.cls[0]) == PERSON else phones).append(box)

        for z in zones:
            zb = zone_box(z, w, h)
            zname = z.get("name") or "Зона"
            in_zone = [p for p in persons if overlap(p, zb) >= 0.3]
            present = bool(in_zone)
            # phone overlapping a person box whose body is inside the zone ("phone in hand / near person")
            phone_on = any(overlap(ph, zb) >= 0.5 and any(overlap(ph, p) >= 0.5 for p in in_zone) for ph in phones)

            if "phone" in allowed:
                self.track(st, (zname, "phone"), phone_on, t, frame, self.cfg["phone_gap_s"], self.cfg["phone_alert_min"] * 60,
                           lambda s, d, f, z=z, zname=zname: self.emit(cam, "phone", s, d, z, f,
                               f'В зоне "{zname}" обнаружен телефон в руке или рядом с человеком, длительность {fmt_dur(d)}. Факт требует проверки администратором.'))
            if "absence" in allowed:
                self.track(st, (zname, "absence"), not present, t, frame, self.cfg["presence_confirm_s"], self.cfg["absence_min"] * 60,
                           lambda s, d, f, z=z, zname=zname: self.emit(cam, "absence", s, d, z, f,
                               f'В рабочей зоне "{zname}" человек не обнаружен в течение {fmt_dur(d)} (рабочее время). Причина может быть уважительной.'))
            if "presence" in allowed and present:
                today = datetime.now(TZ).date().isoformat()
                if st.presence_day.get(zname) != today:
                    st.presence_day[zname] = today
                    self.emit(cam, "presence", t, None, z, None,
                              f'В рабочей зоне "{zname}" впервые за день обнаружен человек в {datetime.now(TZ).strftime("%H:%M")}.')

    def close_episodes(self, st: CamState, cam: dict) -> None:
        """At the end of working hours finish open episodes so durations are reported."""
        for (zname, kind), ep in list(st.episodes.items()):
            if ep.start is None:
                continue
            length = ep.last_true - ep.start
            thr = (self.cfg["phone_alert_min"] if kind == "phone" else self.cfg["absence_min"]) * 60
            if length >= thr:
                z = next((z for z in cam.get("zones") or [] if z.get("name") == zname), {"name": zname})
                if kind == "phone":
                    c = f'В зоне "{zname}" обнаружен телефон в руке или рядом с человеком, длительность {fmt_dur(length)}. Факт требует проверки администратором.'
                else:
                    c = f'В рабочей зоне "{zname}" человек не обнаружен в течение {fmt_dur(length)} (до конца рабочего времени). Причина может быть уважительной.'
                self.emit(cam, kind, ep.start, length, z, ep.snapshot, c)
            st.episodes[(zname, kind)] = Episode()

    # ---- main loop
    def run(self) -> None:
        self.sb.login()
        was_work = None
        while not STOP.is_set():
            loop_start = time.time()
            try:
                if loop_start - self.last_devices > self.cfg["devices_every_s"]:
                    self.refresh_devices()
                    self.last_devices = loop_start
                    if not self.devices:
                        log.info("Нет включённых камер с RTSP-адресом. Добавьте камеры в приложении (раздел «Камеры»).")
                work = self.work_now()
                for cid, st in list(self.states.items()):
                    cam = self.devices.get(cid)
                    if not cam:
                        continue
                    frame, ts = st.grabber.latest()
                    fresh = frame is not None and loop_start - ts < 15
                    self.heartbeat(cam, st, fresh)
                    if not fresh:
                        continue
                    if loop_start - st.last_latest >= self.cfg["latest_every_s"]:
                        try:
                            self.sb.upload(f"{cid}/latest.jpg", encode_jpeg(frame, self.cfg), upsert=True)
                            st.last_latest = loop_start
                        except Exception as e:
                            st.last_latest = loop_start  # do not hammer storage; retry next minute
                            log.warning("[%s] latest.jpg не загружен: %s", cam["name"], e)
                    if was_work and not work:
                        self.close_episodes(st, cam)
                    try:
                        self.process(cam, st, frame, work)
                    except Exception as e:
                        log.exception("[%s] ошибка анализа: %s", cam["name"], e)
                was_work = work
                self.flush()
            except requests.RequestException as e:
                log.warning("Сеть/Supabase недоступны: %s", e)
            except Exception as e:
                log.exception("Ошибка цикла: %s", e)
            STOP.wait(max(0.2, float(self.cfg["interval_s"]) - (time.time() - loop_start)))
        log.info("Остановка…")
        for st in self.states.values():
            st.grabber.stop()
        try:
            self.flush()
        except Exception:
            pass


def main() -> None:
    if "--calibrate" in sys.argv:
        raw = json.loads(Path(__file__).with_name("config.json").read_text(encoding="utf-8"))
        calibrate({"interval_s": 3, **raw})
        return
    setup_logging()
    cfg = load_config()
    signal.signal(signal.SIGINT, lambda *_: STOP.set())
    signal.signal(signal.SIGTERM, lambda *_: STOP.set())
    log.info("ALFAJR camera agent: интервал %ss, телефон ≥ %s мин, отсутствие ≥ %s мин",
             cfg["interval_s"], cfg["phone_alert_min"], cfg["absence_min"])
    agent = Agent(cfg)
    while not STOP.is_set():
        try:
            agent.run()
        except RuntimeError as e:
            log.error("%s — повтор через 30 с", e)
            STOP.wait(30)
        except requests.RequestException as e:
            log.error("Нет связи с Supabase: %s — повтор через 30 с", e)
            STOP.wait(30)


if __name__ == "__main__":
    main()
