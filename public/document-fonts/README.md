# Shared reader and PDF fonts

The hosted reader uses **Noto Serif SC Regular** as `Owner Song` and the four
**Tinos** styles as `Owner Times`, plus **STIX Two Math** as `Owner Math` for
mathematical operators and styled mathematical alphabets. These are bundled under SIL OFL 1.1, with the
complete licenses next to the font files. Tinos provides Times-compatible Latin
metrics; Noto Serif SC provides Chinese Song-style serif glyphs. They are not
Microsoft Times New Roman or SimSun, and no Microsoft font files are distributed.

A browser cannot read the Windows Fonts directory. Both the on-screen reader
and PDF writer therefore load these same static files, which prevents a local
font substitution from changing positions or glyph widths during export.
The PDF embeds the needed glyphs so recipients do not need fonts installed.

`sources.json` records the original URLs, SHA-256 hashes of the distributed
files, and modifications. Noto Serif SC is a static weight-400 instance generated
from the official variable TrueType font with FontTools; its style names were
updated to Regular. All four Tinos files and STIX Two Math are unmodified.

`lib/document-fonts.ts` caches the six byte arrays and their browser FontFace
objects. `documentFontCSS()` supplies data-URL versions of those same files for
SVG capture. Do not replace either side with an unrelated system font: screen
layout and vector PDF text must use identical metrics.

Fallback is resolved for every grapheme, not once per HTML element. Noto Serif SC
does not contain subscript letters such as U+1D62 (ᵢ), while Tinos does. Both the
reader's CSS and the PDF writer therefore use the same Song → Times → Math
fallback chain (Times styles → Song → Math for Latin runs). STIX supplies U+2217
(∗), mathematical bold 𝐀 and script 𝒲, which neither Song nor Tinos contains.

The writer checks the actual font character maps before encoding. If none covers
a grapheme, captureVectorText keeps only that grapheme visible in the existing
high-resolution browser snapshot, including its color and system fallback. The
surrounding text remains selectable vector text; source strings are unchanged.
Export completion names affected pages. This preserves browser appearance but
does not repair a broken source PDF text layer or invent a missing symbol.
The low-level writer still rejects unsupported glyphs mistakenly passed to it,
so no newly encoded .notdef glyph can silently slip into the output.
