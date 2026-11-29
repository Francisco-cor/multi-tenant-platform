# Translations and language policy

The project uses English as the canonical language for its public entry points and generalist guides, with Spanish maintained where it is useful. This page defines which document is authoritative, how to add a translation, and when a translation is stale.

## Language by surface

| Surface                          | Canonical language   | Current state                                                                 | Rule                                                                                                                          |
| -------------------------------- | -------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Root README                      | English              | [`README.md`](../README.md) with [`README.es.md`](../README.es.md) mirror     | Update both in the same pull request when claims, quickstart, or links change.                                                |
| Generalist guides                | English              | `CONFIGURATION.md`, `EXTENDING.md`, `TRANSLATIONS.md`                         | English is required. A Spanish translation is optional and becomes a mirror when added.                                       |
| Documentation index              | Spanish-first        | [`docs/README.md`](README.md)                                                 | May stay Spanish. English canonical guides need an English title and one-line summary in the index.                           |
| Runbooks and failure scenarios   | Spanish allowed      | [`docs/runbooks`](runbooks) and [`docs/failure-scenarios`](failure-scenarios) | Spanish-first for operational speed. Each new or materially changed runbook needs a one-line English summary in the index.    |
| Architecture and ADRs            | Spanish-first legacy | [`docs/architecture`](architecture), [`docs/adr`](adr)                        | New generalist or security-relevant content should be English. When a legacy page changes materially, add an English summary. |
| Code, identifiers, configuration | English              | Repository-wide                                                               | Do not translate code, environment variable names, commands, paths, or API fields.                                            |

The goal is not to translate every file. The goal is that a reader who only reads English can understand the product, run it, configure it safely, and find an English summary of any operational procedure.

## UI locales

The product interface has its own small catalog, separate from the documentation corpus:

- [`apps/web/lib/i18n.ts`](../apps/web/lib/i18n.ts) holds the `en` and `es` messages and the locale resolver. English is the source catalog; the Spanish object is typed as `Record<MessageKey, string>`, so a missing key fails `pnpm typecheck` before review.
- [`apps/web/lib/locale.ts`](../apps/web/lib/locale.ts) resolves the request locale from the `platform_locale` cookie, then `Accept-Language`, then `DEFAULT_LOCALE`.
- `SUPPORTED_LOCALES` controls which compiled locales the deployment offers. Unknown values are ignored and never produce a blank interface.

The signed-in shell, sign-in page, invitation acceptance page and tenant 404 page read from this catalog. Domain pages (orders, inventory, files, members, dashboard body) remain Spanish-first and are tracked as remaining work; do not describe the UI as fully bilingual until they are migrated. When you migrate a page:

1. Add keys to both catalogs in the same change; never leave the Spanish catalog without a value.
2. Pass user data as interpolation variables (`{tenant}`, `{email}`), never concatenate translated fragments.
3. Keep accessibility text (`aria-label`, skip links, error alerts) in the catalog too.
4. Add or update a unit test in [`apps/web/lib/i18n.test.ts`](../apps/web/lib/i18n.test.ts) when you add a locale or a resolution rule.

This catalog is not a translation of a document, so the staleness and header rules above do not apply to it. It follows the code review rules: both locales change together and the type checker enforces key parity.

## Adding a translation

1. Open an issue or pull request that names the canonical document and the target language. Check that no existing translation is already in progress.
2. Copy the canonical document. Preserve headings, tables, code blocks, command lines, environment variable names, file paths, and link targets. Translate prose only.
3. Add a header immediately below the title:

   ```text
   > Canonical: [README.md](README.md) · Last synced: YYYY-MM-DD · Source commit: <short-sha>
   ```

   Use the canonical document's path relative to the translated file.

4. Update both language indexes: the English entry if one exists, and the Spanish index in [`docs/README.md`](README.md). Keep the same description in both places.
5. Keep internal links working. Relative links usually stay identical when the translated file sits next to the canonical one. Do not point a translation at a translated copy of a different document unless that copy exists.
6. Run `node scripts/check-docs-links.mjs` and format the Markdown with the repository's Prettier configuration.
7. In the pull request, state the source commit and whether the translation was reviewed by a fluent speaker. For security, legal, or licensing text, require a human review; do not ship an unreviewed machine translation.

Translation filenames use the canonical basename plus the language suffix, matching `README.es.md`: for example `CONFIGURATION.es.md` if a Spanish guide is added. Use lowercase, two-letter suffixes unless a regional variant is genuinely needed.

## Staleness rules

A translation is a snapshot, not a second source of truth. The canonical document wins when they disagree.

- **Same pull request:** required when the canonical change affects security posture, configuration defaults, production requirements, quickstart commands, license, support channels, or product claims.
- **Within 14 days:** expected for ordinary prose changes, typo fixes, and link repairs.
- **Stale at 90 days or one tagged release:** whichever comes first. Add `> Translation status: stale` below the header and open an issue to refresh it.
- **Broken links or removed sections:** fix or mark stale in the same pull request that breaks them. A link checker failure is not a substitute for checking that the mirrored section still exists.

A reviewer should compare headings and code blocks, not only prose. The link checker validates paths, not semantic parity, and Prettier validates formatting, not freshness.

When a translation is retired, remove it from the indexes and add a note to the canonical document if external links may still point to the old path. Do not leave a stale translation silently in place.

## Ownership

Maintainers own the language policy and the canonical documents. A translation contributor owns the snapshot until the next material change, but maintainers can mark it stale or remove it when it misrepresents the project.

Reviewers should reject:

- A translation that changes numbers, defaults, security requirements, or claims.
- New env vars or commands invented during translation.
- A Spanish mirror updated without the corresponding English source.
- A "translation" that is only a machine-translated first draft for security or legal content.

## English index summaries

[`docs/README.md`](README.md) is the public index. It may remain Spanish, but every English canonical guide must be listed with an English title and a one-line summary so an English reader can navigate without reading the whole page.

For Spanish-first runbooks and architecture pages, add one English sentence to the index entry when the page is created or materially changed. The sentence should say what the procedure is for and when to use it, not duplicate the whole document.

## Related documents

- [`README.md`](../README.md) and [`README.es.md`](../README.es.md)
- [`docs/README.md`](README.md)
- [Documentation link checker](../scripts/check-docs-links.mjs)
- [Configuration reference](CONFIGURATION.md)
- [Extending the platform](EXTENDING.md)
- [Glossary](glossary.md)
