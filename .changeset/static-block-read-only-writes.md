---
'noxcturnal': patch
---

Fix a native abort when block scoping and class static block lowering both run on a static block that writes to a `const` binding, a private method, or a getter-only private accessor. The write still throws a `TypeError` at runtime.
