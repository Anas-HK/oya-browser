---
name: oya-browser
description: Use Oya Browser when the user asks to open, read, compare, fill in, test or screenshot a website. It gives you a real Chrome browser in Oya Cloud, separate from the user's own browser, that the user can watch live and take over.
---

# Oya Browser

Oya Browser gives you a real Chrome browser in Oya Cloud. It is a browser of its own on the user's Oya account: it does not use the user's own browser, profile, cookies or open tabs. The user can watch it live and take over at any time. You drive it by page structure, not selectors: read the page as markdown with numbered elements, then act on the numbers.

## Setup (once)

The plugin's tools (`oya`) need the user to sign in to their Oya account once, through `/mcp` in Claude Code. There is nothing to install.

If the tools are missing, ask the user to finish that sign-in and start a new session.

## Tools

Ten tools on one cloud browser that starts itself on the first call (up to 2 minutes) and stops when idle.

1. `open_tab(url)` to start; the person gets a live view of it. `navigate(url)` loads a URL in your tab, and takes `"back"` or `"forward"`.
2. `analyze_page()`, then act: `click(element_id)`, `type(element_id, text)`, `press_key(key)`, `scroll(direction, amount?)`.
3. `analyze_page()` again after anything that changes the page. Element ids are reassigned on every analysis.
4. `wait_for(text?, url?, network_idle?)` for slow pages, `screenshot()` to look, `list_tabs()` then `open_tab(tab_id)` to switch tabs.
5. Dialogs are dismissed for you with Cancel and reported in the result. If the person needs to accept one, tell them.

## Reading analyze_page

A header (url, title, viewport, scroll position, element counts), the page as markdown with elements inline, then an index split into visible and off-screen:

```
[#9 input:text placeholder="Search"]   → type(9, "query")
[#13 button "Search"]                  → click(13)
[#4 link "Pricing" → /pricing]         → click(4)
```

Off-screen elements need a `scroll` first. While a modal is open, the analysis is scoped to it.

## Patterns

- **Forms**: type into each field, click submit, then analyze to confirm it worked.
- **Dropdowns**: click to open, analyze, click the option.
- **Infinite scroll**: `scroll("down", 800)` returns a fresh analysis.

## Extract data from pages into rows

1. Agree the columns with the person before you start.
2. `open_tab(url)` on the first page.
3. `analyze_page()` and take one row per item, using only what the page shows.
4. For more items, `scroll("down")` or `click` the next-page link, `wait_for` the new content, then analyze again.
5. Stop at the count the person asked for, or when a page adds no new rows. Drop duplicates.
6. Return the rows in the agreed columns, with the source URL of each, the row count, and any field left empty because the page did not show it.

## When a person is needed

- If a site asks for a sign-in, a human check or a one-time code, stop and ask the person to do that step themselves in the live view, then carry on.
- Never type a password or code unless the person gave it to you for that site in this conversation.
- Work only on sites and accounts the person is allowed to use.

## Rules

1. Analyze before acting; never guess an element id.
2. Re-analyze after every page change.
3. Navigate straight to URLs instead of clicking through menus.
4. "Element not found": the ids are stale, analyze again. A page that won't load: retry `navigate` once, then `wait_for` or take a screenshot.

Docs: https://oyabrowser.com/docs
