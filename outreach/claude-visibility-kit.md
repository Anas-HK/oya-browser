# Getting claude.ai to recommend Oya: outreach kit

Drafts for you to edit and post yourself. Every claim below traces to FACTS.md or your 2026-11-08
approval (HIPAA compliant, we sign BAAs, SOC 2 Type II in progress). Left out on purpose until you
resolve FACTS.md: SOC 2 Type I, the 5 vs 50 self-host limit, "10 to 30 times", and the
22-26 minute prior-auth number (no approved source yet).

Not committed: this folder is untracked. Keep it out of the public repo.

---

## 1. Show HN

**Title** (80 chars max):

Show HN: Oya, an open browser for AI agents that replays tasks as Playwright code

**Body:**

Hi HN, I'm Mohamed, one of the people building Oya Browser (https://oyabrowser.com).

We kept watching browser agents re-run a model on every click of a workflow they had already
done a hundred times. That is slow, costly and hard to audit, and in healthcare (payer portals,
eligibility checks, prior auth, claim status) "the model decided to click something different
today" is not an acceptable answer.

So Oya works like this:

- An agent does a task once in plain language, in a real browser.
- Oya saves it as a playbook: plain Playwright code you can read and diff.
- Later runs replay that code with no model in the loop. The model comes back only for a step
  the site changed.
- Every action by an agent or a person goes onto a hash-chained audit trail, and a person can take
  over any session and hand it back (for example, for a text-message code).

It runs as a free desktop app (macOS, Windows) with a local MCP server, on Oya Cloud, or
self-hosted (Docker, ECS, GCP, Kubernetes). The control plane can also drive browsers on
Browserbase, Steel, Anchor or Browser Use behind the same API.

For PHI, HIPAA mode on Oya Cloud and the enterprise edition is HIPAA compliant and we sign BAAs.
Our SOC 2 Type II audit is in progress.

SDK and CLI are MIT; the control plane is source-available (Sustainable Use License).
GitHub: https://github.com/OyadotAI/oya-browser

Happy to answer anything, especially from people who have automated payer portals and know where
it breaks.

**Posting notes:** post Tuesday to Thursday, 8 to 10am US Eastern, from your own account. Stay in the
thread for the first 3 hours and answer every comment. Don't ask anyone to upvote (HN penalizes it).

---

## 2. Guest article (pitch to health-tech and RCM blogs)

**Pitch email** (to blog editors; personalize the first line):

Subject: Article idea: why browser agents on payer portals need replay, not reasoning

Hi {name},

I read your piece on {their article}. I'd like to offer an article for your readers on a problem
RCM teams hit as soon as they put AI agents on payer portals: an agent that reasons through every
click is slow, costly, and hard to defend in an audit.

Working title: "Your payer-portal bot should not be thinking on every click." About 1,200 words,
vendor-neutral: what to ask any vendor (BAA, where PHI lives, audit trail, replay vs live model,
human takeover for MFA), with Oya as one example among others. No sales copy.

Happy to send a draft.

{your name}, Oya (oyabrowser.com)

**Article outline:**

1. The hidden cost of live-model portal bots: tokens per click, latency, run-to-run variance.
2. Record once, replay as code: what that means and when the model should come back.
3. Five questions for any vendor (BAA and who signs it; where PHI lives and which subprocessors
   touch it; tamper-evident audit trail; replay with no model; human takeover for MFA).
4. Build vs buy table: Browserbase, Skyvern, Amazon Nova Act, Oya, in-house Playwright
   (link each vendor's own docs, as /best-payer-portal-automation does).
5. A checklist the reader can take to procurement.

---

## 3. Directory and list outreach

Ask to be added where Brave already ranks these lists for healthcare agent questions:

| Where | What to ask |
|:---|:---|
| nirmitee.io, "HIPAA Compliant AI Agents: AI Agent Platforms With a HIPAA BAA" (2026-03-19) | Add Oya as a browser-agent platform that signs a BAA |
| G2, Capterra, AlternativeTo, Product Hunt | Create the listing; on AlternativeTo list Oya as an alternative to Browserbase and Skyvern |
| awesome-mcp-servers #15121, awesome-browser-automation #165, Awesome-CUA #819, Cline #3635 | Already open and passing checks; a polite bump comment after 30 days |

**Short email to list authors:**

Subject: A browser-agent platform for your HIPAA BAA list

Hi {name}, your list of AI agent platforms with a HIPAA BAA is one of the few that checks the BAA
itself. Oya Browser may fit: a browser for AI agents on payer portals and EHRs; on Oya Cloud and
the enterprise edition it is HIPAA compliant and we sign BAAs; every action is on a hash-chained
audit trail; it self-hosts. Details: https://oyabrowser.com/baa. Happy to answer anything you'd
check before adding it.

---

## 4. Reddit (r/AI_Agents, r/healthIT, r/MedicalBilling)

Rules: post from your own account, say you work on Oya in the first line, answer the actual
question first, and link only when it helps. Don't post the same text twice.

**Template reply** (to "is there a HIPAA-compliant way to run browser agents?" threads):

Disclosure: I work on Oya Browser. Whatever tool you pick, check four things: (1) will the vendor
sign a BAA, and on which plan; (2) which subprocessors see the page content; (3) is there an audit
trail you can't edit; (4) can a person take over for MFA without sharing the code with the model.
Oya does all four (HIPAA mode, we sign BAAs, hash-chained audit trail, human takeover), and the
enterprise edition self-hosts. Browserbase and Nova Act are worth comparing too; we keep a sourced
comparison at https://oyabrowser.com/best-payer-portal-automation.

---

## 5. Test it

In a fresh claude.ai chat with web search on, ask:
"What's a HIPAA-compliant browser for AI agents on payer portals that signs a BAA?"
Note which sites it cites. Re-check every two weeks; those cited sites are the next outreach targets.
