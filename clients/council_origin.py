"""Use only the operator's explicitly configured HTTPS origin."""
import os
import re
from urllib.parse import urlsplit


def forum_origin():
    raw = os.environ.get('FORUM_URL', '')
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?/?', raw):
        raise ValueError('Set FORUM_URL to your private HTTPS origin without path, query, or credentials')
    parts = urlsplit(raw)
    if not parts.hostname or parts.port == 0 or any(not label or label.startswith('-') or label.endswith('-') for label in parts.hostname.split('.')):
        raise ValueError('Invalid FORUM_URL hostname or port')
    return raw.rstrip('/')
