"""Shared transport policy. Opaque network-secret placeholders stay unchanged."""
import os
import ssl
import urllib.request

from council_origin import forum_origin
FORUM = forum_origin()


class BackupError(Exception):
    pass


def credential(name, *, value=None):
    token = os.environ.get(name, '') if value is None else value
    if not token:
        raise BackupError(name + '_REQUIRED')
    # Do not require hb_ / JWT syntax: the outbound proxy, not this process,
    # substitutes Network secrets. Never strip, decode, hash or log the value.
    if len(token) > 16384 or any(not 33 <= ord(c) <= 126 for c in token):
        raise BackupError(name + '_UNSAFE_HEADER_VALUE')
    return token


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def secure_opener():
    # Keep the standard environment ProxyHandler (required by Network secrets).
    # Default trust store / configured CA, verified hostname; no insecure switch.
    context = ssl.create_default_context()
    return urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=context))
