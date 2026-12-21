# Bundled General American IPA dictionary

`en_US.txt.gz` contains 125,927 UTF-8 lines. Each line is an English spelling,
a tab, and one or more IPA pronunciations. The uncompressed contents are the
upstream `open-dict-data/ipa-dict` US-English data, without modifications.
`provenance.json` records its original URL, uncompressed and compressed hashes,
size, and entry count.

The data derives from CMUdict via cmudict-ipa. `LICENSE`,
`cmudict-ipa-LICENSE`, and `CMUdict-LICENSE` preserve the applicable license
and copyright notices. The original upstream documentation is `README.md`.

The browser client downloads this static site asset on first lookup and uses
DecompressionStream to unpack gzip. Subsequent lookups use the bundled data
in memory; they do not send selected words to a dictionary service or a model.
The in-memory dictionary is bounded to 160,000 entries, with a separate LRU
cache of at most 256 results. The source has 125,927 entries.

Lookup uses the exact lowercase spelling after whitespace, Unicode, and curly
apostrophe normalization. It does not infer a lemma or generate pronunciation
for unknown scientific terms. A word absent from the dictionary returns
`missing`; a phrase or non-English selection returns `unsupported`; a failed
asset load or unsupported decompression returns `unavailable`. Multiple listed
pronunciations are retained verbatim. The interface identifies the pronunciation
as American IPA; no claim of British pronunciation is made.
