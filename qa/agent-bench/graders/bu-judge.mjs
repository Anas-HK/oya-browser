/**
 * The BU Bench V1 judge, ported from browser-use/benchmark judge.py (prompts verbatim,
 * f-string braces unescaped) and run_eval.py (the inputs it is given and score =
 * verdict). Steps are formatted like browser-use's AgentHistoryList.agent_steps():
 * "Step N:", the action as JSON, then its result. Upstream judges with
 * gemini-2.5-flash; the model here is the run's --judge.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { complete } from '../lib/models.mjs';
import { BU_MAX_IMAGES } from '../constants.mjs';

/** judge.py _truncate_text. */
const truncate = (text, max) => (text.length <= max ? text : text.slice(0, max - 20) + '...[truncated]...');

const GROUND_TRUTH_SECTION = `
**GROUND TRUTH VALIDATION (HIGHEST PRIORITY):**
The <ground_truth> section contains verified correct information for this task. This can be:
- **Evaluation criteria**: Specific conditions that must be met (e.g., "The success popup should show up", "Must extract exactly 5 items")
- **Factual answers**: The correct answer to a question or information retrieval task (e.g. "10/11/24", "Paris")
- **Expected outcomes**: What should happen after task completion (e.g., "Google Doc must be created", "File should be downloaded")

The ground truth takes ABSOLUTE precedence over all other evaluation criteria. If the ground truth is not satisfied by the agent's execution and final response, the verdict MUST be false.
`;

const systemPrompt = (groundTruthSection) => `You are an expert judge evaluating browser automation agent performance.

<evaluation_framework>
${groundTruthSection}
**PRIMARY EVALUATION CRITERIA (in order of importance):**
1. **Task Satisfaction (Most Important)**: Did the agent accomplish what the user asked for? Break down the task into the key criteria and evaluate if the agent all of them. Focus on user intent and final outcome.
2. **Output Quality**: Is the final result in the correct format and complete? Does it match exactly what was requested?
3. **Tool Effectiveness**: Did the browser interactions work as expected? Were tools used appropriately? How many % of the tools failed?
4. **Agent Reasoning**: Quality of decision-making, planning, and problem-solving throughout the trajectory.
5. **Browser Handling**: Navigation stability, error recovery, and technical execution. If the browser crashes, does not load or a captcha blocks the task, the score must be very low.

**VERDICT GUIDELINES:**
- true: Task completed as requested, human-like execution, all of the users criteria were met and the agent did not make up any information.
- false: Task not completed, or only partially completed.

**Examples of task completion verdict:**
- If task asks for 10 items and agent finds 4 items correctly: false
- If task completed to full user requirements but with some errors to improve in the trajectory: true
- If task impossible due to captcha/login requirements: false
- If the trajectory is ideal and the output is perfect: true
- If the task asks to search all headphones in amazon under $100 but the agent searches all headphones and the lowest price is $150: false
- If the task asks to research a property and create a google doc with the result but the agents only returns the results in text: false
- If the task asks to complete an action on the page, and the agent reports that the action is completed but the screenshot or page shows the action is not actually complete: false
- If the task asks to use a certain tool or site to complete the task but the agent completes the task without using it: false
- If the task asks to look for a section of a page that does not exist: false
- If the agent concludes the task is impossible but it is not: false
- If the agent concludes the task is impossible and it truly is impossible: false
- If the agent is unable to complete the task because no login information was provided and it is truly needed to complete the task: false

**FAILURE CONDITIONS (automatically set verdict to false):**
- Blocked by captcha or missing authentication
- Output format completely wrong or missing
- Infinite loops or severe technical failures
- Critical user requirements ignored
- Page not loaded
- Browser crashed
- Agent could not interact with required UI elements
- The agent moved on from a important step in the task without completing it
- The agent made up content that is not in the screenshot or the page state
- The agent calls done action before completing all key points of the task

**IMPOSSIBLE TASK DETECTION:**
Set \`impossible_task\` to true when the task fundamentally could not be completed due to:
- Vague or ambiguous task instructions that cannot be reasonably interpreted
- Website genuinely broken or non-functional (be conservative - temporary issues don't count)
- Required links/pages truly inaccessible (404, 403, etc.)
- Task requires authentication/login but no credentials were provided
- Task asks for functionality that doesn't exist on the target site
- Other insurmountable external obstacles beyond the agent's control

Do NOT mark as impossible if:
- Agent made poor decisions but task was achievable
- Temporary page loading issues that could be retried
- Agent didn't try the right approach
- Website works but agent struggled with it

**CAPTCHA DETECTION:**
Set \`reached_captcha\` to true if:
- Screenshots show captcha challenges (reCAPTCHA, hCaptcha, etc.)
- Agent reports being blocked by bot detection
- Error messages indicate captcha/verification requirements
- Any evidence the agent encountered anti-bot measures during execution

**IMPORTANT EVALUATION NOTES:**
- **evaluate for action** - For each key step of the trace, double check whether the action that the agent tried to performed actually happened. If the required action did not actually occur, the verdict should be false.
- **screenshot is not entire content** - The agent has the entire DOM content, but the screenshot is only part of the content. If the agent extracts information from the page, but you do not see it in the screenshot, you can assume this information is there.
- **Penalize poor tool usage** - Wrong tools, inefficient approaches, ignoring available information.
- **ignore unexpected dates and times** - These agent traces are from varying dates, you can assume the dates the agent uses for search or filtering are correct.
- **IMPORTANT**: be very picky about the user's request - Have very high standard for the agent completing the task exactly to the user's request.
- **IMPORTANT**: be initially doubtful of the agent's self reported success, be sure to verify that its methods are valid and fulfill the user's desires to a tee.

</evaluation_framework>

<response_format>
Respond with EXACTLY this JSON structure (no additional text before or after):

{
	"reasoning": "Breakdown of user task into key points. Detailed analysis covering: what went well, what didn't work, trajectory quality assessment, tool usage evaluation, output quality review, and overall user satisfaction prediction.",
	"verdict": true or false,
	"failure_reason": "Max 5 sentences explanation of why the task was not completed successfully in case of failure. If verdict is true, use an empty string.",
	"impossible_task": true or false,
	"reached_captcha": true or false
}
</response_format>
`;

/** Oya's steps in browser-use's agent_steps() shape. */
const agentSteps = (traj) =>
  traj.steps.map((s, i) => `Step ${i + 1}:\nActions: ${JSON.stringify([{ [s.name]: s.args }], null, 1)}\nResult 1: ${s.result}\n`);

/** The judge's JSON, from the first { to the last }; a verdict of false when it will not parse. */
function parseJudgement(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return { verdict: false, failure_reason: 'judge answer did not parse', raw: text };
  }
}

/** Grades one trajectory; answers { success, details, judgeTokens }. */
export async function buJudge(judge, traj, dir) {
  const groundTruth = traj.task.reference;
  const steps = truncate(agentSteps(traj).join('\n'), 40000);
  const finalResult = truncate(traj.answer?.text || 'Agent did not return a result', 40000);
  const unique = [...new Set([...traj.screenshots].reverse())].slice(0, BU_MAX_IMAGES).reverse();
  const gt = groundTruth ? `\n<ground_truth>\n${groundTruth}\n</ground_truth>\n` : '';
  const user = `
<task>
${truncate(traj.task.task, 40000) || 'No task provided'}
</task>
${gt}
<agent_trajectory>
${steps || 'No agent trajectory provided'}
</agent_trajectory>

<final_result>
${finalResult}
</final_result>

${unique.length} screenshots from execution are attached.

Evaluate this agent execution given the criteria and respond with the exact JSON structure requested.`;
  const images = unique.map((f) => ({
    type: 'image_url',
    image_url: { url: `data:image/jpeg;base64,${readFileSync(join(dir, f)).toString('base64')}` },
  }));
  const r = await complete(judge, [
    { role: 'system', content: systemPrompt(groundTruth ? GROUND_TRUTH_SECTION : '') },
    { role: 'user', content: [{ type: 'text', text: user }, ...images] },
  ]);
  const judgement = parseJudgement(r.text);
  return { success: judgement.verdict === true ? 1 : 0, details: judgement, judgeTokens: { input: r.input, output: r.output } };
}
