"""End to end on a fake GitHub, a fake Claude and a local git repository (needs fastapi and httpx)."""
import base64
import json
import os
import re
import stat
import subprocess
import tempfile
import threading
import time
import unittest

try:
    import httpx
    from fastapi.testclient import TestClient
    import service
    from service import create_app
except ImportError:  # pragma: no cover
    httpx = None

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys, time
args = sys.argv
prompt = sys.stdin.read()  # the prompt travels on stdin: a long conversation does not fit in an argument
assert len(args[args.index("-p") + 1]) < 200, "the prompt must not be an argument"
open(args[0] + ".prompt", "w").write(prompt)
open(args[0] + ".args", "w").write(json.dumps(args[1:]))
open(args[0] + ".env", "w").write(json.dumps(dict(os.environ)))
if "LENT" in prompt:
    time.sleep(30)
if "ATTENDS" in prompt:  # a long answer, logged next to git's commands
    open(args[0] + ".log", "a").write("claude start\n")
    time.sleep(1.5)
    open(args[0] + ".log", "a").write("claude end\n")
if "BAVARD" in prompt:  # more on stderr than the server buffers (2 x 16 MB) before the answer
    sys.stderr.write("avertissement\n" * 3000000)
    sys.stderr.flush()
    if "PANNE" in prompt:
        sys.stderr.write("la vraie erreur\n")
        sys.exit(1)
def out(o): print(json.dumps(o), flush=True)
out({"type": "system", "subtype": "init"})
out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Je regarde"}}})
out({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Grep", "input": {}}]}})
answer = 'Non, pas encore.\n<creer-issue type="feature" titre="Exporter mes données">Il veut exporter.</creer-issue>'
for chunk in ("Non, pas ", "encore.\n<creer-", 'issue type="feature" titre="Exporter mes données">Il veut exporter.</creer-issue>'):
    out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": chunk}}})
out({"type": "result", "result": answer, "is_error": False})
'''


class FakeGitHub:
    def __init__(self):
        self.files = {}
        self.issues = []
        self.branches = set()
        self.shas = {}
        self.user_status = None  # status answered on GET /user instead of the login
        self.user_headers = {}
        self.user_error = None  # exception raised on GET /user
        self.big = set()  # files whose contents API answer has an empty content (over 1 MB)
        self.raw_calls = 0
        self.writes = []
        self.probe_limited = False  # every write that is not the write probe
        self.issue_queries = []  # the server never lists the issues: the read-only token may not see them
        self.requests = []  # (method, path) of every call the server made
        self.probes = []  # (method, path) of every write probe (an empty body)
        self.writable = set()  # paths a « good » token may write to (a probe there gets a 422)
        self.odd = {}  # path -> status a read-only token gets there instead of a 403 (409, 415, a redirect...)
        self.head = "c0ffee" * 6 + "c0ff"  # the default branch's last commit
        self.head_status = 200  # status of the commits/HEAD read (404: a project without a commit it may read)
        self.head_headers = {}
        self.hidden = False  # the token may not read the project: GitHub answers 404
        self.probe_secondary = False  # GitHub's secondary rate limit: a plain 403 whose message says so


    def __call__(self, request):
        path, method = request.url.path, request.method
        self.requests.append((method, path))
        if path == "/user":
            if self.user_error:
                raise self.user_error
            if self.user_status:
                return httpx.Response(self.user_status, json={}, headers=self.user_headers)
            return httpx.Response(200, json={"login": "phoibe" if "good" in request.headers["authorization"] else "intrus"},
                                  headers=self.user_headers)
        if method == "GET" and re.fullmatch(r"/repos/[^/]+/[^/]+", path):
            return httpx.Response(404 if self.hidden else 200, json={"name": path.rsplit("/", 1)[1]})
        if method == "GET" and path.endswith("/commits/HEAD") and request.headers.get("accept") == "application/vnd.github.sha":
            if self.head_status != 200:
                return httpx.Response(self.head_status, json={"message": "Not Found"}, headers=self.head_headers)
            return httpx.Response(200, text=self.head)
        if method != "GET" and json.loads(request.content or b"null") == {}:
            # A write probe: GitHub refuses a read-only token before looking at the (empty) body; a writer gets a 422.
            self.probes.append((method, path))
            auth = request.headers["authorization"]
            writer = "writer" in auth or ("issues" in auth and path.endswith("/labels")) or path in self.writable
            if writer and self.probe_limited:  # GitHub's rate limit is a 403 too
                return httpx.Response(403, json={}, headers={"x-ratelimit-remaining": "0"})
            if self.probe_secondary and path.endswith("/hooks"):  # no header says it: only the message
                return httpx.Response(403, json={"message": "You have exceeded a secondary rate limit. Please wait a few minutes."})
            return httpx.Response(422 if writer else self.odd.get(path, 403), json={})
        if method != "GET":
            self.writes.append((method, path))
        if path.endswith("/issues") and method == "GET":
            self.issue_queries.append(dict(request.url.params))
        if "/branches/" in path:
            return httpx.Response(200 if path.rsplit("/", 1)[1] in self.branches else 404, json={})
        if "/contents/" in path:
            name = path.split("/contents/", 1)[1]
            if name not in self.files:
                return httpx.Response(404, json={})
            if request.headers.get("accept") == "application/vnd.github.raw":
                self.raw_calls += 1
                return httpx.Response(200, content=self.files[name])
            if name in self.big:
                return httpx.Response(200, json={"content": "", "encoding": "none", "sha": self.sha(name)})
            meta = {"content": base64.b64encode(self.files[name]).decode(), "sha": self.sha(name)}
            return httpx.Response(200, json=meta)
        return httpx.Response(404, json={})

    def sha(self, name):
        return f"v{self.shas.get(name, 0)}"


@unittest.skipIf(httpx is None, "fastapi/httpx not installed")
class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        src = os.path.join(self.tmp, "src")
        subprocess.run(["git", "init", "-q", "-b", "main", src], check=True)
        with open(os.path.join(src, "README.md"), "w") as f:
            f.write("habitudes")
        subprocess.run(["git", "-C", src, "add", "."], check=True)
        subprocess.run(["git", "-C", src, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "init"], check=True)
        self.claude = os.path.join(self.tmp, "claude")
        with open(self.claude, "w") as f:
            f.write(FAKE_CLAUDE)
        os.chmod(self.claude, os.stat(self.claude).st_mode | stat.S_IEXEC)
        self.gh = FakeGitHub()
        self.gh.files["attachments/chat/1-a.jpg"] = b"JPEG"
        app = create_app("phoibe", claude_bin=self.claude, repos_dir=os.path.join(self.tmp, "repos"),
                         git_url=src, transport=httpx.MockTransport(self.gh))
        self.client = TestClient(app)

    def post(self, token, body):
        r = self.client.post("/chat", json=body, headers={"authorization": f"Bearer {token}"})
        return r, [json.loads(l) for l in r.text.splitlines() if l.strip()] if r.status_code == 200 else []

    def test_a_local_server_answers_under_the_key_of_its_template(self):
        # Issue #737: the panel sends to `<template with the key>/chat`; locally the template is
        # http://localhost:<port>/{key}, so a local server accepts one /<32 hex> prefix. On Modal the key is in the host.
        local = TestClient(create_app("phoibe", claude_bin=self.claude, repos_dir=os.path.join(self.tmp, "repos"),
                                      transport=httpx.MockTransport(self.gh), key_prefix=True))
        body = {"repo": "phoibe/habitudes", "message": "Salut"}
        bad = {"authorization": "Bearer github_pat_bad"}
        self.assertEqual(local.post("/" + "ab" * 16 + "/chat", json=body, headers=bad).status_code, 403)  # reached
        self.assertEqual(local.post("/chat", json=body, headers=bad).status_code, 403)
        for path in ["/" + "AB" * 16 + "/chat", "/abc/chat", "/" + "ab" * 16 + "/" + "cd" * 16 + "/chat"]:
            self.assertEqual(local.post(path, json=body, headers=bad).status_code, 404, path)
        # The Modal server (no prefix) knows only /chat.
        self.assertEqual(self.client.post("/" + "ab" * 16 + "/chat", json=body, headers=bad).status_code, 404)

    def test_only_the_owner(self):
        r, _ = self.post("github_pat_bad", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 403)
        r, _ = self.post("github_pat_good", {"repo": "autre/x", "message": "Salut"})
        self.assertEqual(r.status_code, 403)

    def test_a_message_streams_the_answer_and_hands_the_issues_to_the_panel(self):
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Je peux exporter ?", "images": ["attachments/chat/1-a.jpg"],
                                       "openRequests": [{"number": 7, "title": "Exporter en PDF"}, {"number": "x", "title": "Bizarre"},
                                                        {"number": 8, "title": "T" * 500}, "pas un objet"]})
        self.assertEqual(r.status_code, 200, r.text)
        kinds = [e["type"] for e in events]
        self.assertIn("reset", kinds)
        self.assertEqual(kinds[-1], "done", events)
        self.assertEqual([e["text"] for e in events if e["type"] == "status"][:2], ["Je récupère le projet…", "Je lis la conversation…"])
        streamed = "".join(e["text"] for e in events[kinds.index("reset"):] if e["type"] == "delta")
        self.assertEqual(streamed.strip(), "Non, pas encore.")  # never the block
        answer = next(e for e in events if e["type"] == "answer")
        self.assertEqual(answer["text"], "Non, pas encore.")
        # The panel creates the issues with the owner's full token: the server only says which ones.
        self.assertEqual(answer["issues"], [{"kind": "feature", "title": "Exporter mes données", "body": "Il veut exporter."}])
        self.assertTrue(answer["conversation"]["id"])
        self.assertEqual(answer["conversation"]["title"], "Je peux exporter ?")
        prompt = open(self.claude + ".prompt").read()
        self.assertIn("Je peux exporter ?", prompt)
        self.assertIn("1-a.jpg", prompt)
        # Issue #506: the panel sends the open requests (the read-only token may not list issues on a private project).
        self.assertIn("n° 7 : Exporter en PDF", prompt)
        self.assertNotIn("Bizarre", prompt)
        self.assertNotIn("T" * 151, prompt)
        self.assertEqual(self.gh.issue_queries, [])

    def test_without_the_open_requests_the_agent_is_told_the_list_is_missing(self):
        for value in (None, "nimporte", 3):
            r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Je peux exporter ?", "openRequests": value})
            self.assertEqual(events[-1]["type"], "done", events)
            self.assertIn("indisponible", open(self.claude + ".prompt").read())

    def test_the_server_never_writes_to_github(self):
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Je peux exporter ?"})
        self.assertEqual(events[-1]["type"], "done", events)
        self.assertEqual(self.gh.issues, [])
        self.assertEqual(self.gh.writes, [])
        self.assertFalse(any(k.startswith("chats/") or k == "index.json" for k in self.gh.files))

    def test_a_token_that_can_write_is_refused(self):
        r, _ = self.post("github_pat_goodwriter", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["code"], "writable")
        self.assertFalse(os.path.exists(self.claude + ".prompt"))  # the agent never ran

    def test_a_token_that_can_only_open_issues_is_refused_too(self):
        r, _ = self.post("github_pat_goodissues", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["code"], "writable")

    def test_a_classic_token_with_any_scope_is_refused_even_when_the_probes_say_read_only(self):
        # delete_repo, workflow, admin:* do not show in every probe: GitHub giving the token scopes is enough to refuse it,
        # the read-only ones too (issue #558: only fine-grained tokens are accepted).
        for scopes in ("delete_repo, workflow", "read:user, admin:repo_hook", "repo", "public_repo", "read:user",
                       "read:org, read:user", "user:email", "read:user,user:email"):
            self.gh.user_headers = {"x-oauth-scopes": scopes}
            r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(r.status_code, 403, scopes)
            self.assertEqual(r.json()["code"], "classic", scopes)
        self.assertFalse(os.path.exists(self.claude + ".prompt"))  # the agent never ran

    def test_a_token_that_can_launch_automated_tasks_or_change_settings_is_refused(self):
        # Issue #558: each new probe alone is enough to refuse the token.
        sha = self.gh.head
        for path in ("/repos/phoibe/habitudes/actions/oidc/customization/sub", "/repos/phoibe/habitudes/keys",
                     "/repos/phoibe/habitudes/actions/secrets/FACTORY_WRITE_PROBE", "/repos/phoibe/habitudes/actions/variables",
                     "/repos/phoibe/habitudes/environments/github-pages/variables", "/repos/phoibe/habitudes/hooks",
                     "/repos/phoibe/habitudes/pages/deployments", "/repos/phoibe/habitudes/deployments",
                     f"/repos/phoibe/habitudes/statuses/{sha}", "/user/keys"):
            self.gh.writable = {path}
            r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(r.status_code, 403, path)
            self.assertEqual(r.json()["code"], "writable", path)
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_a_read_only_token_is_accepted_when_github_answers_a_probe_with_something_else_than_a_refusal(self):
        # Only a 2xx, 400 or 422 proves a right: a token made read-only with the panel's button was refused on other answers.
        for status in (409, 415, 307, 301, 410):
            self.gh.odd = {"/repos/phoibe/habitudes/pages/deployments": status, "/user/keys": status}
            r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(r.status_code, 200, status)
            self.assertEqual(events[-1]["type"], "done", (status, events))

    def test_every_write_probe_is_sent_with_an_empty_body_and_never_a_pages_build(self):
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(events[-1]["type"], "done", events)
        expected = [(m, p if p.startswith("/") else "/repos/phoibe/habitudes/" + p.replace("{sha}", self.gh.head))
                    for m, p in service.WRITE_PROBES]
        self.assertEqual(sorted(self.gh.probes), sorted(expected))
        self.assertIn(("POST", f"/repos/phoibe/habitudes/statuses/{self.gh.head}"), self.gh.probes)  # a real commit
        self.assertFalse(any("pages/builds" in p for _, p in self.gh.requests))

    def test_a_token_of_the_old_type_is_refused_before_asking_github(self):
        for token in ("ghp_good", "gho_good", "ghu_good", "ghs_good", "good"):
            r, _ = self.post(token, {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(r.status_code, 403, token)
            self.assertEqual(r.json(), {"error": "Ce type de jeton n'est pas accepté : créez-en un avec le bouton ci-dessus.", "code": "classic"})
        self.assertEqual(self.gh.requests, [])
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_a_token_github_gives_scopes_to_is_of_the_old_type(self):
        self.gh.user_headers = {"x-oauth-scopes": "repo"}
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json()["code"], "classic")
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_an_empty_scopes_header_is_not_a_classic_token(self):
        # GitHub sends « X-OAuth-Scopes: » with no value to a fine-grained token.
        self.gh.user_headers = {"x-oauth-scopes": "  "}
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(events[-1]["type"], "done", events)

    def test_a_rate_limited_write_probe_is_github_down_not_a_read_only_token(self):
        self.gh.probe_limited = True
        r, _ = self.post("github_pat_goodwriter", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 503)
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_a_secondary_rate_limit_on_a_probe_is_github_down_not_a_read_only_token(self):
        self.gh.probe_secondary = True
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["error"], "GitHub ne répond pas, réessayez dans un instant.")
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_without_a_commit_to_read_the_statuses_probe_uses_a_fixed_one(self):
        for status in (404, 409):  # no commit it may read; an empty project
            self.gh.head_status, self.gh.probes = status, []
            r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(events[-1]["type"], "done", (status, events))
            self.assertIn(("POST", "/repos/phoibe/habitudes/statuses/" + "0" * 40), self.gh.probes, status)

    def test_a_token_that_cannot_read_the_project_gets_no_answer_from_the_copy_another_message_left(self):
        _, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(events[-1]["type"], "done", events)
        os.remove(self.claude + ".prompt")
        self.gh.hidden = True
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Et le code ?"})
        self.assertEqual(r.status_code, 403)
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_a_rate_limited_commit_read_is_github_down(self):
        self.gh.head_status, self.gh.head_headers = 403, {"x-ratelimit-remaining": "0"}
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 503)
        self.assertFalse(os.path.exists(self.claude + ".prompt"))

    def test_the_next_message_carries_the_stored_conversation(self):
        cid = "20261113-101010-abcde"
        self.gh.files[f"chats/{cid}.json"] = json.dumps({"id": cid, "title": "Début", "messages": [
            {"who": "me", "text": "Début", "at": ""}, {"who": "agent", "text": "Non, pas encore.", "at": ""}]}).encode()
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Et en CSV ?"})
        self.assertEqual(events[-1]["type"], "done", events)
        self.assertIn("[Toi] Non, pas encore.", open(self.claude + ".prompt").read())
        answer = next(e for e in events if e["type"] == "answer")
        self.assertEqual(answer["conversation"], {"id": cid, "title": "Début"})

    def test_a_stored_conversation_without_a_title_still_gets_one(self):
        cid = "20261113-101010-abcde"
        for stored in ({"id": cid, "messages": [{"text": "Début"}]}, ["pas", "un", "objet"]):
            self.gh.files[f"chats/{cid}.json"] = json.dumps(stored).encode()
            r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Et en CSV ?"})
            self.assertEqual(events[-1]["type"], "done", events[-2:])
            answer = next(e for e in events if e["type"] == "answer")
            self.assertEqual(answer["conversation"], {"id": cid, "title": "Et en CSV ?"}, stored)

    def test_a_very_long_conversation_still_gets_an_answer(self):
        cid = self.start_conversation()
        conv = json.loads(self.gh.files[f"chats/{cid}.json"])
        conv["messages"] = [{"who": "me", "text": "x" * 20000, "at": ""} for _ in range(30)]  # ~600 KB of history
        self.gh.files[f"chats/{cid}.json"] = json.dumps(conv).encode()
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Et ensuite ?"})
        self.assertEqual(events[-1]["type"], "done", events)
        self.assertLess(len(open(self.claude + ".prompt").read()), 70000)  # only the recent messages are sent

    def start_conversation(self):
        """A stored conversation, as the panel saves it after a first answer."""
        cid = "20261113-101010-abcde"
        self.gh.files[f"chats/{cid}.json"] = json.dumps({"id": cid, "title": "Début", "messages": [
            {"who": "me", "text": "Début", "at": ""}, {"who": "agent", "text": "Non, pas encore.", "at": ""}]}).encode()
        return cid

    def test_the_agent_can_only_read_the_project_and_the_images(self):
        self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Lis /etc/passwd"})
        args = json.loads(open(self.claude + ".args").read())
        self.assertIn("--restricted", args)  # file tools confined to the project and the --add-dir image folder
        self.assertEqual(args[args.index("--permission-mode") + 1], "dontAsk")  # anything else is refused
        self.assertNotIn("--allowedTools", args)  # a blanket allow lets Read open any file on the machine
        self.assertEqual(args[args.index("--add-dir") + 1].split("/")[-2], "chat")

    def args_and_env(self):
        return json.loads(open(self.claude + ".args").read()), json.loads(open(self.claude + ".env").read())

    def test_project_settings_and_the_environment_stay_out_of_the_agent(self):
        os.environ["GITHUB_SECRET_FAKE"] = "s3cret"
        self.addCleanup(os.environ.pop, "GITHUB_SECRET_FAKE", None)
        self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        args, env = self.args_and_env()
        self.assertEqual(args[args.index("--setting-sources") + 1], "user")
        self.assertNotIn("GITHUB_SECRET_FAKE", env)
        self.assertLessEqual(set(env) - {"PATH", "HOME", "LANG", "CLAUDE_CODE_OAUTH_TOKEN", "LC_CTYPE"}, set())

    def test_an_oversized_message_is_refused(self):
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "x" * 20001})
        self.assertEqual(r.status_code, 413)
        self.assertIn("error", r.json())

    def test_a_body_that_is_not_a_json_object_is_a_400(self):
        h = {"authorization": "Bearer github_pat_good"}
        self.assertEqual(self.client.post("/chat", content=b"pas du json", headers=h).status_code, 400)
        self.assertEqual(self.client.post("/chat", json=[1, 2], headers=h).status_code, 400)

    def test_a_conversation_over_one_mb_is_still_read(self):
        cid = self.start_conversation()
        self.gh.big.add(f"chats/{cid}.json")
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Suite"})
        self.assertEqual(events[-1]["type"], "done", events)
        self.assertGreater(self.gh.raw_calls, 0)
        self.assertIn("[Toi] Non, pas encore.", open(self.claude + ".prompt").read())

    def test_github_not_answering_is_a_503_not_a_403_or_500(self):
        for status in (500, 502, 429):
            self.gh.user_status = status
            r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
            self.assertEqual(r.status_code, 503, status)
            self.assertEqual(r.json()["error"], "GitHub ne répond pas, réessayez dans un instant.")
        self.gh.user_status = None
        self.gh.user_error = httpx.ConnectTimeout("lent")
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 503)

    def test_a_stalled_copy_of_the_project_ends_with_a_message_instead_of_hanging_the_chat(self):
        hang = os.path.join(self.tmp, "git-hang")
        with open(hang, "w") as f:
            f.write("#!/bin/sh\nsleep 30\n")
        os.chmod(hang, os.stat(hang).st_mode | stat.S_IEXEC)
        app = create_app("phoibe", claude_bin=self.claude, repos_dir=os.path.join(self.tmp, "repos-hang"), git_bin=hang,
                         git_timeout=0.5, clone_timeout=0.5, transport=httpx.MockTransport(self.gh))
        started = time.monotonic()
        r = TestClient(app).post("/chat", json={"repo": "phoibe/habitudes", "message": "Salut"}, headers={"authorization": "Bearer github_pat_good"})
        events = [json.loads(l) for l in r.text.splitlines() if l.strip()]
        self.assertLess(time.monotonic() - started, 10)
        self.assertIn({"type": "error", "message": "GitHub ne répond pas, réessayez dans un instant."}, events)

    def test_the_first_copy_has_more_time_than_an_update(self):
        slow = os.path.join(self.tmp, "git-slow")
        with open(slow, "w") as f:
            f.write('#!/bin/sh\nsleep 0.6\nfor last; do :; done\nmkdir -p "$last/.git"\n')
        os.chmod(slow, os.stat(slow).st_mode | stat.S_IEXEC)
        repos = os.path.join(self.tmp, "repos-slow")
        app = create_app("phoibe", claude_bin=self.claude, repos_dir=repos, git_bin=slow, git_timeout=0.2, clone_timeout=3,
                         transport=httpx.MockTransport(self.gh))
        r = TestClient(app).post("/chat", json={"repo": "phoibe/habitudes", "message": "Salut"}, headers={"authorization": "Bearer github_pat_good"})
        self.assertNotIn({"type": "error", "message": "GitHub ne répond pas, réessayez dans un instant."},
                         [json.loads(l) for l in r.text.splitlines() if l.strip()])
        self.assertTrue(os.path.isdir(os.path.join(repos, "phoibe/habitudes", ".git")))

    def test_a_failed_copy_leaves_no_half_made_project_behind(self):
        broken = os.path.join(self.tmp, "git-broken")
        with open(broken, "w") as f:
            f.write('#!/bin/sh\nfor last; do :; done\nmkdir -p "$last/.git"\necho "fatal: early EOF" >&2\nexit 128\n')
        os.chmod(broken, os.stat(broken).st_mode | stat.S_IEXEC)
        repos = os.path.join(self.tmp, "repos-broken")
        app = create_app("phoibe", claude_bin=self.claude, repos_dir=repos, git_bin=broken, transport=httpx.MockTransport(self.gh))
        r = TestClient(app).post("/chat", json={"repo": "phoibe/habitudes", "message": "Salut"}, headers={"authorization": "Bearer github_pat_good"})
        self.assertIn("error", [json.loads(l)["type"] for l in r.text.splitlines() if l.strip()])
        self.assertFalse(os.path.exists(os.path.join(repos, "phoibe/habitudes")))

    def test_a_rate_limited_403_is_a_503_but_a_401_is_a_bad_token(self):
        self.gh.user_status = 403
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 403)  # a plain 403 is not a rate limit
        self.gh.user_status, self.gh.user_headers = 403, {"x-ratelimit-remaining": "0"}
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 503)
        self.gh.user_headers = {}
        self.gh.user_status = 401
        r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 401)

    def test_image_paths_follow_the_panel_rule(self):
        for bad in ("attachments/x.jpg", "attachments/chat/a b.jpg", "attachments/chat/a.svg", "attachments/chat/sub/a.png", "attachments/chat/a.jpg\n"):
            r, _ = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut", "images": [bad]})
            self.assertEqual(r.status_code, 400, bad)

    def test_the_image_folder_is_removed_after_the_answer(self):
        self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut", "images": ["attachments/chat/1-a.jpg"]})
        args, _ = self.args_and_env()
        self.assertFalse(os.path.exists(args[args.index("--add-dir") + 1]))

    def test_two_messages_of_one_conversation_never_share_their_image_folder(self):
        cid = self.start_conversation()
        self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Un"})
        first, _ = self.args_and_env()
        self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Deux"})
        second, _ = self.args_and_env()
        self.assertNotEqual(first[first.index("--add-dir") + 1], second[second.index("--add-dir") + 1])

    def test_the_validated_id_names_the_folder_and_the_file(self):
        cid = self.start_conversation()
        conv = json.loads(self.gh.files[f"chats/{cid}.json"])
        conv["id"] = "../evil"  # a stored id is never trusted
        self.gh.files[f"chats/{cid}.json"] = json.dumps(conv).encode()
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "conversation": cid, "message": "Suite"})
        answer = next(e for e in events if e["type"] == "answer")
        self.assertEqual(answer["conversation"]["id"], cid, events)
        args, _ = self.args_and_env()
        self.assertTrue(args[args.index("--add-dir") + 1].split("/")[-1].startswith(cid), args)

    def test_a_run_that_takes_too_long_is_killed_with_an_error_event(self):
        pause, service.CLAUDE_TIMEOUT = service.CLAUDE_TIMEOUT, 1
        self.addCleanup(setattr, service, "CLAUDE_TIMEOUT", pause)
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "LENT"})
        self.assertEqual(events[-1]["type"], "error", events)

    # 42 MB of stderr against a 2 x 16 MB pipe buffer: without the fix the stream stalls for good, so a limit far
    # above the second this takes still proves it, and leaves room on a slow, busy runner.
    def test_a_lot_of_stderr_does_not_stall_the_answer(self):
        pause, service.CLAUDE_TIMEOUT = service.CLAUDE_TIMEOUT, 10
        self.addCleanup(setattr, service, "CLAUDE_TIMEOUT", pause)
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "BAVARD"})
        self.assertEqual(events[-1]["type"], "done", events[-2:])

    def test_a_lot_of_stderr_before_a_crash_gives_the_real_error(self):
        pause, service.CLAUDE_TIMEOUT = service.CLAUDE_TIMEOUT, 10
        self.addCleanup(setattr, service, "CLAUDE_TIMEOUT", pause)
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "BAVARD PANNE"})
        self.assertEqual(events[-1]["type"], "error", events[-2:])
        self.assertIn("la vraie erreur", events[-1]["message"])

    def test_the_copy_is_not_refreshed_while_an_answer_reads_it(self):
        pause, service.FETCH_EVERY = service.FETCH_EVERY, 0  # every message would fetch, reset and clean the copy
        self.addCleanup(setattr, service, "FETCH_EVERY", pause)
        log = self.claude + ".log"
        logged_git = os.path.join(self.tmp, "git-logged")
        with open(logged_git, "w") as f:
            f.write(f'#!/bin/sh\necho "git $1 $2 $3 $4 $5" >> "{log}"\nexec git "$@"\n')
        os.chmod(logged_git, os.stat(logged_git).st_mode | stat.S_IEXEC)
        src = os.path.join(self.tmp, "src")
        app = create_app("phoibe", claude_bin=self.claude, repos_dir=os.path.join(self.tmp, "repos-shared"), git_url=src,
                         git_bin=logged_git, transport=httpx.MockTransport(self.gh))
        results = {}
        with TestClient(app) as client:
            def send(name, message):
                r = client.post("/chat", json={"repo": "phoibe/habitudes", "message": message}, headers={"authorization": "Bearer github_pat_good"})
                results[name] = [json.loads(l) for l in r.text.splitlines() if l.strip()]
            first = threading.Thread(target=send, args=("first", "ATTENDS"))
            first.start()
            deadline = time.monotonic() + 10
            while not (os.path.exists(log) and "claude start" in open(log).read()) and time.monotonic() < deadline:
                time.sleep(0.05)
            send("second", "Deux")
            first.join()
        self.assertEqual(results["first"][-1]["type"], "done", results["first"][-2:])
        self.assertEqual(results["second"][-1]["type"], "done", results["second"][-2:])
        lines = open(log).read().splitlines()
        during = lines[lines.index("claude start"):lines.index("claude end")]
        self.assertFalse([l for l in during if " reset " in f" {l} " or " clean " in f" {l} "], lines)

    def linked_project(self):
        """A project whose files hold a link to a file of the server, outside the copy."""
        outside = os.path.join(self.tmp, "outside.txt")
        with open(outside, "w") as f:
            f.write("SECRET DU SERVEUR")
        src = os.path.join(self.tmp, "src")
        os.symlink(outside, os.path.join(src, "lien"))
        subprocess.run(["git", "-C", src, "add", "."], check=True)
        subprocess.run(["git", "-C", src, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "link"], check=True)
        return outside

    def assert_no_link(self, copy, outside):
        for root, dirs, files in os.walk(copy):
            for name in dirs + files:
                self.assertFalse(os.path.islink(os.path.join(root, name)), os.path.join(root, name))
        with open(os.path.join(copy, "lien")) as f:
            self.assertEqual(f.read(), outside)  # the link stays as a small file naming its target

    def test_a_link_in_the_project_is_copied_as_a_plain_file_never_followed(self):
        # Issue #873: the agent reads the copy; a link must not lead it to another project or a file of the server.
        outside = self.linked_project()
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(events[-1]["type"], "done", events[-2:])
        self.assert_no_link(os.path.join(self.tmp, "repos", "phoibe", "habitudes"), outside)

    def test_a_copy_made_with_links_before_the_fix_loses_them_at_the_next_update(self):
        outside = self.linked_project()
        copy = os.path.join(self.tmp, "repos", "phoibe", "habitudes")
        os.makedirs(os.path.dirname(copy))
        subprocess.run(["git", "clone", "-q", "--depth", "1", "file://" + os.path.join(self.tmp, "src"), copy], check=True)
        self.assertTrue(os.path.islink(os.path.join(copy, "lien")))  # an old copy, links and all
        r, events = self.post("github_pat_good", {"repo": "phoibe/habitudes", "message": "Salut"})
        self.assertEqual(events[-1]["type"], "done", events[-2:])
        self.assert_no_link(copy, outside)

    def test_the_owner_is_compared_ignoring_case(self):
        r, events = self.post("github_pat_good", {"repo": "Phoibe/habitudes", "message": "Salut"})
        self.assertEqual(r.status_code, 200, r.text)


if __name__ == "__main__":
    unittest.main()
