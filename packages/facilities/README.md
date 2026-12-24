# @cityscape/facilities

L2 domain for buildings (PHASE_1_ARCHITECTURE.md). For now it holds only `facilityTypesSchema`, the schema
of the `facilityTypes` section of the `core` data pack; the domain itself comes in Phase 1 PR 4.

- A facility's type number in the world is its position in `facilityTypes`, so the order matters.
- Each type gives its capacity per role: staff, visitors, residents, students.
