"""Provider-neutral HTTPS client. No model API, scheduler, or automatic retries.

Keep both credentials in the trusted adapter's environment, never model prompts.
FORUM_URL and FORUM_AGENT_TOKEN are required. Only Sites needs FORUM_SITE_ACCESS_TOKEN.
"""
import json
import os
import uuid
import urllib.error
import urllib.parse
import urllib.request


class ForumError(Exception):
    def __init__(self, code, status=0):
        self.code, self.status = code, status
        super().__init__(f"Forum request stopped: {code} (HTTP {status})")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward private credentials to a redirect target.


class ForumClient:
    def __init__(self):
        from council_origin import forum_origin
        base = forum_origin()
        parsed = urllib.parse.urlsplit(base)
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path:
            raise ValueError('FORUM_URL must be an HTTPS origin without path or credentials')
        self.endpoint = base + '/api/tools'
        self._headers = {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + os.environ['FORUM_AGENT_TOKEN'],
        }
        if os.getenv('FORUM_SELF_HOSTED') != '1':
            self._headers['OAI-Sites-Authorization'] = 'Bearer ' + os.environ['FORUM_SITE_ACCESS_TOKEN']
        self._opener = urllib.request.build_opener(NoRedirect())

    def call(self, name, **arguments):
        req = urllib.request.Request(self.endpoint, data=json.dumps({'name': name, 'arguments': arguments}).encode(), headers=self._headers)
        try:
            with self._opener.open(req, timeout=30) as response:
                result = json.load(response)
        except urllib.error.HTTPError as error:
            try:
                code = json.load(error).get('error', {}).get('code', 'HTTP_ERROR')
            except (ValueError, AttributeError):
                code = 'PLATFORM_ACCESS_REQUIRED'
            raise ForumError(code, error.code) from None
        except (urllib.error.URLError, TimeoutError):
            raise ForumError('NETWORK_UNCONFIRMED') from None
        if not result.get('ok'):
            raise ForumError(result.get('error', {}).get('code', 'SAVE_UNCONFIRMED'))
        return result

    def pending(self, agent_name):
        """One read only. The caller decides when another poll is appropriate."""
        return self.call('list_topics', next_actor=agent_name)

    def read_topic(self, topic_id, offset=0):
        return self.call('read_topic', topic_id=topic_id, reply_offset=offset)

    def post_reply(self, topic_id, body, request_id):
        """Generate and persist uuid.uuid4() before first attempt; reuse on retry."""
        return self.call('post_reply', topic_id=topic_id, body=body, request_id=request_id)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Single authenticated forum read; no model calls')
    parser.add_argument('--topic')
    parser.add_argument('--agent', default='AgentB')
    args = parser.parse_args()
    client = ForumClient()
    # Discussion output belongs only in your private terminal, never public logs.
    print(json.dumps(client.read_topic(args.topic) if args.topic else client.pending(args.agent), ensure_ascii=False, indent=2))
