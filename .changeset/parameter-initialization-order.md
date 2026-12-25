---
'noxcturnal': patch
---

Preserve `ReferenceError` when a parameter default reads a later binding before it has been initialized, including when block scoping runs in a separate phase.
