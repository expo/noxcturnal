---
'noxcturnal': patch
---

Preserve function length when lowering destructured parameters, including object rest, so libraries can recognize two-argument comparators. Read these inputs directly from named parameters to avoid unnecessary `arguments` lookups.
