# Website instructions

Read and follow the parent `product/AGENTS.md` first.

## Visual restraint

- Default to typography and whitespace. Do not add horizontal rules, bordered cards, section dividers, or decorative boxes unless they communicate a necessary grouping that spacing cannot.
- Do not add eyebrow or kicker text above a heading when it merely repeats the page or section name.
- Reuse existing typography, links, and layout before writing page-specific CSS. Do not invent a new card, grid, or navigation pattern simply to present a short group of links.
- Shared components may add visual chrome by default. Opt out when that chrome does not serve the page rather than accepting it automatically.
- Preserve existing visual elements when editing an established page unless the task calls for a redesign.

## Journeys

- Every `layout: journey` article opens with the article hero: pass `hero={props.hero}` to its journey component and render `hero(intro)` first, with the journey's introduction (title removed) as `intro` if it has one before its first chapter. Do not give a journey its own cover, title or byline; `tests/journey-hero.test.ts` enforces this.
