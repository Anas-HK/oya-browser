# What the ten-site matrix found, and what was changed

Each site is walked once by the agent (the recording pass) and the recording is then
replayed with healing switched off, so a shortfall names the step the recorder got
wrong instead of being papered over. Numbers are in `results-round*/`; what each round
was measuring is in `ROUNDS.md`.

## Bugs found and fixed

**1. Every recording began on the page the last run left behind.**
`startRun` records the browser's current page as the first step, so a replay begins
where the recording began. When the run's own first act is a navigate, that step is not
context — it is wherever the previous run happened to stop. eBay's recording pass ended
on a 403 challenge page, and the three legs that followed each went there first, met
eBay's CAPTCHA at their first checkpoint, and parked before reaching their own site.
Read at the time as three sites deploying anti-bot; it was one line of ours.
*Fixed:* `recorder.ts` drops the start step when the first recorded action is a
navigate. A run that clicks or types first keeps it. airbnb went from parked at 5.0s to
4/4 steps in 14.0s.

**2. A reCAPTCHA that is on the page but asks nothing parked the run.**
Stack Overflow keeps a reCAPTCHA on ordinary pages, for its sign-in form and for
scoring the visit. The detector reported any reCAPTCHA iframe as a challenge, so four
legs in a row parked on a question list with nothing to solve.
*Fixed:* `captcha-page.ts` measures the widget. One that is not drawn at a size a
person could answer is reported as `invisible`, the flag the checkpoint already had for
"present, not blocking".

The trade this makes, stated plainly: a real challenge whose widget has not been drawn
yet at the moment the checkpoint looks would be walked past. It then fails at the next
step instead of parking, which hands it to the agent and, through the agent, to a
person — a slower route to the same place. Parking on every widget, by contrast, made
four legs of the matrix unusable and would do the same to any customer on a site that
keeps a reCAPTCHA on its pages.

**3. The fast path aimed at a link target that changes every visit.**
Amazon's "page 2" link carries the visit's own `qid` and `xpid`. Comparing targets
already dropped that noise, but the fast path wrote the target into a CSS selector
verbatim, so it matched the visit it was recorded in and nothing after it.
*Fixed:* `volatileTarget` in the shared handle table. Both the live replay and the
Playwright export pass over a target that carries per-visit noise and use the next
handle down — on Amazon, the link's own `aria-label`. Amazon then replays 8/8 in 116.0s.

What that costs, stated plainly: declining the fast path means each of those clicks
needs a full `analyze_page` first, and on an Amazon results page that is expensive —
14.5 seconds a step against 3.5 elsewhere. Correctness first was the right way round,
but if pagination speed on pages like these matters, the fix is to teach the browser's
own element finder to compare link targets with the per-visit noise dropped — the same
comparison the server already makes — which restores the fast path without bringing the
bug back with it.

**4. A handle that fits several elements picked the first one.**
Three rows with a Delete button each all answer to "Delete", and the matcher took the
first. *Fixed:* `match.ts` reads the handles for a value that fits exactly one element,
and only falls back to an ambiguous handle's first fit when no handle can do better.
The analyzer's container-scoped name (`[data-row="7"] button:text-is("View")`) is now a
handle in its own right, above plain text, and a name the analyzer marked as repeating
is no longer offered as a handle at all.

**5. The agent re-clicked links it had already followed.**
Wikipedia's recording clicked the same article link twice with an Enter in between, and
the replay failed honestly on the second one: the link is not on the page you reach by
following it. A click already reports the url and title it landed on; the agent was not
told to read them.
*Fixed:* two lines in the system prompt — read what the click reports, and move the
page with `scroll` rather than PageDown, which lands on whatever has focus and records
nothing about what was being reached. Wikipedia's recording pass went from 207.4s with
8 steps to 11.8s with 3, replaying 3/3.

**6. `press_key` did nothing at all, for every key that is not a character.**
Two faults, one on top of the other. It always used the path meant for iframes
(Electron's `sendInputEvent`) rather than choosing by where the focus is, the way the
type command chooses by where its target is — and that path reached nothing on an
ordinary page. Underneath it, the CDP path had its own fault: `rawKeyDown`, which is
what a key with no text of its own is normally sent as, never becomes a DOM `keydown`
through Electron's debugger.

Measured on a page that echoes `$(document).keydown`, before and after:

| key | before | after |
|:--|:--|:--|
| ArrowLeft | nothing | `You entered: LEFT` |
| ArrowRight | nothing | `RIGHT` |
| ArrowUp | nothing | `UP` |
| Tab | nothing | `TAB` |
| PageDown | nothing | `PAGE_DOWN` |
| Escape | nothing | `ESCAPE` |

This reaches further than the test that found it: arrow keys are what the agent is told
to use inside a listbox or an autocomplete, which is how half the controls on a payer
portal work, and the recorder was faithfully recording `press_key` steps that had never
done anything. Clearing a field before typing presses Backspace through the same path;
typing 123 and then 456 into one field now leaves 456, as it should. That is checked
rather than claimed as a repair — the script selection that runs before the Backspace
would mask a lost key, so there is no evidence it was ever broken.

**7. A click's recorded handle could be read off a different element.**
The recorder merged the browser's click-time reading over the analysis, but only for
the fields the browser had a value for — so a field the real element lacks was
inherited from whatever the analysis had under that id. A click on a **Start** button
came out recorded as a click on the page's **footer link**, and replayed as one:

    - await page.locator("a[href=\"http://elementalselenium.com/\"]").first().click();
    + await page.getByText("Start", { exact: true }).first().click();

*Fixed:* where the browser has spoken it decides, including about the handles the
element does not have; the analysis still contributes only what the browser never
reports. And a link's target no longer identifies anything that is not a link, in the
matcher and the export alike.

**8. A step with nothing to aim at was recorded as aimable.**
The recorder asked "does this element have any field with something in it", where the
question is "does it have a handle" — a tag and an empty label passed, and the step
failed on replay with nothing even to name: `no element matching ""`. It now asks the
one table that knows.

**9. Typing into an iframe silently did nothing, and there were two keyboards.**
Found while checking the one path the press_key fix had left alone. A second keyboard
existed for iframes, using Electron's `sendInputEvent`, on the belief that CDP keyboard
events do not reach a frame. They do — clicking an input inside an iframe and typing
through CDP puts the characters in it and fires the frame's own `keydown`. What the
frame keyboard did was nothing, in a frame or out of it, so every character typed into
an iframe was dropped without an error. Payer portals put forms in iframes.

*Fixed:* one keyboard. `typeIntoIframe`, `sendCharacter` and `pressInFocusedFrame` are
gone, along with the script that asked where the focus was. Verified on a local page
whose frame echoes its own keydown: typing "hello" now reads `keydown: o | value: hell`,
and an ArrowLeft after it `keydown: ArrowLeft | value: hello`. Both did nothing before.

While collapsing the two, one behaviour of the frame keyboard turned out to be worth
keeping: it sent a line break as the Enter key. The CDP path sent `'\n'` as a character
with no key code behind it, which a textarea takes and a form watching for Enter does
not see. `keyDef` now reads a line break as Enter.

## What the edge-case matrix proves

Eleven awkward controls on practice sites, recorded and replayed. Three are worth
quoting, because they are the fixes above doing their job:

    // one of three identical Delete buttons — aimed by position, not by the name they share
    await page.getByText("Add Element", { exact: true }).first().click();   // x3
    await page.locator("[id=\"elements\"] > button:nth-of-type(2)").first().click();

    // two checkboxes with no label, no id and no name — position is all there is
    await page.locator("[id=\"checkboxes\"] > input:nth-of-type(1)").first().click();
    await page.locator("[id=\"checkboxes\"] > input:nth-of-type(2)").first().click();

    // a native <select>, chosen through the control rather than clicked around
    await page.locator("[id=\"dropdown\"]").first().selectOption({ label: `${vars["dropdown"]}` });

In each case the agent's own answer was right too: "2 Delete buttons left", "the first
checkbox is ticked and the second unticked", "Option 1 selected".

The three legs that failed and were fixed, re-run afterwards:

| case | before | after |
|:--|:--|:--|
| dynamic-loading | replay failed: `wait #finish` timed out, having clicked a footer link | recorded 11.5s, **3/3 in 8.2s** |
| key-presses | agent flailed 126.1s, `FAILED: the input does not respond to press_key`, 23 steps, replay died at step 14 | recorded 19.5s, **4/4 in 11.5s**, agent read LEFT and ENTER correctly |
| sortable-table | `FAILED` with an invented syntax error in the site's script | recorded 63.1s, **10/10 in 27.6s**, answers correct (Bach, Conway) |

Two legs are still blocked by their host rather than by us: the iframe editor is a
TinyMCE cloud instance that has run out of monthly editor loads, and the shadow-DOM leg
asks only for reading, so there is nothing to record — the agent read the shadow root
correctly ("Let's have some different text!, In a list!").

## Not our bug

* **eBay** answers `403` to the search URL the case starts from, on the recording pass,
  before any automation-shaped behaviour. Nothing to fix in the recorder.
* **Availity** returns `400` from its own `auth-routing-api` with `errors:[{error:true}]`.
  That needs Availity or the customer, not us.

## Three things I did not change, and why

**`window.prompt` is not implemented in Electron.** The dialogs leg died on
`Uncaught Error: prompt() is not supported.` — a page that asks for a value that way
breaks under Oya Browser, and a recorded `handle_dialog` for it can never replay ("No
dialog is open"). It cannot be fixed faithfully: a real `prompt()` blocks the page
until it is answered, and nothing in the renderer can block that way. What is possible
is to define it so it returns null — the same as a person pressing Escape — so the
page's own handling runs instead of its script dying. That is a change to what pages
can see about this browser, so it belongs with the anonymity work and the stealth
checks, not in a recorder fix. `prompt()` throwing is itself a loud signature today.

**A run given credentials still parks on the sign-in checkpoint.** Both login legs
parked in 2.6 seconds, before the agent could act, because the checkpoint knows about
persona credentials and not about the values the run was handed. For a replay, parking
is right. For a prompt run, the agent had been given the username and password and
could have signed in — and it also has `request_human` if it gets stuck. Making the
checkpoint hand a sign-in page to the agent when there is an agent is a small change at
one seam (`jobs.ts` builds the checkpoint for both cases), but it changes when a run
asks for a person, which is your call rather than mine.

**The agent invented a cause for a failure.** Asked to sort a table, it reported the
page's own JavaScript had a syntax error with a missing `});`. The page's script is
`$(function(){ $("#table1").tablesorter(); $("#table2").tablesorter(); });` — perfectly
well formed. The control genuinely did not sort, which is the useful half of the report;
the explanation was made up. The prompt now requires a FAILED report to quote what was
seen — the page's message, the refused request, the console line — and forbids
diagnosing the site's code unaided. Whether that holds needs another round to say.

## Worth knowing before the two-minute promise

Replay costs about **3.5 seconds a step** at the current human pacing (from round 8:
6 steps in 19.7s, 4 in 17.5s, 3 in 10.6s). Every page-changing step waits
`REPLAY_SETTLE_MS` (0.9–2.6s) and then runs three detectors as three separate page
evaluations. A 95-step playbook therefore takes five to six minutes, not two.

Two levers, neither taken yet because neither is a bug:
1. **One evaluation instead of three.** The CAPTCHA, sign-in and MFA detectors are
   independent read-only scripts run one after another. Combined into a single
   evaluation per checkpoint they would cost a third as many round trips, with no
   change in behaviour.
2. **Pace by readiness rather than by clock.** The settle pause is a fixed jitter. A
   portal that answers in 200ms waits out the same 0.9–2.6s as one that takes two
   seconds.

A playbook of 30 steps or fewer already fits the promise comfortably.
