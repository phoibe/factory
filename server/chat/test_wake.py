import contextlib
import io
import json
import unittest
import urllib.error

from wake_core import wake, wake_request

TOKEN = "github_pat_SECRET_wake_123"
REPO = "phoibe/factory"


class Response:
    def __init__(self, status):
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return b"body that must not be printed"


class WakeRequestTest(unittest.TestCase):
    def test_dispatches_the_wake_workflow_on_main(self):
        req = wake_request(TOKEN, REPO)
        self.assertEqual(req.full_url, "https://api.github.com/repos/phoibe/factory/actions/workflows/wake.yml/dispatches")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(json.loads(req.data.decode()), {"ref": "main"})
        self.assertEqual(req.get_header("Authorization"), f"Bearer {TOKEN}")


class WakeTest(unittest.TestCase):
    def run_quietly(self, opener, token=TOKEN):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = wake(token, REPO, opener=opener)
        printed = out.getvalue() + err.getvalue()
        self.assertNotIn(TOKEN, printed)
        self.assertNotIn("must not be printed", printed)
        return status

    def test_without_a_token_nothing_is_called(self):
        calls = []
        self.assertEqual(self.run_quietly(lambda *a, **k: calls.append(a), token=""), 0)
        self.assertEqual(calls, [])

    def test_a_dispatch_returns_its_status(self):
        seen = []

        def opener(req, timeout=None):
            seen.append(req)
            return Response(204)

        self.assertEqual(self.run_quietly(opener), 204)
        self.assertEqual(len(seen), 1)

    def http_error(self, code):
        def opener(req, timeout=None):
            raise urllib.error.HTTPError(req.full_url, code, "error", {}, io.BytesIO(b"body that must not be printed"))
        return opener

    def test_a_refused_key_returns_401_without_raising(self):
        self.assertEqual(self.run_quietly(self.http_error(401)), 401)

    def test_a_missing_workflow_returns_404_without_raising(self):
        self.assertEqual(self.run_quietly(self.http_error(404)), 404)

    def test_a_network_error_returns_minus_one_without_raising(self):
        def opener(req, timeout=None):
            raise urllib.error.URLError("connection refused")

        self.assertEqual(self.run_quietly(opener), -1)

    def test_an_unexpected_error_returns_minus_one_without_raising(self):
        def opener(req, timeout=None):
            raise TimeoutError("slow")

        self.assertEqual(self.run_quietly(opener), -1)


if __name__ == "__main__":
    unittest.main()
