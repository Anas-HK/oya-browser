# What each round of the matrix was measuring

Every round is the same ten flows recorded and then replayed with healing off, so a
shortfall names the step the recorder got wrong. What changed between rounds matters
more than the numbers: a round measures the code that was loaded when it ran.

| Round | Loaded | What it showed |
|:---|:---|:---|
| 1–3 | pre-fix code, stale server | Measured code that was no longer on disk. Discarded; the build-provenance check (server uptime against file mtimes) exists because of these. |
| 4–5 | recorder records all 15 actions; authoritative click-time handles | Recordings stopped losing tab switches, coordinate clicks and typed keys. |
| 6 | shared `handles.cjs`; `stableTarget` drops per-visit query | Amazon pagination stopped aiming at the previous visit's link. |
| retry | `clickedTheRight` delegates to `contradicts` | amazon 8/8 clean. airbnb, ebay, reddit, stackoverflow parked as `needs_attention` — read at the time as anti-bot. |
| 7 | recorder drops the redundant start step | The parks were ours, not the sites': see below. |

## What the `needs_attention` parks actually were

A recording's first step was the page the browser happened to be on when the run
started, because `startRun` records it so a replay begins in the same place. When the
run's own first act is a navigate, that step is not context — it is wherever the
previous leg left the browser. eBay's record leg ended on a 403 challenge page, so
every later replay went there first, met eBay's CAPTCHA at its first checkpoint, and
parked before ever reaching its own site. Three legs — airbnb, ebay, reddit — reported
`needs_attention` at 5.0s, 11.9s and 5.0s, all three with the browser still showing
`ebay.com/sch/i.html?_nkw=mechanical+keyboard`.

Fixed in `recorder.ts` (`dropRedundantStart`): a run that navigates as its first act
read nothing from the page it started on, so that step is dropped. A run that clicks or
types first keeps it.

Round 7 runs with that fix. It does **not** carry the prompt change made after it
started (`press_key` no longer offered as a way to move the page), which the edge-case
matrix is the first to exercise.

## What else the parks turned out to be

`stackoverflow` parked on `captcha` four times in a row while the browser sat on
`stackoverflow.com/questions/tagged/playwright?sort=Newest` — an ordinary question
list. Stack Overflow keeps a reCAPTCHA on its pages for the sign-in form and for
scoring the visit, and the detector reported any reCAPTCHA iframe as a challenge to
solve. A widget nobody is being asked about is now read as `invisible`, which is the
flag the checkpoint already had for "present, but not blocking".

The sign-in detector was checked for the same fault and does not have it: across ten
sites and four rounds the only `login` park was on a real sign-in page (Availity's).
Its detection is left alone.

## Reading a leg

* `outcome` — `replayed n/total steps` is the only clean result. `needs_attention: <reason>`
  names the checkpoint that parked it; `failed-by-agent` is the agent's own FAILED line.
* `scene` — where the browser was and which requests the site refused, captured when a
  leg ends badly, scoped to that leg.
