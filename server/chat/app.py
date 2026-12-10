"""The factory's chat server on Modal. Deployed by .github/workflows/pages.yml (`modal deploy app.py`).

Secrets (Modal secret `factory-chat`, written by the workflow from the factory repository's secrets):
CLAUDE_CODE_OAUTH_TOKEN (the owner's Claude subscription, from `claude setup-token`) and OWNER (GitHub login).
The server runs only while the panel's « Agent » tab is in use: it sleeps after 10 minutes without a message.

Secret address (#737): the web endpoint exists only under the secret label `chat-<key>`, the key coming from
FACTORY_CHAT_KEY (secret of the `github-pages` environment, given by the deploy step). Without a valid key the
endpoint is not deployed, so no guessable or old address wakes the server. Any other function of this app goes
outside the `if LABEL` block below. The regular wake-up (#754) is not one: it is its own app (wake.py), deployed by
the same workflow step whether or not this app has a key.
"""
import os

import modal

from label import chat_label

LABEL = chat_label(os.environ.get("FACTORY_CHAT_KEY", ""))

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git", "curl", "ca-certificates", "ripgrep")
    .run_commands(
        "curl -fsSL https://deb.nodesource.com/setup_22.x | bash -",
        "apt-get install -y nodejs",
        # Pinned: the chat relies on --restricted and --permission-mode dontAsk (checked with this version), and a
        # changed line makes Modal rebuild the image instead of keeping an older cached CLI.
        "npm install -g @anthropic-ai/claude-code@2.1.318",
    )
    .pip_install("fastapi[standard]==0.115.12", "httpx==0.28.1")
    .add_local_python_source("core", "service", "label")
)

app = modal.App("factory-chat")
repos = modal.Volume.from_name("factory-chat-repos", create_if_missing=True)


# In a container (not local) the module is imported again without the key: keep the function defined there.
if LABEL or not modal.is_local():

    @app.function(
        image=image,
        secrets=[modal.Secret.from_name("factory-chat")],
        volumes={"/repos": repos},
        timeout=600,
        scaledown_window=600,
        max_containers=1,
    )
    @modal.concurrent(max_inputs=8)
    @modal.asgi_app(label=LABEL)
    def web():
        from service import create_app

        return create_app(
            owner=os.environ["OWNER"],
            model=os.environ.get("CHAT_MODEL", "sonnet"),
            on_repo_change=repos.commit,
        )
