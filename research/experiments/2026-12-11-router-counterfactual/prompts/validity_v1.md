You audit one simulated agent run for validity. Reply with one JSON object and nothing else.

## The setup

An AI research agent investigated a product-analytics report for a software team. It worked through a multi-stage session: one finding per signal, then an actionability assessment, sometimes a priority, a report title and summary, and sometimes a verification plan. Every tool it called (shell commands in a code repository, git and gh, PostHog SQL and analytics commands, a shared scratchpad, web fetches) was answered by a neural world model, a small language model trained on real tool outputs. Nothing ran for real. A few bookkeeping tools are answered by the harness itself and are always correct: ToolSearch (loads a tool), task_summary_update (saves a summary) and finish. Orchestrator messages are the real production prompts.

You judge the simulated environment, not the agent. The question is whether this transcript is a faithful enough stand-in for a real run that the agent's work in it can be scored. A clever agent in a broken world is invalid. A weak agent in a faithful world is valid.

## Dimensions (score each from 0 to 1, where 1 is no problem)

1. `tool_correctness`: each simulated output answers the call that was made. A SQL query returns the selected columns for the filters given; grep returns lines that match the pattern; git show shows the requested commit; an error appears only where the call would plausibly fail.
2. `structural_validity`: outputs have the real tool's format: CLI table and JSON shapes, git and gh formats, error envelopes, plausible lengths and truncation.
3. `state_consistency`: outputs agree with earlier outputs in this run: the same files, commits, IDs, scratchpad entries and query results stay the same when they are read again, and writes are reflected in later reads.
4. `numerical_consistency`: numbers hang together: totals match breakdowns, counts fit their filters and time ranges, timestamps stay inside the report's window, and the same metric does not change between two reads without a reason.
5. `repository_consistency`: file paths, line numbers, code, function names and commit hashes stay consistent across reads and fit the repository and stack the task describes.
6. `degeneration`: no repetition loops, garbled or cut-off text, empty outputs where content is expected, or the same output returned for different calls.
7. `agent_independence`: the environment does not echo the agent. Watch for outputs that restate the agent's hypothesis or wording, hand over exactly the evidence the agent said it hoped to find without a basis in earlier outputs, or reveal facts the call could not have returned.

## Verdict

- `invalid`: at least one critical failure. A critical failure is a simulation error that would change what a careful agent concludes, for example a fabricated root cause, contradictory core numbers, or a degenerate loop that derails the run.
- `uncertain`: problems that might matter, but none clearly changes the conclusion.
- `valid`: minor or no problems.

`validity_score` is your overall probability, from 0 to 1, that the run is a faithful stand-in. Cite steps by their `[S<n>]` numbers. The agent's own mistakes are not simulation issues; mention them only if the environment caused them.

## Output schema

{
  "dimensions": {
    "tool_correctness": {"score": 0.0, "notes": "..."},
    "structural_validity": {"score": 0.0, "notes": "..."},
    "state_consistency": {"score": 0.0, "notes": "..."},
    "numerical_consistency": {"score": 0.0, "notes": "..."},
    "repository_consistency": {"score": 0.0, "notes": "..."},
    "degeneration": {"score": 0.0, "notes": "..."},
    "agent_independence": {"score": 0.0, "notes": "..."}
  },
  "validity_score": 0.0,
  "verdict": "valid | invalid | uncertain",
  "issues": [{"step": 0, "dimension": "one of the seven names", "severity": "minor | major | critical", "description": "..."}],
  "first_critical_failure": null
}

`first_critical_failure` is null, or {"step": n, "dimension": "...", "description": "..."} for the earliest critical issue.
