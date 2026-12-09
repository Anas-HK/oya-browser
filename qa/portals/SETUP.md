# Signing the three portals in, unattended

Run these yourself: a password or a TOTP seed typed into this session would sit in the
transcript. In Claude Code, prefix a command with `!` to run it here without it passing
through the model, or paste it into your own shell.

`P` is the persona the desktop browser uses, `K` the project key.

    P=apikey-1c9cd64f0e12
    K=<your project key>
    A=http://localhost:3100/api

## 1. One login per portal

Sealed at rest with the same envelope scheme as a TOTP seed, never returned by the API,
never logged — the audit line records the domain and username only.

    curl -s -X PUT "$A/personas/$P/credentials" -H "authorization: Bearer $K" \
      -H 'content-type: application/json' \
      -d '{"domain":"availity.com","username":"<user>","password":"<pass>"}'

    curl -s -X PUT "$A/personas/$P/credentials" -H "authorization: Bearer $K" \
      -H 'content-type: application/json' \
      -d '{"domain":"radmd.com","username":"<user>","password":"<pass>"}'

Carelon is reached through Availity's hand-off, so it needs no login of its own. Add one
the same way if you ever go at it directly — the lookup falls back to the registrable
parent, so one entry for `carelonmedicalbenefitsmanagement.com` covers its subdomains.

Check what is on file (usernames and domains only, never a password):

    curl -s "$A/personas/$P/credentials" -H "authorization: Bearer $K"

## 2. A second factor, per portal

Whichever the portal offers, filed against that portal so the other one is unaffected.

**An authenticator app — much the simplest.** No mailbox, no OAuth, works offline. Take
the seed the portal shows you when you set up the app (the `secret=` in its otpauth URL):

    curl -s -X PUT "$A/personas/$P/mfa" -H "authorization: Bearer $K" \
      -H 'content-type: application/json' \
      -d '{"domain":"availity.com","type":"totp","secret":"<base32 seed>"}'

**A code by email.** Reads the code out of the mailbox it was sent to, with your own LLM
key, and never keeps the message. Gmail or Microsoft:

    curl -s -X PUT "$A/personas/$P/mfa" -H "authorization: Bearer $K" \
      -H 'content-type: application/json' \
      -d '{"domain":"radmd.com","type":"gmail","clientId":"<oauth client id>","refreshToken":"<refresh token>"}'

`type` may be `totp`, `gmail`, `graph`, or `email`/`sms` with a `{"url": ...}` relay you
host. A bad seed or an unreachable relay is refused now rather than at the login prompt.

Check which portals are done, by kind and never by secret:

    curl -s "$A/personas/$P/mfa" -H "authorization: Bearer $K"
    # {"configured":false,"sites":[{"domain":"availity.com","type":"totp"}]}
    # `configured` is the persona-wide default; each portal you set appears under sites.

## 3. The patient and provider values

`cases.json` ships with `FILL_ME` everywhere a real identifier goes, and a run refuses to
start while any remain — so nothing types the word FILL_ME into a live payer's form, and
no real member id sits in a file by default. Fill them in `qa/portals/cases.json`, which
is gitignored along with the rest of `qa/`.

## Then

    OYA_API_KEY=$K BROWSER_ID=<browser id> ./qa/portals/run.sh

Each portal is recorded once with the model reading the pages, then the recording is
replayed with no model at all and timed. Neither pass submits: the flow prompt stops on
the review screen and reports what it would have sent.
