Primary Goal: Request a prior authorization starting on the Availity portal, complete initial data entry, and then follow the SSO (Single Sign-On) routing into Carelon (which opens in a new tab) to complete clinicals, review, and final submission.

CRITICAL RESILIENCE GUIDANCE (DO NOT STALL): The click-throughs across Availity and Carelon are highly complex, deeply nested, and prone to UI variations. Do not fail or stall if things are not explicitly clear.
* If an exact button name isn't found, aggressively look for synonyms (e.g., "Continue", "Proceed", "Next", "Save", "Add").
* If multiple options exist for a provider or facility, pick the best or closest matching guess and keep moving.
* If unexpected pop-ups appear, clear them (click "OK", "Accept", "Close", or "I Agree").
* If the page structure changes, rely on the underlying intent: input the patient, the doctor, the codes, and get to the final submit screen. Adapt to the page in front of you.

Phase 1: Availity Portal (Initial Setup)
1. Setup - You will start on the screen to kick things off
2. Speed is critical: Work fast and do not explore. The portals end the session and discard the case if this takes too long.
3. Initiate Request: Navigate to the Prior Authorizations / Authorizations & Referrals section. Start a NEW authorization request. If the portal offers to resume an in-progress case for this patient, do not resume it — an earlier attempt may have saved answers that make the payer refuse the request. Begin a fresh one. Select "{{payer}}" from the payer dropdown.
4. Patient Eligibility/Lookup:
    * First Name: {{patient_first}}
    * Last Name: {{patient_last}}
    * Date of Birth: {{patient_dob}}
    * Member ID: {{member_id}}
    * Search and select the matching patient.
5. Provider & Facility Information:
    * Ordering Provider: Type NPI {{provider_npi}} and name {{provider_name}}. Pick the best guess if multiple populate.
    * Health System / Facility: {{facility}}. Site of Service NPI: {{facility_npi}}.
    * Service Date: {{service_date}}.
6. Codes:
    * Procedure: Select CPT {{cpt}} from the dropdown. If prompted with a category immediately after, click the "Diagnostic Imaging" button.
    * Diagnosis: Type {{icd}} in the ICD search box.
7. Contact Information (Enter whenever asked during the flow):
    * Name: {{contact_name}}
    * Phone: {{contact_phone}} (use this for Patient phone as well if required)
    * Fax: {{contact_fax}}
    * Email: {{contact_email}}
8. SSO Handoff: Submit the Availity portion. Look for the button that routes you to the delegated vendor (Carelon / AIM / Medical Management) and click that button once.
    * Do NOT click a web address that is merely printed on the page as text. The handoff is a button; a printed URL navigates to the vendor's home page and produces an error page.
    * After the single click, call list_tabs and wait for a new tab to appear (retry list_tabs a few times if it has not yet). Then switch to it.
    * If the new tab shows an error page (a url containing "error"), do not retry the button. Reply immediately with "FAILED: SSO error page at <url>" and stop.

Phase 2: Carelon Portal (New Tab - Clinicals & Submission)
1. Context Switch: The SSO will open Carelon in a new tab. Immediately switch your context to this new tab.
2. "Has this procedure been performed?": Answer No.
3. Clinical Questions: You will be taken through a variety of screens and clinical questions. Answer what you think is most common or has the highest likelihood of being approved based on a Maxillofacial/Sinus CT ({{cpt}}) for Chronic Maxillary Sinusitis ({{icd}}). Example logic: Symptoms present for >12 weeks, failed conservative medical management (antibiotics/nasal steroids), requested for surgical planning.
4. Clinical Documentation: If asked to upload supporting clinicals, use the file provided as {{clinicals}}.
5. Final Submission: {{submission_instruction}}

Network Status (important):
* Both the ordering provider and the facility are IN NETWORK. The portal shows this itself.
* If the portal asks whether a provider is out of network, answer No / in-network.
* Never fill out-of-network fields — no out-of-network reason, rationale, or "out of network review" answer. Leave them blank and continue. Inventing an out-of-network justification for an in-network provider makes the payer reject the whole request.
* Do not invent clinical or administrative answers that the portal has not asked for. Answer only what is asked, and only from what this prompt or the page gives you.
* If the portal will not let you continue without a field you have no value for, stop and reply "FAILED: portal demands <field name>" rather than guessing.

Strict Execution Rules:
* Go straight through these pages. Do not open side menus, scroll around aimlessly, or re-check pages you have already finished.
* Type every value exactly once. Never type a value into a field that already shows it.
* If a step reports an error or a timeout, call analyze_page and read the field before doing anything else. Retype only if the field is empty or wrong.
* When something fails and the page does not say why — a blank error, an alert with no text, a screen that will not advance — call read_network with failed_only true, and read_console. Report the failing request and status you find. Never describe a failure you have not read.
* If there is a warning about a "duplicate request," attempt to bypass it and proceed anyway.
* If the session times out completely or the case is permanently lost with no recovery path, reply immediately with a line starting "FAILED:" instead of starting over from scratch.
