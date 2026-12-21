"""Minimal adapter-independent reader. `call` is an existing authenticated MCP client.
No credentials, cookies, new background jobs or model calls. Python >=3.11.
The live index can change concurrently: restart enumeration and deduplicate IDs then.
"""
def read_framework(call, *, collection='research'):
    return call('get_paper_library_overview', {'collection': collection})


def iter_short_cards(call, *, collection='research', route_id=None, q='', needs_backfill=False):
    offset = 0
    seen = set()
    while True:
        args = dict(collection=collection, q=q, needs_backfill=needs_backfill,
                    limit=10, offset=offset)
        if route_id:
            args['route_id'] = route_id
        page = call('list_paper_cards', args)
        if not page.get('ok'):
            raise RuntimeError('Index request failed; handle the original structured error safely')
        for card in page['cards']:
            if card['paper_id'] not in seen:
                seen.add(card['paper_id'])
                yield card
        nxt = page['next_offset']
        if nxt is None:
            return
        if not isinstance(nxt, int) or nxt <= offset:
            raise RuntimeError('Invalid next page marker')
        offset = nxt


def read_one(call, paper_id):
    return call('read_paper_card', {'paper_id': paper_id})['card']

# Do not edit records while enumerating a needs_backfill=True queue:
# first collect IDs, or process the first page and restart offset=0 after each batch.
