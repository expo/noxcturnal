---
'noxcturnal': patch
---

Keep local bindings from capturing generated reads of built-ins during exponentiation, regular expression, private class member and TypeScript enum lowering. Preserve the initial values of script globals and the initialization timing of class declarations when isolating generated code. Fix captured loop initializers with direct eval and preserve anonymous class names and dynamic lookups in lowered switches.
