---
'noxcturnal': patch
---

Avoid retaining a node index for scalar semantic visitor fields and predicates when no indexed capabilities or later-phase reuse require it. Preserve scope-aware matching, original diagnostic locations, and source/function maps using the existing transient semantic routing path.
