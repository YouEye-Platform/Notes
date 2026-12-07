# Public release policy

This repository may be published only from an owner-approved curated baseline
or a separately authorized history rewrite. Removing private data from the tip
does not remove it from existing history.

The public project website is informational metadata. The install manifest's
source repository is preserved from the established release line; changing it
requires an explicit source/channel migration, not a documentation cleanup.
Development build entrypoints do not publish, accept credentials, or establish
Stable trust. A public publication requires a separately reviewed
source identity and curated baseline.

`release-manifest.json` uses the product-local release-metadata format only;
it is source-bound product metadata.

A release binds the source git tree, the release version and the SHA-256 digest
of every asset in `product-release.json`. Promotion to another channel copies
the same bytes without rebuilding. Releases are unsigned: integrity comes from
those digests over HTTPS.
Existing tags and assets are immutable.
