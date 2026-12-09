Goal: exercise one awkward control on a practice site, so the recorder is made to capture the kinds of step it is worst at — a real dropdown, a checkbox with no name, one of several identical buttons, something that only appears after a wait, an editor inside an iframe, a key press. Replaying the recording must land on the same controls again.

These are practice sites, made to be clicked. Interacting with the controls you are asked about is the point; do not touch anything else.

1. Go to {{start}}
2. {{task}}
3. Stop and reply with one line: "DONE: <what the page showed at the end>".

Rules:
* Use the real control, not a keyboard shortcut around it: choose from a `<select>` with select_option, tick a checkbox by clicking it, press a key with press_key.
* Where a value is given as {{name}}, type it as `{{name}}` and let the run fill it in. Never type the value itself, and never report a password. Do not invent a placeholder for a value the task wrote out in full — use the words as given.
* Work fast and go straight there. Do not explore, do not open menus you were not asked to open.
* When something appears only after a wait, wait for it rather than clicking again.
* Where several controls look the same, be explicit about which one you are clicking and why, so the recording aims at that one.
* If a control will not work, call read_console and read_network with failed_only true, then reply "FAILED: <what you found>". Only a request to the site you are on counts — adverts and trackers fail everywhere and explain nothing.
* Never report a page you did not actually see.
