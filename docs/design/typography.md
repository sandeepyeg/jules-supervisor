# Typography decision

## Selected pairing

Use **Poppins** for the public site and private operator interface, including headings, navigation, form controls, task titles and body text. Use **IBM Plex Mono** for literal code, diffs, logs, command examples and technical identifiers. The user explicitly preferred Poppins and similar rounded geometric faces; this decision supersedes the initial IBM Plex Sans recommendation.

The current stylesheet previously named Inter without loading it. No `@font-face` files or remote font stylesheet existed, so the actual rendering depended on installed/system fonts. This change bundles real font files and uses the same typography on both surfaces.

## Research and alternatives

| Option | Fit for this product | Decision |
| --- | --- | --- |
| Poppins | Rounded geometric character; aligns with the user's preference. Wider words need care in narrow navigation and dense task views. | Selected for general UI; avoid thin body weights and excessive heading tracking. |
| IBM Plex Sans + Mono | Coherent technical family with sans/mono variants. A strong alternative for an information-dense developer tool. | Keep Mono for literal technical content; general Sans declined in favour of user preference. |
| Public Sans | A restrained option used by the U.S. Web Design System for digital interfaces. | Viable alternative, less aligned with the rounded direction requested. |
| Inter | Designed for interfaces with useful text/display features. | Viable, but using another fallback declaration would not fix the missing-font problem or establish the preferred character. |
| Geist Sans + Mono | Developer-oriented sans/mono family. | Viable alternative; no need for a third general-purpose family. |

Sources reviewed:

- [Poppins upstream](https://github.com/itfoundry/Poppins) and [OFL notice](https://github.com/google/fonts/blob/main/ofl/poppins/OFL.txt).
- [IBM Plex typeface and subfamilies](https://www.ibm.com/design/language/typography/typeface/) and [Mono license](https://github.com/IBM/plex/blob/master/packages/plex-mono/LICENSE.txt).
- [USWDS typography](https://designsystem.digital.gov/typography/).
- [Inter](https://rsms.me/inter/) and [Geist](https://vercel.com/font).
- [Fontsource Poppins distribution](https://fontsource.org/fonts/poppins/use).

These are a source review and a product design decision, not comparative participant research or a claim that any font guarantees accessibility. Existing government design standards do not require this independent product to copy a government identity.

## Scale and usage

- Body and inputs: 16px, weight 400, default line-height 1.6.
- Labels/navigation/buttons: weight 500–600. Keep important form inputs at 16px on mobile.
- Page headings: weight 600, restrained tracking; existing responsive heading sizes remain.
- Strong/task-title emphasis: 700. The application uses the actual bundled 400/500/600/700 weights rather than requesting unsupported intermediate weights.
- Code/diffs/logs: IBM Plex Mono 400, about 14px for the main diff/log regions; operator ligatures disabled so punctuation stays literal. Long code lines scroll inside their container.
- Task status, errors and action labels remain ordinary readable Poppins text, not monospace decoration.
- Only Poppins 400 italic is bundled for occasional emphasized prose. No light or black faces are downloaded.

## Local distribution and privacy

Source font copies live in `docs/design/assets/fonts/`; distribution copies in `web/src/public/assets/fonts/` are kept byte-identical. The shared `styles.css` imports the local font stylesheet so both builds use the same fonts. `font-display: swap` preserves visible fallback text during loading, and both families have system fallback stacks.

The distribution contains Latin and Latin Extended subsets: Poppins 400/500/600/700 normal and 400 italic, plus IBM Plex Mono 400. Unicode ranges select needed subsets. This is not a claim of complete language coverage; additional scripts use system fallback until explicitly supported and tested.

`source.json` pins Fontsource package versions, file sizes and SHA-256 checksums. Both original OFL notices are retained, with a combined license file linked in the public footer and referenced by the private HTML. These notices must accompany distributed font copies. This does not choose a license for the application itself.

There are no runtime Google Fonts, Fontsource, unpkg, tracking or CDN requests. The upstream download was performed during development; font files ship with the builds. No new npm dependency is required.

## Verification

Check actual font loading and form-control inheritance, not just the CSS family name. Build both artifacts; preserve the public import boundary; run component and browser suites at desktop/390/320; verify navigation and long task titles wrap, diff scroll remains local and fallback rendering remains usable. Browser font-load failure or a missing font asset must not hide text or block tasks. Review screen-reader and zoom behaviour separately; automated checks do not certify accessibility.

Implementation checks passed in the shared checkout: TypeScript check, both production builds, 52 component tests, 15 private browser tests and 12 public browser tests at desktop/390/320. Public browser tests explicitly load Poppins 400/600 and IBM Plex Mono, verify local font resources, and check font-license delivery. Browser visual inspection confirmed the Poppins heading/body appearance and the revised two-green ribbon icon in the public header. Screenshots were regenerated by the existing suites. These changes remain committed separately from the four initial implementation slices; no deployment or live M5 execution was performed.
