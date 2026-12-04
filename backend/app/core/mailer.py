"""Small SMTP adapter. It never logs recipient addresses, tokens, or provider responses."""
import asyncio
import smtplib
import logging
from email.message import EmailMessage

from app.core.config import Settings

logger = logging.getLogger(__name__)


def _send(settings: Settings, recipient: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"] = settings.smtp_from_email
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as client:
        client.ehlo()
        if settings.smtp_starttls:
            client.starttls()
            client.ehlo()
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password)
        client.send_message(msg)


async def send(settings: Settings, recipient: str, subject: str, body: str) -> bool:
    if not settings.smtp_host.strip() or not settings.smtp_from_email.strip():
        return False
    try:
        await asyncio.to_thread(_send, settings, recipient, subject, body)
        return True
    except smtplib.SMTPDataError as exc:
        print("SMTP rejection:", exc.smtp_error.decode(errors="replace"))
        logger.error("Email delivery failed (SMTPDataError; code=%s)", exc.smtp_code)
        return False
    except Exception as exc:
        logger.error("Email delivery failed (%s)", type(exc).__name__)
        return False
