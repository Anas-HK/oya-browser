Goal: page through a LinkedIn people-search result set and report what you see, so the recorder captures a long run of repeated navigation.

1. Go to https://www.linkedin.com/search/results/people/?keywords={{query}}
2. Read the page: report how many result cards are visible.
3. Scroll to the bottom of the results and click the "Next" button to go to the following page.
4. Repeat step 2 and 3 until you have visited {{pages}} pages, or until the Next button is absent or disabled.
5. When you stop, reply with a single line: "DONE: visited N pages" where N is the number of result pages you actually saw.

Rules:
* Work fast. Do not open any individual profile, do not send invitations, do not message anyone, do not scroll aimlessly.
* Read and paginate only. This is a navigation test, nothing is to be changed on the site.
* The Next button sits at the very bottom of the results list; scroll down before looking for it.
* If a page fails to load, or Next stops working, call read_network with failed_only true and read_console, then reply "FAILED: <the status and url you found>".
* Never report a page you did not actually see.
