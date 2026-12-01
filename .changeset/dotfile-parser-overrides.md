---
'noxcturnal': patch
---

Accept dotfile and extensionless diagnostic filenames with explicit parser overrides. Restrict syntax-extension replacement to the basename so dotted directories and Windows paths remain intact, while preserving original diagnostic locations.

Keep explicit TypeScript parsing from accidentally selecting declaration-file syntax for ambiguous diagnostic filenames.
