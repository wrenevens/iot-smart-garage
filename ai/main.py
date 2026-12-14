"""Dịch vụ nội bộ của Node-RED. Không trả email hoặc khóa về Dashboard."""
import json
import os
import re
import secrets
import smtplib
import ssl
import threading
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from statistics import mean
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Depends
from pydantic import BaseModel, Field, FiniteFloat

from .predict import predict

load_dotenv(Path(__file__).resolve().parents[1] / "node-red" / ".env")
app = FastAPI(title="Garage 19")
VN = timezone(timedelta(hours=7))
DEVICE = os.getenv("GARAGE_DEVICE_ID", "")
LOCK = threading.Lock()


class History(BaseModel):
    history: list[FiniteFloat] = Field(min_length=12, max_length=12)


class Measurement(BaseModel):
    temp: FiniteFloat = Field(ge=0, le=50)
    hum: FiniteFloat = Field(ge=0, le=100)


@app.post("/predict")
def forecast(body: History):
    return {"predictions": predict(body.history)}


def internal(x_garage_token: str = Header(default="")):
    token = os.getenv("GARAGE_SERVICE_TOKEN")
    if not token or not secrets.compare_digest(token, x_garage_token):
        raise HTTPException(403, "Yêu cầu nội bộ không hợp lệ")


def api(path, params=None, row=None):
    root = os.environ["SUPABASE_URL"].rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9]+[.]supabase[.]co", root):
        raise ValueError("SUPABASE_URL")
    headers = {"apikey": os.environ["SUPABASE_SECRET_KEY"], "Content-Type": "application/json"}
    if row is not None:
        headers["Prefer"] = "return=representation"
    url = root + path + ("?" + urlencode(params) if params else "")
    req = Request(url, headers=headers, data=json.dumps(row).encode() if row is not None else None)
    with urlopen(req, timeout=8) as response:
        return json.load(response)


def insert(table, row):
    return api("/rest/v1/" + table, row=row)[0]["id"]


def read_day(start, end):
    rows = []
    while True:
        batch = api("/rest/v1/env_logs", [
            ("select", "temp,hum"), ("order", "created_at.asc,id.asc"),
            ("device_id", "eq." + DEVICE), ("created_at", "gte." + start.isoformat()),
            ("created_at", "lt." + end.isoformat()), ("offset", len(rows)), ("limit", 500),
        ])
        if not batch:
            return rows
        rows.extend(batch)


def registered():
    emails = set()
    page = 1
    while True:
        users = api("/auth/v1/admin/users", {"page": page, "per_page": 100})["users"]
        for user in users:
            if user.get("email") and user.get("email_confirmed_at") and not user.get("deleted_at"):
                ban = user.get("banned_until")
                if not ban or datetime.fromisoformat(ban) <= datetime.now(VN):
                    emails.add(user["email"].strip().lower())
        if len(users) < 100:
            return sorted(emails)
        page += 1


def summarize(rows):
    if not rows:
        return "Chưa có số đo trong ngày."
    temps = [float(r["temp"]) for r in rows]
    humidity = mean(float(r["hum"]) for r in rows)
    return (f"{len(rows)} mẫu · thấp nhất {min(temps):.1f} °C · cao nhất {max(temps):.1f} °C"
            f" · trung bình {mean(temps):.1f} °C · độ ẩm TB {humidity:.1f}%"
            f" · {sum(t > 38 for t in temps)} mẫu vượt 38 °C")


def stamp(sent):
    return {"status": "sent" if sent else "failed",
            "sent_at": datetime.now(VN).isoformat() if sent else None}


ERRORS = (OSError, KeyError, ValueError, TypeError, IndexError)
hot = False


def notify(temp):
    topic = os.getenv("NTFY_TOPIC", "")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", topic):
        return False
    req = Request("https://ntfy.sh/" + topic,
                  data=f"Hầm xe {temp:.1f} °C, vượt ngưỡng 38 °C.".encode(),
                  headers={"Priority": "urgent", "Title": "Canh bao nhiet do ham xe"})
    with urlopen(req, timeout=6) as res:
        return 200 <= res.status < 300


@app.post("/environment", dependencies=[Depends(internal)])
def environment(body: Measurement):
    global hot
    with LOCK:
        result = {"stored": False}
        try:
            log_id = insert("env_logs", {"device_id": DEVICE, "temp": body.temp, "hum": body.hum})
            result["stored"] = True
        except ERRORS:
            log_id = None
        if body.temp <= 38:
            hot = False
        elif not hot:
            try:
                hot = notify(body.temp)
            except ERRORS:
                hot = False
            text = "Hầm xe vượt 38 °C" if hot else "Chưa gửi được ntfy"
            result["alert"] = {"temp": body.temp, "text": text, "sent": hot}
            if log_id is not None:
                try:
                    insert("alert_logs", {"env_log_id": log_id, "threshold_c": 38,
                                          "message": text, **stamp(hot)})
                except ERRORS:
                    result["log_error"] = True
        return result


def send_mail(recipient, subject, summary):
    mail = EmailMessage()
    sender = os.environ["GMAIL_USER"]
    mail["From"], mail["To"], mail["Subject"] = sender, recipient, subject
    mail.set_content(summary)
    body = "".join(f"<tr><td>{part}</td></tr>" for part in summary.split(" · "))
    mail.add_alternative(f"<h2>{subject}</h2><table border='1' cellpadding='8'>{body}</table>", subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=12, context=ssl.create_default_context()) as smtp:
        smtp.login(sender, os.environ["GMAIL_APP_PASSWORD"].replace(" ", ""))
        smtp.send_message(mail)


@app.post("/daily-report", dependencies=[Depends(internal)])
def daily_report():
    if not os.getenv("GMAIL_USER") or not os.getenv("GMAIL_APP_PASSWORD"):
        raise HTTPException(503, "Thiếu cấu hình Gmail")
    now = datetime.now(VN)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    day = now.strftime("%d/%m/%Y")
    subject = f"Bãi xe · Báo cáo {day} đến {now:%H:%M} (UTC+7)"
    try:
        recipients = registered()
        if not recipients:
            raise HTTPException(409, "Chưa có email xác nhận")
        summary = summarize(read_day(start, now))
        report = insert("daily_reports", {"device_id": DEVICE, "period_start": start.isoformat(),
                                          "period_end": now.isoformat()})
    except ERRORS:
        raise HTTPException(502, "Không đọc được dữ liệu hoặc tạo báo cáo") from None
    sent = 0
    errors = 0
    for address in recipients:
        try:
            send_mail(address, subject, summary)
            success = True
            sent += 1
        except ERRORS + (smtplib.SMTPException,):
            success = False
        try:
            insert("email_logs", {"report_id": report, "recipient_email": address, "subject": subject,
                                  **stamp(success)})
        except ERRORS:
            errors += 1
    return {"sent": sent == len(recipients), "day": day, "log_error": bool(errors),
            "text": f"Gửi {sent}/{len(recipients)} · {summary}"}
