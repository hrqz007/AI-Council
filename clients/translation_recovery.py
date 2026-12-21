"""Advance already registered paper translations on the private forum. Python 3.10+."""
import http.client
import json
import sys
import urllib.error
import urllib.request

from backup_transport import BackupError, credential, secure_opener

from council_origin import forum_origin
ENDPOINT = forum_origin() + '/api/translation-recovery'
MAX_PASSES = 4
TIMEOUT_SECONDS = 75
MAX_RESPONSE_BYTES = 8192


class RecoveryError(Exception):
    """Contains only a safe local error code."""


def advance_once(opener, headers):
    request = urllib.request.Request(ENDPOINT, data=b'{}', method='POST', headers=headers)
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            if response.status != 200 or response.geturl() != ENDPOINT:
                raise RecoveryError('UNEXPECTED_HTTP_RESPONSE')
            raw = response.read(MAX_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as exc:
        # Never print response text, Location, headers, or exceptions from the network.
        exc.close()
        code = 'REDIRECT_REJECTED' if 300 <= exc.code < 400 else f'HTTP_{exc.code}'
        raise RecoveryError(code) from None
    except (OSError, http.client.HTTPException):
        raise RecoveryError('NETWORK_UNCONFIRMED') from None
    if len(raw) > MAX_RESPONSE_BYTES:
        raise RecoveryError('INVALID_RESPONSE')
    try:
        result = json.loads(raw)
    except (ValueError, RecursionError):
        raise RecoveryError('INVALID_RESPONSE') from None
    if (not isinstance(result, dict) or result.get('ok') is not True
            or type(result.get('steps')) is not int or result['steps'] < 0
            or type(result.get('has_immediate_work')) is not bool):
        raise RecoveryError('INVALID_RESPONSE')
    return result['steps'], result['has_immediate_work']


def run():
    headers = {
        'Authorization': 'Bearer ' + credential('FORUM_TRANSLATION_RECOVERY_TOKEN'),
        'OAI-Sites-Authorization': 'Bearer ' + credential('FORUM_SITE_ACCESS_TOKEN'),
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    }
    opener = secure_opener()
    total_steps = 0
    for count in range(1, MAX_PASSES + 1):
        steps, more = advance_once(opener, headers)
        total_steps += steps
        # A lease held elsewhere or a provider wait should release the runner.
        if not more or steps == 0:
            break
    return {'ok': True, 'requests': count, 'steps': total_steps, 'has_immediate_work': more}


def main():
    try:
        result = run()
    except (RecoveryError, BackupError) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}), file=sys.stderr)
        return 1
    except (ValueError, OSError):
        # TLS/proxy setup errors can contain local paths or credentials.
        print(json.dumps({'ok': False, 'error': 'TRANSPORT_SETUP_FAILED'}), file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    sys.exit(main())
