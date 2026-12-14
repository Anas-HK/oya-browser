/**
 * Unit tests for the Python Playwright code: that every step type performs the same
 * call as its JavaScript line, that page-supplied text stays inert in both languages,
 * and what Python refuses to render.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderPlaywright } from '../../../../src/modules/playbooks/playwright.ts';

/** The numbered steps of a module in either language, without the numbers. */
function stepsOf(code: string, language: string) {
  const lines = code.split('\n');
  const [open, close, marker] =
    language === 'python'
      ? ['    try:', '    except Exception as error:', /^ {8}(step = \d+|if start <= \d+:)$/]
      : ['  try {', '  } catch (error) {', /^ {4}(step = \d+;|if \(from <= \d+\) \{|\})$/];
  return lines
    .slice(lines.indexOf(open) + 1, lines.lastIndexOf(close))
    .filter((l) => !marker.test(l))
    .map((l) => l.trim());
}

/** One step's lines in a language. */
const linesFor = (step, language: string) =>
  stepsOf(renderPlaywright({ name: 'demo', steps: [step] }, language), language);

/** Each step type with the JavaScript and the Python it must become. */
const GOLDEN: Array<[string, any, string[], string[]]> = [
  [
    'navigate',
    { action: 'navigate', url: 'https://a.test/' },
    ['await page.goto("https://a.test/");'],
    ['await page.goto("https://a.test/")'],
  ],
  [
    'click',
    { action: 'click', el: { testId: 'go' } },
    ['await page.getByTestId("go").first().click();'],
    ['await page.get_by_test_id("go").first.click()'],
  ],
  [
    'click by text',
    { action: 'click', el: { text: 'Reports', tag: 'a' } },
    [
      'await page.getByText("Reports", { exact: true }).or(page.getByTitle("Reports", { exact: true })).locator("visible=true").first().click();',
    ],
    [
      'await page.get_by_text("Reports", exact=True).or_(page.get_by_title("Reports", exact=True)).locator("visible=true").first.click()',
    ],
  ],
  [
    'type',
    { action: 'type', text: 'hi', el: { text: 'Name' } },
    ['await page.getByLabel("Name").first().fill("hi");'],
    ['await page.get_by_label("Name").first.fill("hi")'],
  ],
  [
    'type a variable',
    { action: 'type', text: 'to {{city}}!', el: { placeholder: 'City' } },
    ['await page.getByPlaceholder("City").first().fill(`to ${vars["city"]}!`);'],
    ['await page.get_by_placeholder("City").first.fill("to " + str(vars["city"]) + "!")'],
  ],
  [
    'select_option',
    { action: 'select_option', option: 'Blue', el: { name: 'color', tag: 'select' } },
    ['await page.locator("select[name=\\"color\\"]").first().selectOption({ label: "Blue" });'],
    ['await page.locator("select[name=\\"color\\"]").first.select_option(label="Blue")'],
  ],
  [
    'upload_file',
    { action: 'upload_file', file: '{{cv}}' },
    ['await page.locator(\'input[type="file"]\').first().setInputFiles(`${vars["cv"]}`);'],
    ['await page.locator(\'input[type="file"]\').first.set_input_files(str(vars["cv"]))'],
  ],
  [
    'press_key',
    { action: 'press_key', key: 'Enter' },
    ['await page.keyboard.press("Enter");'],
    ['await page.keyboard.press("Enter")'],
  ],
  [
    'wait',
    { action: 'wait', selector: '#done', timeout: 500 },
    ['await page.waitForSelector("#done", { timeout: 500 });'],
    ['await page.wait_for_selector("#done", timeout=500)'],
  ],
  [
    'scroll top',
    { action: 'scroll', direction: 'top' },
    ['await page.evaluate(() => window.scrollTo(0, 0));'],
    ['await page.evaluate("() => window.scrollTo(0, 0)")'],
  ],
  [
    'scroll bottom',
    { action: 'scroll', direction: 'bottom' },
    ['await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));'],
    ['await page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")'],
  ],
  [
    'scroll up',
    { action: 'scroll', direction: 'up', amount: 300 },
    ['await page.mouse.wheel(0, -300);'],
    ['await page.mouse.wheel(0, -300)'],
  ],
  [
    'hover',
    { action: 'hover', el: { testId: 'menu' } },
    ['await page.getByTestId("menu").first().hover();'],
    ['await page.get_by_test_id("menu").first.hover()'],
  ],
  ['go_back', { action: 'go_back' }, ['await page.goBack();'], ['await page.go_back()']],
  ['go_forward', { action: 'go_forward' }, ['await page.goForward();'], ['await page.go_forward()']],
  ['reload', { action: 'reload' }, ['await page.reload();'], ['await page.reload()']],
  [
    'double_click',
    { action: 'double_click', el: { testId: 'row' } },
    ['await page.getByTestId("row").first().dblclick();'],
    ['await page.get_by_test_id("row").first.dblclick()'],
  ],
  [
    'click_coordinates',
    { action: 'click_coordinates', x: 1, y: 2 },
    ['await page.mouse.click(1, 2); // recorded as a point: re-record if the layout changes'],
    ['await page.mouse.click(1, 2)  # recorded as a point: re-record if the layout changes'],
  ],
  [
    'keyboard_type',
    { action: 'keyboard_type', text: 'abc' },
    ['await page.keyboard.type("abc");'],
    ['await page.keyboard.type("abc")'],
  ],
  [
    'open_tab',
    { action: 'open_tab', url: 'https://b.test/' },
    ['page = await context.newPage();', 'await page.goto("https://b.test/");'],
    ['page = await context.new_page()', 'await page.goto("https://b.test/")'],
  ],
  [
    'switch_tab',
    { action: 'switch_tab', tabUrl: 'https://b.test/x?t=1' },
    ['page = await tabAt(context, "https://b.test/x");'],
    ['page = await tab_at(context, "https://b.test/x")'],
  ],
  [
    'close_tab',
    { action: 'close_tab' },
    ['await page.close();', 'page = context.pages()[context.pages().length - 1];'],
    ['await page.close()', 'page = context.pages[-1]'],
  ],
  [
    'handle_dialog',
    { action: 'handle_dialog' },
    ['// dialog answered by the handler above'],
    ['# dialog answered by the handler above'],
  ],
  [
    'a model-written field',
    { action: 'type', answer: { key: 'note', question: 'Why?' }, el: { testId: 'n' } },
    ['await page.getByTestId("n").first().fill(vars["note"] ?? (await oya.llm.answer("Why?", vars)));'],
    [
      'await page.get_by_test_id("n").first.fill((vars["note"] if vars.get("note") is not None else await oya.llm.answer("Why?", vars)))',
    ],
  ],
  [
    'a click aimed by its data',
    { action: 'click', el: { tag: 'li', text: '{{cpt}} - CT head' } },
    ['await page.getByText(`${vars["cpt"]}`).first().click();'],
    ['await page.get_by_text(str(vars["cpt"])).first.click()'],
  ],
  [
    'typing into a named field with only surrounding words for a label',
    { action: 'type', text: 'x', el: { tag: 'input', text: 'Any Yes No', name: 'created_at[from]' } },
    ['await page.locator("input[name=\\"created_at[from]\\"]").first().fill("x");'],
    ['await page.locator("input[name=\\"created_at[from]\\"]").first.fill("x")'],
  ],
  [
    'a step that loaded another page waits for it',
    { action: 'click', leaves: true, el: { testId: 'go' } },
    [
      'const was = page.url();',
      'await page.getByTestId("go").first().click();',
      'await page.waitForURL((url) => url.href !== was, { timeout: 10000 }).catch(() => {});',
    ],
    [
      'was = page.url',
      'await page.get_by_test_id("go").first.click()',
      'try:',
      'await page.wait_for_url(lambda url: url != was, timeout=10000)',
      'except Exception:',
      'pass',
    ],
  ],
  [
    'an optional step',
    { action: 'click', optional: true, el: { testId: 'x' } },
    [
      'try {',
      'await page.getByTestId("x").first().waitFor({ timeout: 5000 });',
      'await page.getByTestId("x").first().click();',
      '} catch {}',
    ],
    [
      'try:',
      'await page.get_by_test_id("x").first.wait_for(timeout=5000)',
      'await page.get_by_test_id("x").first.click()',
      'except Exception:',
      'pass',
    ],
  ],
  [
    'a step nothing can aim',
    { action: 'click', el: {} },
    [
      'throw new Error("Cannot replay this click: no stable handle was recorded for an element. Re-record this step.");',
    ],
    [
      'raise RuntimeError("Cannot replay this click: no stable handle was recorded for an element. Re-record this step.")',
    ],
  ],
  [
    'an unknown action',
    { action: 'teleport' },
    ['throw new Error("No Playwright code for the step \\"teleport\\". Re-record this step.");'],
    ['raise RuntimeError("No Playwright code for the step \\"teleport\\". Re-record this step.")'],
  ],
  [
    'a key the tool calls Ctrl',
    { action: 'key_chord', key: 'Ctrl+a' },
    ['await page.keyboard.press("Control+a");'],
    ['await page.keyboard.press("Control+a")'],
  ],
  [
    'edit_text',
    { action: 'edit_text', operation: 'undo' },
    ['await page.keyboard.press("ControlOrMeta+z");'],
    ['await page.keyboard.press("ControlOrMeta+z")'],
  ],
  [
    'an edit nobody knows',
    { action: 'edit_text', operation: 'paste' },
    ['throw new Error("No Playwright code for the edit \\"paste\\". Re-record this step.");'],
    ['raise RuntimeError("No Playwright code for the edit \\"paste\\". Re-record this step.")'],
  ],
  [
    'scroll_at',
    { action: 'scroll_at', x: 1, y: 2, delta_x: 0, delta_y: 300 },
    ['await page.mouse.move(1, 2);', 'await page.mouse.wheel(0, 300);'],
    ['await page.mouse.move(1, 2)', 'await page.mouse.wheel(0, 300)'],
  ],
  [
    'an optional step nothing can aim',
    { action: 'click', optional: true, el: {} },
    [
      'try {',
      'throw new Error("Cannot replay this click: no stable handle was recorded for an element. Re-record this step.");',
      '} catch {}',
    ],
    [
      'try:',
      'raise RuntimeError("Cannot replay this click: no stable handle was recorded for an element. Re-record this step.")',
      'except Exception:',
      'pass',
    ],
  ],
  [
    'a value echoed into a URL',
    { action: 'navigate', url: 'https://x.test/s?k={{q|url}}' },
    ['await page.goto(`https://x.test/s?k=${v(vars, "q", [["url"]])}`);'],
    ['await page.goto("https://x.test/s?k=" + urllib.parse.quote(str(vars["q"]), safe="!~*\'()"))'],
  ],
  [
    'key_chord',
    { action: 'key_chord', key: 'Shift+Tab' },
    ['await page.keyboard.press("Shift+Tab");'],
    ['await page.keyboard.press("Shift+Tab")'],
  ],
];

describe('renderPlaywright in Python', () => {
  for (const [name, step, js, py] of GOLDEN) {
    it(`performs the same call as JavaScript for ${name}`, () => {
      assert.deepEqual(linesFor(step, 'javascript'), js);
      assert.deepEqual(linesFor(step, 'python'), py);
    });
  }

  it('writes the module the SDK runs: defaults, the missing-variable stop and the step number', () => {
    const code = renderPlaywright(
      {
        name: 'demo',
        defaults: { user: 'ada', pass: 'x' },
        secrets: ['pass'],
        steps: [{ action: 'type', text: '{{user}}{{pass}}', el: { testId: 't' } }],
      },
      'python',
    );
    assert.match(code, /^# Playbook "demo", generated by Oya\. browser\.play\("demo"\) runs this file\.$/m);
    assert.match(code, /^async def run\(page, vars=None, oya=None, start=1\):$/m);
    assert.match(code, /^ {4}vars = \{\*\*json\.loads\("\{\\"user\\":\\"ada\\"\}"\), \*\*\(vars or \{\}\)\}$/m);
    assert.match(code, /^ {4}missing = \[key for key in \["user", "pass"\] if vars\.get\(key\) is None\]$/m);
    assert.match(code, / {4}except Exception as error:\n {8}error\.oya_step = step\n {8}raise\n/);
    assert.equal(code.includes('"x"'), false);
  });

  it('keeps an empty recording a valid module', () => {
    assert.match(renderPlaywright({ name: 'demo', steps: [] }, 'python'), / {4}try:\n {8}pass\n {4}except/);
  });

  it('answers a dialog and finds tabs the way the recording did', () => {
    const code = renderPlaywright(
      { name: 'demo', steps: [{ action: 'handle_dialog', prompt_text: 'yes' }, { action: 'close_tab' }] },
      'python',
    );
    assert.match(code, /^import asyncio$/m);
    assert.match(code, /page\.on\("dialog", lambda dialog: asyncio\.ensure_future\(dialog\.accept\("yes"\)\)\)/);
    assert.match(code, /^ {4}async def tab_at\(context, target\):$/m);
  });

  it('keeps text a page supplied inert in both languages', () => {
    const hostile = 'a"b\'c`d${e}\\f\n#g h{{k}}"""';
    const step = { action: 'type', text: hostile, el: { placeholder: hostile, tag: 'input' } };
    const py = linesFor(step, 'python');
    // One statement, and no raw line break or non-ASCII character a reader could misparse.
    assert.equal(py.length, 1);
    assert.match(py[0], /^await page\.get_by_placeholder\("[\x20-\x7e]*"\)\.first\.fill\([\x20-\x7e]*\)$/);
    assert.equal(py[0].includes('\\u2028'), true);
    assert.equal(py[0].includes('str(vars["k"])'), true);
    // JavaScript keeps the text in a template literal: the module must still parse as one function.
    const js = renderPlaywright({ name: 'demo', steps: [step] }).replace('export default ', '');
    assert.equal(js.includes('\\`d\\${e}'), true);
    assert.doesNotThrow(() => new Function(js));
  });

  it('writes an emoji as one character, so the text still matches the page', () => {
    const [line] = linesFor({ action: 'click', el: { text: 'Cart \u{1F600}', tag: 'a' } }, 'python');
    assert.equal(
      line,
      'await page.get_by_text("Cart \\U0001f600", exact=True).or_(page.get_by_title("Cart \\U0001f600", exact=True)).locator("visible=true").first.click()',
    );
  });

  it('refuses a placeholder filter, whose source is JavaScript', () => {
    assert.throws(
      () => linesFor({ action: 'type', text: '{{name|first}}', el: { testId: 't' } }, 'python'),
      (e: any) => e.status === 422 && e.code === 'unsupported_language' && /\{\{name\|filter\}\}/.test(e.message),
    );
  });

  it('refuses a version-2 workflow, which is generated in JavaScript only', () => {
    assert.throws(
      () => renderPlaywright({ name: 'flow', schemaVersion: 2, steps: [] }, 'python'),
      (e: any) => e.status === 422 && /Playbook flow is a version-2 workflow/.test(e.message),
    );
  });
});
