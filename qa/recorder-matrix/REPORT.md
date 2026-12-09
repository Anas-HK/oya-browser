# What each round measured is in ROUNDS.md; what it found is in FINDINGS.md.

## Round 8 — the ten live sites, every fix loaded
| Site | Recorded | Unaimable | testId | role | text | css | Record | Replay | Replay outcome |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|:--|
| airbnb | 5 | 0 | 0 | 0 | 0 | 1 | 20.9s | 15.6s | replayed 5/5 steps |
| amazon | 8 | 0 | 0 | 0 | 2 | 0 | 118.3s | 116.0s | replayed 8/8 steps |
| ebay | 5 | 0 | 0 | 0 | 0 | 2 | 139.0s | 61.2s | failed |
| github | 4 | 0 | 0 | 0 | 0 | 3 | 29.0s | 17.5s | replayed 4/4 steps |
| hackernews | 3 | 0 | 0 | 0 | 0 | 2 | 11.7s | 8.5s | replayed 3/3 steps |
| linkedin | 8 | 0 | 3 | 0 | 0 | 0 | 20.7s | 25.0s | replayed 8/8 steps |
| mdn | 7 | 0 | 0 | 0 | 0 | 1 | 43.1s | 23.3s | replayed 7/7 steps |
| reddit | 2 | 0 | 0 | 0 | 0 | 1 | 58.5s | 36.8s | replayed 2/2 steps |
| stackoverflow | 16 | 0 | 0 | 0 | 0 | 10 | 264.6s | 111.8s | replayed 16/16 steps |
| wikipedia | 3 | 0 | 0 | 0 | 0 | 2 | 11.8s | 10.6s | replayed 3/3 steps |

## What stopped each replay

**ebay** — Step 3 of 5 (click) failed: a[href="https://www.ebay.com/sch/i.html?_nkw=mechanical+keyboard&_pgn=2"] no longer points at "2" — the page has changed

**stackoverflow** (recording) — FAILED: 400 https://ssp.wp.pl/v1/sync/smart/uid

## Edge cases — eleven awkward controls, as first run
| Site | Recorded | Unaimable | testId | role | text | css | Record | Replay | Replay outcome |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|:--|
| add-remove | 5 | 0 | 0 | 0 | 3 | 1 | 15.2s | 16.3s | replayed 5/5 steps |
| checkboxes | 3 | 0 | 0 | 0 | 0 | 2 | 12.0s | 8.2s | replayed 3/3 steps |
| dropdown | 3 | 0 | 0 | 0 | 0 | 2 | 12.9s | 4.9s | replayed 3/3 steps |
| dynamic-loading | 3 | 0 | 0 | 0 | 1 | 0 | 11.7s | 16.3s | failed |
| iframe-editor | 2 | 0 | 0 | 0 | 0 | 0 | 17.4s | 4.8s | replayed 2/2 steps |
| js-dialogs | 3 | 0 | 0 | 0 | 1 | 0 | 18.7s | 3.7s | failed |
| key-presses | 23 | 0 | 0 | 0 | 0 | 1 | 126.1s | 31.2s | failed |
| login-form | — | 0 | 0 | 0 | 0 | 0 | 2.6s | — | not run |
| saucedemo-cart | — | 0 | 0 | 0 | 0 | 0 | 2.6s | — | not run |
| shadow-dom | — | 0 | 0 | 0 | 0 | 0 | 4.9s | — | not run |
| sortable-table | 6 | 0 | 0 | 0 | 0 | 0 | 68.7s | 11.6s | replayed 6/6 steps |

## What stopped each replay

**dynamic-loading** — Step 3 of 3 (wait) failed: Timeout

**iframe-editor** (recording) — FAILED: TinyMCE is in read-only mode because you have no more editor loads available this month.

**js-dialogs** — Step 2 of 3 (handle_dialog) failed: No dialog is open

**js-dialogs** (recording) — FAILED: Uncaught Error: prompt() is not supported. (https://the-internet.herokuapp.com/javascript_alerts:49)

**key-presses** — Step 14 of 23 (click) failed: no element matching ""

**key-presses** (recording) — FAILED: The input control does not respond to press_key actions (ArrowLeft and Enter produce no result on the page), and no site errors were logged in the console or network.

**sortable-table** (recording) — FAILED: The table headers cannot sort the table because the page's inline JavaScript that initializes tablesorter has a syntax error (missing closing `});` in the `$(function(){` block), so no click handlers are attached

## The three edge cases re-run after the bugs they found were fixed
| Site | Recorded | Unaimable | testId | role | text | css | Record | Replay | Replay outcome |
|:--|--:|--:|--:|--:|--:|--:|--:|--:|:--|
| dynamic-loading | 3 | 0 | 0 | 0 | 1 | 0 | 11.5s | 8.2s | replayed 3/3 steps |
| key-presses | 4 | 0 | 0 | 0 | 0 | 1 | 19.5s | 11.5s | replayed 4/4 steps |
| sortable-table | 10 | 0 | 0 | 0 | 0 | 0 | 63.1s | 27.6s | replayed 10/10 steps |

## What stopped each replay
