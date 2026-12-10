"""Dispatch the factory's « Réveil régulier » workflow (.github/workflows/wake.yml). Standard library only.

The key (FACTORY_WAKE_TOKEN) is never printed, nor is GitHub's answer: only the HTTP status leaves this module.
"""
import json
import urllib.error
import urllib.request

API = "https://api.github.com"


def wake_request(token: str, repo: str) -> urllib.request.Request:
    return urllib.request.Request(
        f"{API}/repos/{repo}/actions/workflows/wake.yml/dispatches",
        data=json.dumps({"ref": "main"}).encode(),
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "factory-wake",
        },
    )


def wake(token: str, repo: str, opener=urllib.request.urlopen) -> int:
    """HTTP status of the dispatch: 0 without a key, -1 when GitHub could not be reached. Never raises."""
    if not token:
        return 0
    try:
        with opener(wake_request(token, repo), timeout=20) as res:
            return res.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:  # network error, timeout: the next wake-up in 5 minutes tries again
        return -1
