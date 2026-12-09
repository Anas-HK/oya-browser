/** Typed portal implementation; fixture behavior remains local. */
import type { PatientSelection } from '../../types/index.ts';
/** Recreate the captured RadMD Step 3 dual-list form with local procedure selection. */
import { esc } from '../../core/index.ts';
import { PROCEDURES } from './procedures.ts';
import { RADMD_PATHS, radmdSidebar } from './verified.ts';
/** Fixture mappings keep procedure selection separate from the requested CPT code. */
export const PROCEDURE_CODES: Record<string, string[]> = {
  '12': ['70450'],
  '431': ['70486'],
  '455': ['72148'],
  '208': ['73721'],
  '209': ['73721'],
  '458': ['0698T', '72141', '72142', '72156'],
};
/** Preserve the observed procedure labels and numeric option values. */
export function procedureForm(selected: PatientSelection, error = '') {
  const options = PROCEDURES.map((p) => `<option value="${esc(p.value)}">${esc(p.text)}</option>`).join('');
  return `<div class="radmd-exam">${radmdSidebar(selected)}<form id="Form1" class="radmd-procedure width700px" method="post" action="${RADMD_PATHS.procedure}"><h1>Request an Exam Step 3: Identify the Procedure(s)</h1><p>Use the filter to search for a procedure using primary CPT codes or descriptions. Pin multiple filters to narrow down the search results to the desired procedure. Select the desired procedure and click "Add." Repeat these steps to search and add additional procedures.</p><div class="procedure-filter"><label for="FilterTextBox">Filter:</label> <input id="FilterTextBox"> <button type="button" id="PinFilterButton" aria-label="Pin filter">📌</button></div><div id="PinnedFilters"></div><div class="procedure-lists"><div><label for="AvailableExamsListBox">All Available Procedures:</label><select multiple id="AvailableExamsListBox" name="AvailableExamsListBox">${options}</select><a href="/mock/help">CPT / Keyword Lookup</a></div><div class="procedure-buttons"><input type="button" id="AddExamButton" name="AddExamButton" class="b" value="Add &gt;&gt;"><input type="button" id="RemoveExamButton" name="RemoveExamButton" class="b" value="&lt;&lt; Remove"></div><div><label for="CurrentExamsListBox">Currently Chosen Procedures:</label><select multiple id="CurrentExamsListBox" name="CurrentExamsListBox"></select></div></div><p class="procedure-switch"><strong>Can't find what you are looking for?</strong><br><a class="b" id="SwitchToCardioLink" href="/mock/help">Switch to Cardiology Services</a></p><p><strong>Please click <a href="/mock/help">Provider Resources</a> to locate Evolent resource documents and CPT utilization matrices for each health plan.</strong></p><div class="err" role="alert">${esc(error)}</div><a id="PhysicianLink" class="b" href="${RADMD_PATHS.physician}">Back (Step 2)</a> <a class="b" id="ContinueToStep4Button" href="#">Save and Continue</a></form></div>`;
}
/** Browser events retain WebForms field names while avoiding production postbacks. */
export const PROCEDURE_JS = `
const available=document.getElementById('AvailableExamsListBox'), chosen=document.getElementById('CurrentExamsListBox'), filter=document.getElementById('FilterTextBox');
const codes=${JSON.stringify(PROCEDURE_CODES)}; const pinned=[];
function filterOptions(){for(const option of available.options){const hay=(option.text+' '+(codes[option.value]||[]).join(' ')).toLowerCase();option.hidden=![...pinned,filter.value].every(term=>hay.includes(term.toLowerCase()));}}
filter.addEventListener('input',filterOptions);
document.getElementById('PinFilterButton').onclick=()=>{if(filter.value.trim())pinned.push(filter.value.trim());document.getElementById('PinnedFilters').textContent=pinned.join(' · ');filter.value='';filterOptions();};
document.getElementById('AddExamButton').onclick=()=>{for(const option of available.selectedOptions)if(![...chosen.options].some(o=>o.value===option.value))chosen.add(new Option(option.text,option.value));};
document.getElementById('RemoveExamButton').onclick=()=>{for(const option of [...chosen.selectedOptions])option.remove();};
document.getElementById('ContinueToStep4Button').onclick=event=>{event.preventDefault();for(const option of chosen.options)option.selected=true;document.getElementById('Form1').requestSubmit();};`;
/** Render the observed CPT chooser using only explicitly mapped fixture codes. */
export function cptForm(selected: PatientSelection) {
  const procedure = PROCEDURES.find((p) => p.value === selected.procedure);
  const rows = (PROCEDURE_CODES[selected.procedure || ''] || [])
    .map((code) => `<tr><td><a href="${RADMD_PATHS.cpt}?e=${selected.procedure}&amp;c=${code}">${code}</a></td></tr>`)
    .join('');
  return `<div class="radmd-exam">${radmdSidebar(selected)}<main class="radmd-procedure width700px"><h1>Request an Exam: Select CPT4 Code for ${esc(procedure?.text || '')}</h1><table id="ResultsTable">${rows}</table><p><input id="DontKnowButton" name="DontKnowButton" type="button" value="Don't know" onclick="location.href='/mock/help'"> <input id="NoneButton" name="NoneButton" type="button" value="None of the above" onclick="location.href='/mock/help'"></p><a href="${RADMD_PATHS.procedure}">Previous</a></main></div>`;
}
