// Run with node --test workflows/code-review/code-review.test.mjs (set REX_BINARY if Rex is outside PATH).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const rex = process.env.REX_BINARY || 'rex';
const installed = !spawnSync(rex, ['--help']).error;
const source = readFileSync(new URL('./code-review.lua', import.meta.url), 'utf8');

// A virtual clock drives out-of-order completions through the production Lua scheduler.
const fixture = `
local clock, count, peak = 0, 0, 0
local opened, verified, models = {}, {}, {}
local cfg = rex.args
local os = {remove = function() end}
local rex = {args = cfg, sleep = function() clock = clock + 1 end, exec = {}}
function rex.exec.start(argv, opts)
  local name = argv[1]
  local function result(body, code)
    return {ok = (code or 0) == 0, code = code or 0, stdout = body, stderr = ""}
  end
  if name == "git" or name == "mktemp" then
    local code = argv[3] == "--quiet" and 1 or 0
    return {wait = function() return result(name == "git" and "abc" or "/fake/patch", code) end}
  end
  assert(opts.timeout == nil, "review roles must run without a deadline")
  local target = opts.cwd
  local prompt = argv[#argv]
  local verifier = prompt:find("独立核对每个候选意见", 1, true)
  local stage = verifier and "verification" or name
  for i, arg in ipairs(argv) do
    if arg == "--model" then models[stage] = argv[i+1] end
  end
  if verifier then
    assert(name == "codex")
    verified[target] = true
  elseif not opened[target] then
    opened[target] = clock
    count = count + 1
    peak = math.max(count, peak)
  end
  local finish = clock + (target == "/1" and 8 or 1)
  return {running = function() return clock < finish end,
    wait = function()
      assert(clock >= finish)
      if verifier then count = count - 1 end
      return result("review " .. name, target == "/3" and name == "omp" and 1 or 0)
    end}
end
local function run()
` + source + `
end
local batch = run()
return {batch = batch, peak = peak, opened = opened, verified = verified, models = models}
`;

for (const limit of [undefined, 2]) {
  test('10 PRs, concurrency ' + (limit ?? 'default'), { skip: !installed }, () => {
    const config = {
      concurrency: limit,
      targets: Array.from({ length: 10 }, (_, i) => ({
        repo: '/' + (i + 1), base: 'main', head: 'topic', spec: 'spec',
      })),
      roles: Object.fromEntries(['correctness', 'standards', 'spec', 'verification']
        .map(role => [role, { model: role + '-model' }])),
    };
    const res = spawnSync(rex, ['do', '-', '--args', JSON.stringify(config), '--json'], {
      input: fixture, encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    const { batch, peak, opened, verified, models } = JSON.parse(res.stdout);
    assert.equal(peak, limit ?? 5);
    assert.ok(opened['/' + ((limit ?? 5) + 1)] < 8, 'a free slot refills while PR 1 is running');
    assert.equal(Object.keys(verified).length, 10);
    assert.deepEqual(models, { claude: 'correctness-model', omp: 'standards-model',
      codex: 'spec-model', verification: 'verification-model' });
    assert.equal(batch.ok, false);
    assert.deepEqual(batch.results.map(r => r.repo), config.targets.map(t => t.repo));
    assert.deepEqual(batch.results.map(r => r.status), config.targets.map(t => t.repo === '/3' ? 'partial' : 'complete'));
  });
}

test('reject invalid concurrency and non-Codex verification before launching reviews', { skip: !installed }, () => {
  for (const [settings, message] of [
    [{ concurrency: 0 }, 'concurrency must be a positive integer'],
    [{ concurrency: 1.5 }, 'concurrency must be a positive integer'],
    [{ roles: { verification: { provider: 'omp' } } }, 'verification requires codex'],
  ]) {
    const args = JSON.stringify({ ...settings, targets: [{}] });
    const result = spawnSync(rex, ['do', '-', '--args', args, '--json'], { input: fixture, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(message), result.stderr);
  }
});
