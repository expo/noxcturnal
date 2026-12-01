---
'noxcturnal': patch
---

Avoid redundant strict IIFEs when extracted code is committed into an output body already guaranteed strict. Preserve strict wrappers in standalone text snapshots and when extracting strict functions into sloppy programs.
