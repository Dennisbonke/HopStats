# Explorer roadmap

| Milestone | Status |
| --- | --- |
| M10.1 — Explorer foundation | Accepted |
| M10.2 — Advanced Beer Explorer | Accepted |
| M10.3 — Beer Details & Check-in History | Implemented; independent review and acceptance pending |
| M10.4 — Breweries & Styles Explorer | Planned; outside M10.3 scope |
| M11.5.1 — Style Completion Foundation | Implemented; includes the approved 282-style baseline |
| M11.5.2 — Extended Style Completion | Merged into master |
| M11.1.1 — Drill-down Infrastructure and Check-in Explorer | Merged in PR #94 |
| M11.1.2 — Interactive Analytics Charts | Merged in PR #97. Acceptance and deployment are tracked separately |
| M11.1.3 — Dashboard, Entity-detail and Analytics Overview Integration | Implemented, pending independent review and acceptance |
| M11.2 — Entity Comparisons | Planned |
| M11.3 — Correlation Analysis | Planned |
| M11.4 — Advanced Filtering | Planned |
| M11 epilogue — Integration and Polish | Planned |

The [Style Completion foundation and extension](style-completion.md) preceded
M11.1. See the [Check-in Explorer and drill-down guide](checkin-explorer.md)
for M11.1.1 and the [interactive chart contract](analytics.md#interactive-chart-selections-m1112)
for M11.1.2. The [entity discovery overview](analytics.md#entity-discovery-m1113)
and [Dashboard and detail integration](checkin-explorer.md#dashboard-and-detail-drill-downs-m1113)
cover M11.1.3.

See [M10.2](explorer-m10-2.md) and [M10.3](explorer-m10-3.md) for contracts,
import limitations and remaining manual acceptance. This file records the
Explorer milestones only; implementation is not acceptance or deployment.


## Maintenance after M11.1.2

The [post-M11.1.2 maintenance change](post-m11-maintenance.md) covers inventory
location summaries, import history, link and form consistency, catalogue
provenance and calendar export freshness. It is a standalone maintenance change
between M11.1.2 and M11.1.3.

## Backlog after M11

Audit frontend linting best practices after M11 and before M12. PR #99
establishes the current type-aware ESLint and React Hooks baseline.

## M12 Settings and Customization backlog

**I05 — Configurable indefinite-storage dates.** Allow each account to opt in
to one or more explicitly configured sentinel dates. The feature starts
disabled. Keep the date originally imported and recognize configured dates
retroactively without reimport. Matching records display an indefinite-storage
indicator and are excluded from suspicious-date warnings and expiry countdowns.
Apply normal date validation to other records. For example, an account could
choose `2100-01-01` for explicitly indefinite, humorous distant dates or beers
set aside for long-term cellaring. This classification expresses the account
owner's intent and carries no product shelf-life guarantee.
