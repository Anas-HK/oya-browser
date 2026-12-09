/**
 * WebJudge, the Online-Mind2Web auto-evaluator, ported from
 * OSU-NLP-Group/Online-Mind2Web src/methods/webjudge_online_mind2web.py (prompts
 * verbatim) and src/run.py / src/utils.py (the flow and the verdict parse):
 *   1. the judge lists the task's key points;
 *   2. it scores every screenshot 1-5 for how much it shows of them;
 *   3. screenshots scoring >= 3 (at most 50), their reasons, the key points and the
 *      action history go to a final call that answers success or failure.
 * Differences from upstream, all forced by the setup: the action history is Oya's tool
 * calls with the start of each result (upstream: "<element> -> CLICK"), the agent's final
 * answer is appended as its last action, and max_tokens is JUDGE_MAX_TOKENS, not 512.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { complete } from '../lib/models.mjs';
import { WEBJUDGE_SCORE_THRESHOLD, WEBJUDGE_MAX_IMAGES, JUDGE_PARALLEL } from '../constants.mjs';

const KEY_POINTS_SYSTEM = `You are an expert tasked with analyzing a given task to identify the key points explicitly stated in the task description.

**Objective**: Carefully analyze the task description and extract the critical elements explicitly mentioned in the task for achieving its goal.

**Instructions**:
1. Read the task description carefully.
2. Identify and extract **key points** directly stated in the task description.
   - A **key point** is a critical element, condition, or step explicitly mentioned in the task description.
   - Do not infer or add any unstated elements.
   - Words such as "best," "highest," "cheapest," "latest," "most recent," "lowest," "closest," "highest-rated," "largest," and "newest" must go through the sort function(e.g., the key point should be "Filter by highest").

**Respond with**:
- **Key Points**: A numbered list of the explicit key points for completing this task, one per line, without explanations or additional details.`;

const IMAGE_SYSTEM = `You are an expert evaluator tasked with determining whether an image contains information about the necessary steps to complete a task.

**Objective**: Analyze the provided image and decide if it shows essential steps or evidence required for completing the task. Use your reasoning to explain your decision before assigning a score.

**Instructions**:
1. Provide a detailed description of the image, including its contents, visible elements, text (if any), and any notable features.

2. Carefully examine the image and evaluate whether it contains necessary steps or evidence crucial to task completion:
- Identify key points that could be relevant to task completion, such as actions, progress indicators, tool usage, applied filters, or step-by-step instructions.
- Does the image show actions, progress indicators, or critical information directly related to completing the task?
- Is this information indispensable for understanding or ensuring task success?
- If the image contains partial but relevant information, consider its usefulness rather than dismissing it outright.

3. Provide your response in the following format:
- **Reasoning**: Explain your thought process and observations. Mention specific elements in the image that indicate necessary steps, evidence, or lack thereof.
- **Score**: Assign a score based on the reasoning, using the following scale:
    - **1**: The image does not contain any necessary steps or relevant information.
    - **2**: The image contains minimal or ambiguous information, unlikely to be essential.
    - **3**: The image includes some relevant steps or hints but lacks clarity or completeness.
    - **4**: The image contains important steps or evidence that are highly relevant but not fully comprehensive.
    - **5**: The image clearly displays necessary steps or evidence crucial for completing the task.

Respond with:
1. **Reasoning**: [Your explanation]
2. **Score**: [1-5]`;

const FINAL_SYSTEM = `You are an expert in evaluating the performance of a web navigation agent. The agent is designed to help a human user navigate a website to complete a task. Given the user's task, the agent's action history, key points for task completion, some potentially important web pages in the agent's trajectory and their reasons, your goal is to determine whether the agent has completed the task and achieved all requirements.

Your response must strictly follow the following evaluation criteria!
*Important Evaluation Criteria*:
1: The filtered results must be displayed correctly. If filters were not properly applied (i.e., missing selection, missing confirmation, or no visible effect in results), the task is not considered successful.
2: You must carefully check whether these snapshots and action history meet these key points. Ensure that specific filter conditions, such as "best," "highest," "cheapest," "latest," "most recent," "lowest," "closest," "highest-rated," "largest," and "newest" are correctly applied using the filter function(e.g., sort function).
3: Certain key points or requirements should be applied by the filter. Otherwise, a search with all requirements as input will be deemed a failure since it cannot guarantee that all results meet the requirements!
4: If the task requires filtering by a specific range of money, years, or the number of beds and bathrooms, the applied filter must exactly match the given requirement. Any deviation results in failure. To ensure the task is successful, the applied filter must precisely match the specified range without being too broad or too narrow.
Examples of Failure Cases:
- If the requirement is less than $50, but the applied filter is less than $25, it is a failure.
- If the requirement is $1500-$2500, but the applied filter is $2000-$2500, it is a failure.
- If the requirement is $25-$200, but the applied filter is $0-$200, it is a failure.
- If the required years are 2004-2012, but the filter applied is 2001-2012, it is a failure.
- If the required years are before 2015, but the applied filter is 2000-2014, it is a failure.
- If the task requires exactly 2 beds, but the filter applied is 2+ beds, it is a failure.
5: Some tasks require a submission action or a display of results to be considered successful.
6: If the retrieved information is invalid or empty(e.g., No match was found), but the agent has correctly performed the required action, it should still be considered successful.
7: If the current page already displays all available items, then applying a filter is not necessary. As long as the agent selects items that meet the requirements (e.g., the cheapest or lowest price), the task is still considered successful.

*IMPORTANT*
Format your response into two lines as shown below:

Thoughts: <your thoughts and reasoning process based on double-checking each key points and the evaluation criteria>
Status: "success" or "failure"
`;

/** Runs `fn` over `items`, at most `n` at a time, keeping order. */
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** Key points, parsed the way upstream does: after "**Key Points**:", else after the last "Key Points:". */
function parseKeyPoints(text) {
  const t = text.replace(/\n\n/g, '\n');
  const after = t.includes('**Key Points**:') ? t.split('**Key Points**:')[1] : t.split('Key Points:').at(-1);
  return after
    .split('\n')
    .map((l) => l.trimStart())
    .join('\n');
}

/** A screenshot's score and the reasoning line upstream keeps; score 0 when it will not parse. */
function parseImageJudgement(text) {
  const scoreText = text.split('Score')[1];
  const score = scoreText?.match(/[1-5]/)?.[0];
  if (!score) return { score: 0, thought: '' };
  const thought = text.split('**Reasoning**:').at(-1).trim().split('\n\n')[0].replace(/\n/g, ' ');
  return { score: Number(score), thought };
}

/** The action history the judge reads: each tool call and how its result began, then the final answer. */
export function actionHistory(traj) {
  const actions = traj.steps.map((s) => `${s.name} ${s.args} -> ${String(s.result).slice(0, 200)}`);
  actions.push(`final answer -> ${traj.answer?.text ?? '(none)'}`);
  return actions;
}

/** A data URL for a saved JPEG screenshot. */
const imageUrl = (dir, file) => `data:image/jpeg;base64,${readFileSync(join(dir, file)).toString('base64')}`;
const imagePart = (url) => ({ type: 'image_url', image_url: { url, detail: 'high' } });

/** Grades one trajectory; answers { success, details, judgeTokens }. */
export async function webJudge(judge, traj, dir) {
  const usage = { input: 0, output: 0 };
  const ask = async (messages) => {
    const r = await complete(judge, messages);
    usage.input += r.input;
    usage.output += r.output;
    return r.text;
  };
  const task = traj.task.task;
  const kp = await ask([
    { role: 'system', content: KEY_POINTS_SYSTEM },
    { role: 'user', content: [{ type: 'text', text: `Task: ${task}` }] },
  ]);
  const keyPoints = parseKeyPoints(kp);
  const shots = traj.screenshots;
  const imageText = `**Task**: ${task}\n\n**Key Points for Task Completion**: ${keyPoints}\n\nThe snapshot of the web page is shown in the image.`;
  const records = await mapLimit(shots, JUDGE_PARALLEL, async (file) => {
    const response = await ask([
      { role: 'system', content: IMAGE_SYSTEM },
      { role: 'user', content: [{ type: 'text', text: imageText }, imagePart(imageUrl(dir, file))] },
    ]);
    return { file, response, ...parseImageJudgement(response) };
  });
  const kept = records.filter((r) => r.score >= WEBJUDGE_SCORE_THRESHOLD).slice(0, WEBJUDGE_MAX_IMAGES);
  const actions = actionHistory(traj)
    .map((a, i) => `${i + 1}. ${a}`)
    .join('\n');
  const thoughts = kept
    .filter((r) => r.thought)
    .map((r, i) => `${i + 1}. ${r.thought}`)
    .join('\n');
  let text = `User Task: ${task}\n\nKey Points: ${keyPoints}\n\nAction History:\n${actions}`;
  if (kept.length) text += `\n\nThe potentially important snapshots of the webpage in the agent's trajectory and their reasons:\n${thoughts}`;
  const verdict = await ask([
    { role: 'system', content: FINAL_SYSTEM },
    { role: 'user', content: [{ type: 'text', text }, ...kept.map((r) => imagePart(imageUrl(dir, r.file)))] },
  ]);
  const success = verdict.toLowerCase().split('status:')[1]?.includes('success') ? 1 : 0;
  const imageRecords = records.map(({ file, score, response }) => ({ file, score, response }));
  return { success, details: { keyPoints, imageRecords, finalInput: text, verdict }, judgeTokens: usage };
}
