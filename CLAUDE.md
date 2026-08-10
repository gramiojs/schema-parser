# @gramio/schema-parser

## Build & Test Commands

- **Build**: `bunx pkgroll`
- **Test**: `bun test`
- **Full schema generation**: `bun run test.ts`
- **Type-check**: `bunx tsc --noEmit`
- **Lint/format**: `bunx biome check --write .`

## Release process

Publishing is automated via the `publish.yml` GitHub Actions workflow — there is no local `npm publish` step. Trigger and monitor it with `gh`:

```bash
# 1. bump package.json version, commit, push to origin/main
git push origin main

# 2. kick off the workflow (workflow_dispatch)
gh workflow run publish.yml --repo gramiojs/schema-parser --ref main

# 3. find the run id and watch it until it exits
gh run list --repo gramiojs/schema-parser --workflow=publish.yml --limit 1
gh run watch <run-id> --repo gramiojs/schema-parser --exit-status

# on failure, pull the error lines only (don't dump the full log)
gh run view <run-id> --repo gramiojs/schema-parser --log-failed | grep "error TS"

# confirm the new version landed on npm
curl -s https://registry.npmjs.org/@gramio/schema-parser/latest | jq -r .version
```

The workflow runs `tsc --noEmit` against `tsconfig.json` with `"types": ["bun"]` — if you remove that, CI breaks because `bun:test` is only discoverable through an explicit `@types/bun` reference. The workflow also publishes a GitHub Release tagged `v${version}` and (optionally) JSR; `prepare-jsr.ts` swallows `slow-types-compiler` failures so JSR hiccups don't block npm publish.

## Testing

Every new feature or bug fix must be covered by tests. Run `bun test` to verify before finishing.

## Code Style

- Formatter: Biome with **tab** indentation, **double quotes**
- Strict TypeScript (`strict: true`)
- ESModule with `verbatimModuleSyntax`
- Use `.ts` extensions in imports

## Architecture

```
Telegram Bot API HTML (api.html) + currencies.json (parallel fetch)
        ↓
  cheerio parsing
        ↓
  parseNavigation() → NavItem[]
        ↓
  parseSections() → ParsedSection[]
        ↓
  parseLastVersion() → Version
        ↓
  toCustomSchema(version, sections, currencies?) → CustomSchema
      ├─ tableRowToField() for each table row
      │   ├─ parseTypeText() for type info
      │   ├─ sentence parser for defaults/constraints/enums/return types
      │   ├─ ISO 4217 → reference(Currencies)
      │   ├─ "after entit(y|ies) parsing" → semanticType: "formattable"
      │   ├─ "More information on Sending Files" → one_of: [reference(InputFile), string]
      │   └─ "update type" in Array of String → semanticType: "updateType" on arrayOf
      ├─ applyFormattableSiblings(fields, mode) — structural formattable detection
      │   ├─ mode "method": ${key}_entities OR ${key}_parse_mode → formattable
      │   ├─ mode "object": ${key}_parse_mode ONLY (avoids false positives on response types)
      │   └─ both modes: bare `parse_mode` → the string field it is documented under
      ├─ resolveReturnType() for methods
      ├─ MARKUP_NAMES regex → semanticType: "markup" on ObjectWithFields
      ├─ "InputFile" section title → ObjectFile (type: "file")
      └─ currencies[] → synthetic ObjectWithEnum appended to schema.objects
        ↓
  JSON output: custom-schema.json
```

### Key Modules

- `src/parsers/sentence.ts` — Sentence-based description parser (tokenizer, patterns, extractors)
- `src/parsers/types.ts` — Type system: Field interfaces, type parsing, return type resolution
- `src/parsers/archor.ts` — HTML section parsing (anchors, tables, oneOf)
- `src/to-custom-schema.ts` — Converts ParsedSection[] to CustomSchema; injects semantic markers
- `src/index.ts` — Main entry, exports, getCustomSchema()

### Semantic Markers

#### Object level (`schema.objects`)

| `type` | When | Purpose |
|---|---|---|
| `"file"` | Object name is `InputFile` | Generators define the concrete upload type (e.g. `Blob`) here |
| `"enum"` | Injected for `Currencies` | `values: string[]` of ISO 4217 codes — generators emit a string union |
| `semanticType: "markup"` | Name matches `*Markup`, `ReplyKeyboardRemove`, `ForceReply` | Build a `ReplyMarkup` union without hardcoding names |

#### Field level (`Field` union)

| Pattern | Result |
|---|---|
| `InputFile` link in type | `type: "reference", reference.name === "InputFile"` |
| `InputFile or String` in type | `one_of: [reference(InputFile), string]` |
| String field + "More information on Sending Files" in description | `one_of: [reference(InputFile), string]` |
| String field + "ISO 4217" in description | `type: "reference", reference.name === "Currencies"` |
| String field + "after entit(y\|ies) parsing" in description | `semanticType: "formattable"` |
| String field + `${key}_parse_mode` sibling (objects) | `semanticType: "formattable"` |
| String field + `${key}_entities` or `${key}_parse_mode` sibling (methods) | `semanticType: "formattable"` |
| String field directly above a bare `parse_mode` sibling | `semanticType: "formattable"` |
| Array of String + "update type" in description | `arrayOf.semanticType: "updateType"` |

#### Why `_parse_mode` only for objects

Response objects (e.g. `Message`) have `*_entities` siblings but never `*_parse_mode` — Telegram already parsed the text server-side. Input objects (e.g. `InputPollOption`) and method parameters have `*_parse_mode` because the client chooses the format. Using `_parse_mode` as the discriminator for object-level detection avoids marking response fields as formattable.

#### Why formattable detection must stay structural

Descriptions get reworded; `parse_mode` siblings don't. Bot API 10.1 changed `editMessageText.text` from "after entities parsing" to the singular "after entity parsing" and `@gramio/types` v10.1.0 shipped `SendMessageParams.text: string | { toString(): string }` alongside `EditMessageTextParams.text?: string` — the same text field formattable in one method and not in the other.

The description regex is now only a redundant signal. 27 of the 48 formattable fields in Bot API 10.2 (every `send*`/`InputMedia*`/`InlineQueryResult*` caption, `sendMessage.text`, `editMessageText.text`, `InputChecklist.title`, …) have no prefixed sibling and used to rest entirely on that phrase; they are all covered structurally now. Telegram documents the formattable field directly above the `parse_mode` that formats it — true for all 48 occurrences — so the bare sibling claims the preceding string field (skipping any `MessageEntity[]` siblings in between). When two string fields precede a bare `parse_mode`, the nearest one wins rather than nothing being marked: under-marking rejects valid `FormattableString` input for users, over-marking only widens an input type.
