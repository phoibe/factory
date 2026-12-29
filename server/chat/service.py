"""The chat server's web API (FastAPI). Run by app.py on Modal; runnable locally for tests.

POST /chat        {repo, conversation: id|null, message, images: [paths]}  ->  NDJSON stream of events
GET  /health      called once after each deployment (health.mjs) to check that the server answers
A local server (create_app(..., key_prefix=True)) also answers under /<key>/…, as its template http://localhost:<port>/{key} asks.

The caller proves who it is with a read-only GitHub token (the panel's second token): only the factory's owner,
only on his own repositories. The server never writes to GitHub: the panel saves the conversation and creates the
issues the agent proposes with the owner's full token, which never leaves the browser. A token that can write is
refused, so a leak of what the server receives can change nothing.
"""
import asyncio
import base64
import json
import os
import random
import re
import shutil
import signal
import tempfile
import string
import time
from datetime import datetime, timezone

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

from core import (
    BRANCH, CID_RE, SYSTEM, build_prompt, check_access, events_from_line, extract_issues, new_conversation, title_from,
    visible_text,
)

ATTACHMENTS = "factory-attachments"
FETCH_EVERY = 30  # seconds: a project copy fresher than this is not fetched again
MAX_IMAGES = 4
MAX_OPEN_REQUESTS = 200  # the panel sends the open requests of the board (issue #506)
MAX_MESSAGE = 20000  # characters
CLAUDE_TIMEOUT = 180  # seconds for one answer
GIT_TIMEOUT = 60  # seconds for one update of the project's copy: a stalled GitHub must not hold the project's lock
CLONE_TIMEOUT = 180  # the first copy of a big project takes longer
IMAGE_RE = re.compile(r"attachments/chat/[\w-]+\.(?:png|jpe?g|gif|webp)", re.ASCII)  # same rule as the panel
# Writes with an empty body: GitHub refuses a read-only token (403/404) before reading the body, and answers a token that
# can write with a 422 (invalid body), so nothing is ever written. A path is under /repos/{repo}/ unless it starts with
# « / ». Exactly the panel's list (panel/chat.mjs, compared by test/panel-read-token.test.mjs): one entry per line.
# Never a write that acts with an empty body (POST pages/builds really starts a build). Dependabot and Codespaces
# secrets are not probed: their encrypted_value is optional, so an empty body could create an empty secret.
WRITE_PROBES = (
    ("PUT", "contents/.factory-write-probe"),  # files
    ("POST", "labels"),  # requests (Issues). Never POST issues: GitHub checks its body first, 422 to a read-only token
    ("POST", "pulls"),  # pull requests
    ("PUT", "actions/oidc/customization/sub"),  # Actions (use_default missing)
    ("POST", "keys"),  # Administration: deploy keys
    ("PUT", "actions/secrets/FACTORY_WRITE_PROBE"),  # Secrets (encrypted_value and key_id missing)
    ("POST", "actions/variables"),  # Variables
    ("POST", "environments/github-pages/variables"),  # Environments (a 404 without that environment: not writable)
    ("POST", "hooks"),  # Webhooks
    ("POST", "pages/deployments"),  # Pages
    ("POST", "deployments"),  # Deployments (ref missing)
    ("POST", "statuses/{sha}"),  # Commit statuses (state missing), on the default branch's last commit
    ("POST", "/user/keys"),  # the account's SSH keys
)
# A commit to probe statuses on when none can be read, mostly a token that cannot see the project (404): any 40-hex id
# does, GitHub refuses the token or the empty body first.
NO_SHA = "0" * 40
FINE_GRAINED = "github_pat_"
CLASSIC = "Ce type de jeton n'est pas accepté : créez-en un avec le bouton ci-dessus."


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


async def tail_of(stream, keep=4096):
    """Reads a stream to its end and keeps only its last bytes: a pipe nobody reads stalls the process writing to it."""
    tail = b""
    while chunk := await stream.read(65536):
        tail = (tail + chunk)[-keep:]
    return tail


def new_id():
    return time.strftime("%Y%m%d-%H%M%S", time.gmtime()) + "-" + "".join(random.choices(string.ascii_lowercase + string.digits, k=5))


def busy(r):
    """GitHub is unavailable or limiting this token."""
    limited = r.status_code == 403 and (r.headers.get("x-ratelimit-remaining") == "0" or "retry-after" in r.headers
                                         or "rate limit" in message(r).lower())  # a secondary limit may send no header
    return r.status_code >= 500 or r.status_code == 429 or limited


def message(r):
    """The `message` of GitHub's JSON answer, or ""."""
    try:
        body = r.json()
    except ValueError:
        return ""
    return str(body.get("message") or "") if isinstance(body, dict) else ""


class GitHub:
    def __init__(self, token, repo, api, transport=None):
        self.repo = repo
        self.client = httpx.AsyncClient(base_url=api, timeout=30, transport=transport, headers={
            "authorization": f"Bearer {token}", "accept": "application/vnd.github+json", "user-agent": "factory-chat"})

    async def close(self):
        await self.client.aclose()

    async def get(self, path, raw=False, **params):
        headers = {"accept": "application/vnd.github.raw"} if raw else {}
        r = await self.client.get(path.replace("{repo}", self.repo), params=params, headers=headers)
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.content if raw else r.json()

    async def head(self):
        """The default branch's last commit, for the commit-status probe (a read the read token may do)."""
        r = await self.client.get(f"/repos/{self.repo}/commits/HEAD", headers={"accept": "application/vnd.github.sha"})
        if busy(r):
            raise httpx.TransportError("github")
        sha = r.text.strip() if r.status_code == 200 else ""
        return sha if re.fullmatch(r"[0-9a-f]{40}", sha) else NO_SHA

    async def probe(self, method, path):
        if "{sha}" in path:  # needs the commit first; the other probes do not wait for it
            path = path.replace("{sha}", await self.head())
        return await self.client.request(method, path if path.startswith("/") else f"/repos/{self.repo}/{path}", json={})

    async def can_write(self):
        """True when the token may change the project (files, requests, settings, automated tasks...) or the account's keys."""
        answers = await asyncio.gather(*(self.probe(m, p) for m, p in WRITE_PROBES))
        if any(busy(r) for r in answers):  # a rate limit is a 403 too: never read it as « cannot write »
            raise httpx.TransportError("github")
        # Only an answer past GitHub's permission check proves a right: done (2xx), or the empty body refused (422, or
        # 400 on a few routes). Same rule as the panel's probeSaysWritable.
        return any(200 <= r.status_code < 300 or r.status_code in (400, 422) for r in answers)

    async def read_json(self, path, default):
        meta = await self.get(f"/repos/{{repo}}/contents/{path}", ref=BRANCH)
        if not meta:
            return default, None
        if meta.get("content"):
            return json.loads(base64.b64decode(meta["content"]).decode()), meta["sha"]
        # Over 1 MB the contents API sends no content: ask for the raw file instead.
        raw = await self.get(f"/repos/{{repo}}/contents/{path}", raw=True, ref=BRANCH)
        return json.loads(raw.decode()), meta["sha"]


KEY_PREFIX_RE = re.compile(r"/[0-9a-f]{32}(/.*)", re.ASCII | re.DOTALL)


class KeyPrefix:
    """Issue #737: the panel sends to `<template with the key>/chat`. On Modal the key is in the host name; a local
    server's template is http://localhost:<port>/{key}, so it drops one leading /<32 lowercase hex> from the path."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        m = KEY_PREFIX_RE.fullmatch(scope.get("path", "")) if scope["type"] == "http" else None
        if m:
            scope = {**scope, "path": m.group(1), "raw_path": m.group(1).encode()}
        await self.app(scope, receive, send)


def create_app(owner, github_api="https://api.github.com", claude_bin="claude", repos_dir="/repos", model="sonnet",
               origins=None, on_repo_change=None, git_url="https://github.com/{repo}.git", transport=None, git_bin="git",
               git_timeout=GIT_TIMEOUT, clone_timeout=CLONE_TIMEOUT, key_prefix=False):
    app = FastAPI()
    if key_prefix:  # a local server only: on Modal the key is in the host name
        app.add_middleware(KeyPrefix)
    app.add_middleware(CORSMiddleware, allow_origins=origins or [f"https://{owner.lower()}.github.io"],
                       allow_methods=["GET", "POST"], allow_headers=["authorization", "content-type"])
    fetched = {}
    locks = {}
    readers = {}  # answers reading each project's copy: it is not reset under them

    @app.get("/health")
    async def health():
        return {"ok": True}

    def claude_env():
        """Only what claude needs: the server's other secrets never reach the agent."""
        keep = ("PATH", "HOME", "CLAUDE_CODE_OAUTH_TOKEN", "LANG")
        return {k: os.environ[k] for k in keep if k in os.environ}

    async def run(*args, cwd=None, limit=None):
        # Its own process group: git hands the download to a child (git-remote-https), which must stop with it.
        proc = await asyncio.create_subprocess_exec(*args, cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                                                    start_new_session=True)
        try:
            out, err = await asyncio.wait_for(proc.communicate(), limit or git_timeout)
        except asyncio.TimeoutError:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await proc.wait()
            raise RuntimeError("GitHub ne répond pas, réessayez dans un instant.") from None
        if proc.returncode:
            raise RuntimeError(err.decode(errors="replace")[-500:])
        return out.decode()

    async def links_kept(path):
        """True when the copy writes the project's links as small files naming their target (issue #873): the agent
        reads the copy, and a real link could lead it to another project or to a file of the server."""
        try:
            return (await run(git_bin, "config", "--local", "--get", "core.symlinks", cwd=path)).strip() == "false"
        except RuntimeError:
            return False

    async def project_copy(repo, token):
        """An up-to-date read-only copy of the project's default branch, kept between messages.
        The caller reads it until it calls done_reading(repo): meanwhile no other message resets or cleans it."""
        path = os.path.join(repos_dir, repo)
        lock = locks.setdefault(repo, asyncio.Lock())
        async with lock:
            fresh = time.time() - fetched.get(repo, 0) < FETCH_EVERY or readers.get(repo, 0) > 0
            if fresh and os.path.isdir(path):
                readers[repo] = readers.get(repo, 0) + 1
                return path
            auth = base64.b64encode(f"x-access-token:{token}".encode()).decode()
            git = [git_bin, "-c", f"http.extraHeader=Authorization: Basic {auth}"]
            url = git_url.format(repo=repo)
            if os.path.isdir(os.path.join(path, ".git")) and not await links_kept(path):
                shutil.rmtree(path)  # a copy made before issue #873 holds real links: made again, without them
            if os.path.isdir(os.path.join(path, ".git")):
                await run(*git, "fetch", "--depth", "1", "origin", "HEAD", cwd=path)
                await run(git_bin, "-c", "core.symlinks=false", "reset", "--hard", "-q", "FETCH_HEAD", cwd=path)
                await run(git_bin, "clean", "-fdq", cwd=path)
            else:
                os.makedirs(os.path.dirname(path), exist_ok=True)
                try:
                    await run(*git, "clone", "-c", "core.symlinks=false", "--depth", "1", "-q", url, path, limit=clone_timeout)
                except Exception:
                    shutil.rmtree(path, ignore_errors=True)  # a half-made copy would be fetched into, broken, ever after
                    raise
            fetched[repo] = time.time()
            if on_repo_change:
                on_repo_change()
            readers[repo] = readers.get(repo, 0) + 1
            return path

    def done_reading(repo):
        readers[repo] -= 1

    @app.post("/chat")
    async def chat(request: Request):
        token = (request.headers.get("authorization") or "").removeprefix("Bearer ").strip()
        if not token:
            return JSONResponse({"error": "Jeton manquant."}, 401)
        if not token.startswith(FINE_GRAINED):  # a classic token cannot be limited to reading: refused before any call
            return JSONResponse({"error": CLASSIC, "code": "classic"}, 403)
        try:
            body = json.loads(await request.body())
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return JSONResponse({"error": "Requête invalide."}, 400)
        repo = str(body.get("repo") or "")
        message = str(body.get("message") or "").strip()
        images = [str(p) for p in body.get("images") or []][:MAX_IMAGES] if isinstance(body.get("images") or [], list) else []
        if len(message) > MAX_MESSAGE:
            return JSONResponse({"error": f"Message trop long (au plus {MAX_MESSAGE} caractères)."}, 413)
        if not message and not images:
            return JSONResponse({"error": "Message vide."}, 400)
        if any(not IMAGE_RE.fullmatch(p) for p in images):
            return JSONResponse({"error": "Image inconnue."}, 400)
        gh = GitHub(token, repo if "/" in repo else "x/x", github_api, transport)
        try:
            r = await gh.client.get("/user")
            if busy(r):
                raise httpx.TransportError("github")
            if r.status_code == 401:
                await gh.close()
                return JSONResponse({"error": "Jeton refusé par GitHub."}, 401)
            if r.headers.get("x-oauth-scopes", "").strip():  # only a classic token has scopes (a fine-grained one: empty)
                await gh.close()
                return JSONResponse({"error": CLASSIC, "code": "classic"}, 403)
            me = r.json() if r.status_code == 200 else None
            refused = check_access(owner, (me or {}).get("login"), repo)
            if not refused and await gh.can_write():
                await gh.close()
                return JSONResponse({"error": "Ce jeton peut modifier vos projets : la discussion n'accepte qu'un jeton de lecture.", "code": "writable"}, 403)
            # The kept copy (project_copy) is answered without asking GitHub again: the token must read the project itself.
            if not refused and not await gh.get("/repos/{repo}"):
                refused = "Projet inconnu."
        except httpx.HTTPError:
            await gh.close()
            return JSONResponse({"error": "GitHub ne répond pas, réessayez dans un instant."}, 503)
        if refused:
            await gh.close()
            return JSONResponse({"error": refused}, 403)
        # Issue #506: the agent shows a card right away, so it checks first that no open request covers the subject.
        # The panel sends them (it reads them with the owner's token; the read-only one may not list issues).
        wanted = body.get("openRequests")
        open_requests = [{"number": r["number"], "title": str(r.get("title") or "")} for r in wanted[:MAX_OPEN_REQUESTS]
                         if isinstance(r, dict) and type(r.get("number")) is int] if isinstance(wanted, list) else None
        return StreamingResponse(answer(gh, token, repo, body.get("conversation"), message, images, open_requests),
                                 media_type="application/x-ndjson")

    async def answer(gh, token, repo, cid, message, images, open_requests):
        def ev(obj):
            return json.dumps(obj, ensure_ascii=False) + "\n"

        proc = None
        errors = None
        reading = False
        folder = None
        try:
            yield ev({"type": "status", "text": "Je récupère le projet…"})
            conv = None
            if cid and not CID_RE.match(str(cid)):
                raise ValueError("Conversation inconnue.")
            if cid:
                conv, _ = await gh.read_json(f"chats/{cid}.json", None)
            cid = str(cid) if cid else new_id()
            conv = conv if isinstance(conv, dict) else new_conversation(cid, message, now_iso())
            conv["id"] = cid  # the stored JSON's own id is never trusted
            cwd = await project_copy(repo, token)
            reading = True
            files = []
            # One folder per message: two messages of one conversation may run at once.
            os.makedirs("/tmp/chat", exist_ok=True)
            folder = tempfile.mkdtemp(prefix=f"{cid}-", dir="/tmp/chat")
            for p in images:
                data = await gh.get(f"/repos/{{repo}}/contents/{p}", raw=True, ref=ATTACHMENTS)
                if data:
                    f = os.path.join(folder, os.path.basename(p))
                    with open(f, "wb") as out:
                        out.write(data)
                    files.append(f)
            yield ev({"type": "status", "text": "Je lis la conversation…"})
            # The prompt goes through stdin: a long conversation does not fit in a command-line argument.
            proc = await asyncio.create_subprocess_exec(
                claude_bin, "-p",
                "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                # Read-only tools, confined to the project and this message's images: --restricted keeps the file
                # tools inside the working directories (no /etc, no other project, no /proc with the agent's token)
                # and dontAsk refuses anything else instead of waiting for an approval nobody can give.
                "--model", model, "--tools", "Read,Grep,Glob", "--restricted", "--permission-mode", "dontAsk",
                "--add-dir", folder, "--strict-mcp-config",
                # Project and local settings (and their hooks) come from the copied repository: ignored.
                "--setting-sources", "user", "--no-session-persistence",
                "--append-system-prompt", SYSTEM.format(repo=repo),
                cwd=cwd, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                env=claude_env(), limit=16 * 1024 * 1024)
            errors = asyncio.create_task(tail_of(proc.stderr))  # read while stdout streams, bounded
            try:
                proc.stdin.write(build_prompt(conv, message, files, open_requests).encode())
                await proc.stdin.drain()
                proc.stdin.close()
            except (BrokenPipeError, ConnectionResetError):
                pass  # claude exited early: its own error is read below
            draft, shown, final, failed = "", "", None, False
            deadline = asyncio.get_running_loop().time() + CLAUDE_TIMEOUT
            while True:
                try:
                    raw = await asyncio.wait_for(proc.stdout.readline(), max(deadline - asyncio.get_running_loop().time(), 0))
                except asyncio.TimeoutError:
                    raise RuntimeError("L'agent met trop de temps à répondre, réessayez.")
                if not raw:
                    break
                for e in events_from_line(raw.decode(errors="replace")):
                    if e["type"] == "delta":
                        draft += e["text"]
                        now = visible_text(draft)
                        if now != shown:
                            yield ev({"type": "draft", "text": now}) if not now.startswith(shown) else ev({"type": "delta", "text": now[len(shown):]})
                            shown = now
                    elif e["type"] == "reset":
                        draft, shown = "", ""
                        yield ev({"type": "reset"})
                    elif e["type"] == "status":
                        yield ev(e)
                    elif e["type"] == "result":
                        final, failed = e["text"], e["error"]
            await proc.wait()
            if final is None or failed:
                err = (await errors).decode(errors="replace")[-300:]
                raise RuntimeError(final or err or "pas de réponse")
            text, wanted = extract_issues(final)
            # The panel creates the issues and saves the exchange with the owner's full token: the server never writes.
            title = str(conv.get("title") or "") or title_from(message or "Image envoyée")  # a stored file may lack it
            yield ev({"type": "answer", "text": text, "issues": wanted, "conversation": {"id": cid, "title": title}})
            yield ev({"type": "done"})
        except Exception as e:  # the panel shows it and offers to send again
            yield ev({"type": "error", "message": str(e)[:300]})
        finally:
            # The panel left (or the answer failed): the agent must not go on running on the owner's subscription.
            try:
                if proc is not None and proc.returncode is None:
                    proc.kill()
                    await proc.wait()
            except ProcessLookupError:
                pass
            finally:
                if reading:
                    done_reading(repo)
                if errors is not None and not errors.done():
                    errors.cancel()
                if folder:
                    shutil.rmtree(folder, ignore_errors=True)
                await gh.close()

    return app
