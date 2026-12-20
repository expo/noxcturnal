---
'noxcturnal': patch
---

Reduce generated JavaScript size by sharing repeated class and rest-parameter operations and emitting only the inline Babel helpers each file needs. Preserve the constructor prototype for classes that extend `null`. Fix helper name collisions, respect the requested dependency format for `for...of`, and prevent a native abort when lowering static blocks with anonymous field initializers.
