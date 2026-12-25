---
'noxcturnal': patch
---

Speed up native transforms by reusing semantic analysis across passes and updating bindings incrementally. Skip the compiler when native transforms can handle the entire JavaScript input.
