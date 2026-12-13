# Post-M11.1.2 maintenance

- **I01** Location detail summaries separate the hierarchy path, record count
  and quantity with middle dots. Tree rows continue to use separate grid or flex
  elements, and inventory allocation summaries retain their allocation counts.
- **I02** Import history uses a table at card content widths of 55rem or more.
  At smaller widths it shows a list of imports with date and status, source,
  wrapping filename and grouped counts. CSS displays one layout at a time,
  including for assistive technology. Both layouts use the same history and
  preserve all counts, error summaries and export timestamps when available.
- **I05** Indefinite-storage dates are deferred to the [M12 backlog](roadmap.md#m12-settings-and-customization-backlog).
- **I06** The shared Style Completion header shows version and verification
  date beside completion statistics. Catalogue provenance expands to show both
  checksums, source metadata, verification and reconstruction details. The
  Reddit announcement link is extracted from the stored reference using its
  specific HTTPS host and announcement path. Other provenance text is rendered
  as text.
- **I07** Check-in export time is optional. See the [import contract](imports.md#optional-check-in-export-generation-time)
  and [calendar coverage contract](analytics.md#check-in-export-coverage).

## Link patterns

| Pattern | Treatment |
| --- | --- |
| Plain internal and Router content links, entity cross-links, Dashboards and Inventory calls to action such as Open Inventory | Shared underlined content states. The existing visited token accounts for Open Inventory's purple color. |
| External Untappd links and catalogue references | Shared content states. Canonical item URL checks and safe external destinations. |
| Explorer table and Style Completion entity links | Explicit `.content-link` opt-in for classed links. Explorer row hit targets retain their focus outline. |
| Shell, Explorer, section tabs and completion tabs | History-independent navigation with current-page semantics and green indicators. Shell hover retains the current accent. |
| Detail, Explorer and milestone return links and breadcrumb-like catalogue links | Shared underlined return-link treatment with history-independent navigation colors and focus. |
| Analytics drill-down and inventory/dashboard button links | Shared button states and focus. Existing location size variant stays compact. |
| Dashboard, milestones and Explorer linked cards and rows | Dedicated card/row surfaces with visible focus. Row entity text retains its content affordance. |
| Diagnostic and CSV download anchors | Scripted downloads use temporary anchors. Their visible controls are buttons. |

Unclassed content anchors get semantic link colors by default. If a content
link needs a layout class, add `.content-link` and leave text color and
decoration to the shared stylesheet. Keep component styles for surfaces with
their own visual role.

## Form groups

Shared tokens set the label-to-control gap and the gap between adjacent fields.
Check-in Explorer numeric fieldsets use an inner stack with their existing
legends and related checkboxes. Expanded option pickers and top-level date
filters use the same field gap. Beer, brewery and style filters retain their
sidebar and options; beer range and date pairs reuse the label gap and retain
their wider two-column layout.

Reporting filters, inventory allocation editors, location forms, Style
Completion controls, import cards and milestone forms reuse the shared tokens.
Search and sort bars keep their compact horizontal wrapping behavior. Dense
checkbox lists and chips, inventory action rows, and the standalone login
form retain their own spacing for their interaction targets and structure.
