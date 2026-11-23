# Data Report — Draft

The “Is It Trash?” project uses CelesTrak’s Satellite Catalog (SATCAT) to categorize Earth-orbiting objects as trash or not trash using orbital measurements. The frozen November 3, 2026 [CSV snapshot](../ml/data/satcat-2026-11-03.csv) contains 71,231 objects and 17 fields. Preserving this file allows the team to reproduce its analysis. Separate CelesTrak orbital-element data are planned for globe visualization.

Initial profiling identified 35,141 objects with no recorded decay date and Earth as their orbit center: 20,253 payloads, 12,534 debris objects, 2,301 rocket bodies, and 53 objects of unknown type.

The planned target labels are derived from catalog type and operational status. Debris, rocket bodies, and nonoperational payloads are labeled **trash**. Operational, partially operational, backup, spare, and extended-mission payloads are labeled **not trash**. Uncertain records remain unlabeled and are excluded from supervised training. Under these rules, the in-orbit population contains 16,295 trash objects, 17,354 not-trash objects, and 1,492 unknowns.

The model will use four numeric predictors:

| Field | Description | Unit |
|---|---|---|
| `PERIGEE` | Lowest orbital altitude above Earth | km |
| `APOGEE` | Highest orbital altitude above Earth | km |
| `INCLINATION` | Orbital tilt relative to the equator | degrees |
| `PERIOD` | Time to complete one orbit | minutes |

Object names and NORAD identifiers support lookup; object type and operational status establish labels. These fields will be excluded from model inputs to prevent answer leakage. The international designator will support grouping records by launch during evaluation.

Planned preprocessing will convert orbital fields to numbers and retain only labeled, Earth-orbiting records with all four measurements. Applying these criteria produces **33,345 training candidates**. Among in-orbit records, 344 lack at least one required measurement, including 332 missing all four. NORAD identifiers are unique throughout the snapshot.

Key limitations include uncertain operational status and constellation concentration: Starlink accounts for approximately 64% of not-trash objects. Evaluation will group records by launch to reduce leakage between related objects. Orbital patterns may help distinguish object classes, but their ability to distinguish working from inactive satellites remains untested. Feature ranking and measured relationships with the target will be reported after modeling.
