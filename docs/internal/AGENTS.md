# Architecture and feature records

Specify the user outcome, scope, acceptance cases, and open decisions. Capture alternatives and the reason for the selected design in an ADR. Record what the team deliberately deferred in [.architecture/deferrals.md](.architecture/deferrals.md).

Use the [ADR](templates/ADR.md), [feature](templates/Feature%20Spec.md), or [component](templates/Component%20Spec.md) template. Link existing decisions and identify anything the change would supersede. Review domain and operational impact across tenant/site scope, lifecycle, finance, and access before approving a design.

Find specs with `npm run docs:specs` (title, module and [status](README.md#spec-status) of each) instead of opening the folders; `npm run docs:specs:check` checks the frontmatter.
