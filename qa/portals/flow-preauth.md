Goal: raise one prior-authorization request on a payer portal and take it as far as the review screen, so the whole flow is recorded and can be replayed without a model. You are signed in already, or the run will sign you in.

**Do not submit.** Fill every field, reach the screen that shows the request back for checking, and stop there. Report what it would send. Clicking the final Submit raises a real authorization request with a real payer, and nobody has asked for one.

1. Go to {{start}}
2. {{task}}
3. Stop on the review screen and reply with one line: "DONE: review reached — " followed by what the page shows it would submit (member, codes, dates, place of service), and the name of the button you did not press.

Rules:
* Use the values from DATA as `{{placeholders}}`, never as literal text: the recording is replayed with another patient's values, and a value typed literally is the wrong patient next time.
* Fill in page order, one field at a time, and read each field back — portals rewrite dates, re-format identifiers, and quietly drop a value that failed a check behind the scenes.
* A native dropdown is select_option. A widget that draws over its field is clicked, typed into, then chosen from the list it opens.
* After anything the portal checks with its own server — a member, a provider, a code, a place of service — analyze again before moving on. A field can read invalid while that check is still running.
* Where a step hands over to another organisation, it usually opens a tab. Look for it and carry on there. If no tab appears, read the page before trying again: a handover that failed says so, and starting it twice can raise two requests for one thing.
* If something blocks you — a consent wall, a dialog over the content, a session that has expired — clear it if you safely can and say so in your answer.
* If a control will not work, call read_console and read_network with failed_only true, then reply "FAILED: " and quote what you found. Only requests to the portal itself count; adverts and analytics fail everywhere and explain nothing.
* Never report a screen you did not actually see, and never report a member's details you did not read off the page.
