"""The factory's regular wake-up on Modal. Deployed by .github/workflows/pages.yml (`modal deploy wake.py`).

A separate app from the chat server: its key (Modal secret `factory-wake`: FACTORY_WAKE_TOKEN, a GitHub key limited to
« Actions : Read and write » on the factory, and FACTORY_REPO) is attached to this function only, never to the chat
agent. Every 5 minutes it dispatches .github/workflows/wake.yml. See docs/cle-de-reveil.md.
"""
import os

import modal

image = modal.Image.debian_slim(python_version="3.12").add_local_python_source("wake_core")

app = modal.App("factory-wake")


@app.function(
    image=image,
    schedule=modal.Period(minutes=5),
    secrets=[modal.Secret.from_name("factory-wake")],
    timeout=30,
)
def tick():
    from wake_core import wake

    print(f"wake: {wake(os.environ.get('FACTORY_WAKE_TOKEN', ''), os.environ['FACTORY_REPO'])}")
