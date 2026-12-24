# Auto Core Platform — Internal Documentation Vault

Welcome to the **Auto Core Platform** team documentation vault.  
Open this folder (`docs/internal`) as an [Obsidian](https://obsidian.md) vault, or browse the Markdown files in any editor.

## Vault Structure

```
docs/internal/
├── .architecture/         ← Log of deferred architecture decisions
├── 00-Inbox/              ← Unsorted drafts & quick notes
├── 01-ADR/                ← Architecture Decision Records
├── 02-Feature-Specs/      ← Per-feature specifications
│   ├── Brand/
│   ├── Dashboard/
│   ├── Finance/
│   ├── HR/
│   ├── Inventory/
│   ├── Labor/
│   ├── Platform/          ← Sites, agents & MCP, import, i18n, consent
│   ├── Purchase/
│   ├── Sales/
│   ├── Search/
│   ├── Vehicle/           ← Vehicle data, stock trading, sale documents
│   ├── Vehicles/          ← NoVA, §57a, registration, valuation
│   └── Workshop/
├── 03-Component-Specs/    ← Shared UI & backend component docs
├── 03-Runbooks/           ← Document branding rollout only
├── 04-Database/           ← Schema docs, migration notes, ERDs
├── 05-Runbooks/           ← Operational playbooks & checklists
├── assets/                ← Images, diagrams, attachments
└── templates/             ← Obsidian note templates
```

## Conventions

| Rule | Detail |
|------|--------|
| **New features** | Draft a Feature Spec using the template *before* implementation begins. |
| **Architecture changes** | Record the decision in `01-ADR/` using the ADR template. |
| **Naming** | Use `YYYY-MM-DD-kebab-case-title.md` for ADRs. Feature specs use the feature name. |
| **Tags** | Prefix with module: `sales`, `purchase`, `workshop`, `inventory`, `finance`, `brand`. |
| **Links** | Prefer `[[wiki-links]]` for cross-references inside the vault. |

## Spec status

Every Markdown file in `02-Feature-Specs/` has a `title` and one `status` in its frontmatter. `npm run docs:specs` prints the index, `npm run docs:specs:check` checks it (also in CI). The index is not committed.

| Status | Meaning |
|--------|---------|
| `draft` | Being written, or no acceptance on record. Code may already exist. |
| `proposed` | Complete, waits for a decision. |
| `accepted` | The contract to build against. A named approval, if there is one, is in the text. |
| `implemented` | The feature is on `main`. Single sentences can be outdated: the code decides. Says nothing about legal or expert approval. |
| `superseded` | Replaced; `status-note` names the successor. |
| `reference` | Not a spec: README, notes, guide, evidence, evaluation. |

Use the weakest status you can prove. Details such as "pending legal review" go into the optional one-line field `status-note`.

## Quick-Start

1. Install [Obsidian](https://obsidian.md) (free for local use).  
2. **Open folder as vault** → select `docs/internal`.  
3. Browse [`01-ADR/`](01-ADR/README.md) for past architectural decisions (numbered index).  
4. Use **Ctrl+T** (Templates) to scaffold a new Feature Spec or ADR.
