"""The chat server's secret label (#737). Standard library only: app.py imports it on the deploying machine.

The address Modal gives the endpoint is built from this label, so it holds the secret key: without a valid key
(32 lowercase hex characters) there is no label, and the endpoint is not deployed at all.
"""
import re


def chat_label(key: str) -> str | None:
    """`chat-<key>` for a valid key, else None."""
    return "chat-" + key if re.fullmatch(r"[0-9a-f]{32}", key) else None
