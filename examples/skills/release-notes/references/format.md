# Release notes format

```markdown
## <version> — <date>

### Breaking changes

- What changed and what the user must do (abc1234)

### Added

- One line per user-visible addition (def5678)

### Changed

- One line per behaviour change (0123abc)

### Fixed

- One line per fix (456def0)
```

Rules of the shape:

- Omit a section that has no entries; an empty heading is noise.
- The version comes from the tag being released, or `Unreleased` when there is no tag yet.
- The date is the release date in `YYYY-MM-DD`, not the date of the last commit.
- The commit hash is short (seven characters) and goes in parentheses at the end of the line.
