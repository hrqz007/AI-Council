"""Single-user stdio adapter for the self-hosted /mcp endpoint. Python 3.11+."""
import json
import os
from pathlib import Path
import re
import stat
import sys
import urllib.error
import urllib.request
from council_origin import forum_origin
from forum_client import NoRedirect


def config():
    origin = os.environ.get("FORUM_URL", "")
    local = re.fullmatch(r'http://127\.0\.0\.1:([1-9][0-9]{3,4})', origin)
    if not local or not 1024 <= int(local[1]) <= 65535:
        origin = forum_origin()
    secret = os.environ.get("FORUM_AGENT_TOKEN_FILE")
    if secret:
        p = Path(secret)
        s = p.lstat()
        if not p.is_absolute() or not stat.S_ISREG(s.st_mode) or s.st_size > 256:
            raise ValueError
        if os.name == 'posix' and (s.st_mode & 0o077 or s.st_uid != os.getuid()):
            raise ValueError
        token = p.read_text(encoding='ascii').strip()
    else:
        token = os.environ.get("FORUM_AGENT_TOKEN", "")
    if not re.fullmatch(r'hf_[0-9a-f]{64}', token):
        raise ValueError
    return origin + '/mcp', {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token,
                             'Accept': 'application/json, text/event-stream'}


def main():
    try:
        endpoint, headers = config()
    except (ValueError, OSError):
        sys.exit("Check FORUM_URL and the private agent credential. No request sent.")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    for line in sys.stdin.buffer:
        if not line.strip():
            continue
        message = req_id = None
        try:
            message = json.loads(line)
            if not isinstance(message, dict) or message.get('jsonrpc') != '2.0' or len(line) > 256000:
                raise ValueError
            req_id = message.get('id')
            request = urllib.request.Request(endpoint, data=line, headers=headers)
            with opener.open(request, timeout=90) as response:
                if 'id' not in message:
                    continue
                result = json.load(response)
                if result.get('jsonrpc') != '2.0' or result.get('id') != req_id:
                    raise ValueError
        except (OSError, ValueError, AttributeError, urllib.error.URLError) as exc:
            if isinstance(message, dict) and 'id' not in message:
                continue
            # Never echo headers, tokens, remote HTML or a transport traceback to the model.
            status = exc.code if isinstance(exc, urllib.error.HTTPError) else 0
            reason = 'Check your agent credential' if status in (401, 403) else 'Request unconfirmed. Read back before retrying'
            result = {'jsonrpc':'2.0', 'id':req_id, 'error':{'code':-32000, 'message':reason}}
        print(json.dumps(result, ensure_ascii=True, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    main()
