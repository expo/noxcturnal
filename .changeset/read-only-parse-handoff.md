---
'noxcturnal': patch
---

Reuse a read-only scalar observer's parse in an immediately following native phase when source text and parser settings match. Transfer ownership without retaining semantic indexes, and reparse normally after incompatible language prepasses or parser options.
