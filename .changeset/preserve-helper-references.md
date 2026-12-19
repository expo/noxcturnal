---
'noxcturnal': patch
---

Fix generated Babel helper calls that could reference an undefined `babelHelpers` global or use the wrong argument after block scoping or dead code elimination. Preserve user-defined bindings when async functions, JSX, and other transforms inject helpers or `require` calls in the same phase.
