# Why build a neural environment simulator for PostHog Signals

## The problem

PostHog's Signals research agent investigates product-analytics signals by calling tools. Those tools run SQL over events, trends and error-tracking queries, read and write a shared memory scratchpad, and run git, gh and grep over the customer's repository. Improving an agent like this needs an environment that answers its tool calls. That holds for training it with reinforcement learning, for regression-testing a new prompt or model, and for asking "what if the agent had done X instead?"

The real environment is a poor place to do that:

- **Slow and costly:** every call hits live customer data and repositories.
- **Side effects:** calls write to the scratchpad and GitHub.
- **Not reproducible:** the data changes daily.
- **Not scalable:** it can't be run thousands of times in parallel, or shared outside the customer's tenant.

The archive offers another route. It holds 136,954 recorded Signals runs (PostHog US, Nov 4 – Dec 1 2026). Each is a sequence of real tool calls and the responses they really got: about 2.2 million examples of "given this history and this call, the tool returned this" (estimated from 1/8 of the archive). The archive's own README describes it as seed data for a replay environment.

## The idea: learn the environment

Train a model that, given the conversation so far and the agent's next tool call, predicts the tool's response. If its answers are good enough, it can stand in for the real tools. Agent runs could then be replayed and branched offline, RL rollouts run at scale, and agent changes tested without touching any customer system.

- **Supervised fine-tuning on the traces themselves.** Every tool response in the archive is already a training target. Flipping the roles (the agent's calls become the user turns, the tool's responses become the assistant turns) makes the environment the thing the model learns. The loss falls only on tool responses, never on the agent's text or calls, so the model learns how the world answers, not how the agent behaves.
- **A small model** (`qwen/qwen3.5-4b` with a LoRA adapter). A simulator is called once per tool call in every rollout, so it has to be cheap and fast. It is also the model the sister experiment used, which keeps the two comparable.

## What we needed to find out

1. **Can it learn this environment at all, and for which tools?** The expectation going in was that the tools would differ:
   - Deterministic tools (acknowledgements, state writes, schema lookups) should be learnable.
   - Data lookups (SQL, trends) should get the right structure but not the right values.
   - Repository tools (grep, file reads) can only be invented, since the model never sees the repo.
2. **Does it work for customers it has never seen?** A simulator has to cover new accounts. So the train/eval split is by team, and every evaluation uses teams absent from training.
3. **Are its outputs usable, not just likely?** A model can score a good likelihood while producing templated, repetitive or copied text. So the evaluation goes beyond held-out NLL: greedy generation metrics, a collapse and variability probe, and side-by-side views of whole held-out runs.
4. **Does it keep state?** An environment for RL must be consistent: if the agent writes something and then reads it back, the read should show the write. Closed-loop checks test exactly that.
5. **How should the long runs and the volume of data be used?** 70.6% of runs exceed the trainer's 32,768-token sequence limit, and there are far more runs than one experiment needs. This raised two questions: how to train on long runs, and whether more distinct runs or more passes over the same runs helps more.

## Why it is designed this way

- **Comparable to the sister experiment.** The benchmark run copies its setup: same model, adapter, schedule, batching and metrics. It also uses the same Filter #1: whole traces of at most ~30k tokens, one sequence each, never sliced.
- **The Grad Trainer API, not a recipe.** The run needs things a recipe doesn't offer: masking individual responses, exact gradient accumulation across micro-batches, data streamed during training, and custom evaluations logged to the trainer page.
- **Truncated responses are masked.** When the agent's harness cut a tool output, the stored text is an artifact of the harness, not the tool's behaviour.
- **Teacher-forced evaluation.** At every call the model sees the real history, so each mock is judged on its own and early mistakes don't compound. Error compounding is a separate question, which the closed-loop checks address.
- **Per-tool and early vs late metrics.** A single average hides that tools differ in predictability, and that later windows of a long run see less history.
- **Windows with carry for long runs.** A long run is split into windows that fit the limit. Each later window restarts with the task prompt plus the last ~8k tokens of history as context, so nearly every response can be trained on while keeping the recent context that responses depend on.
- **Streaming instead of epochs.** With far more runs than needed, a single pass over a stream of fresh runs (each used once) tests whether distinct data beats repetition.

## What the results say so far (measured, Dec 9–11 2026)

- **SFT learns the environment's structure.** On 990 short traces over 2 epochs ($19.63), held-out perplexity fell from 18.4 to 3.6.
  - Acknowledgement tools became nearly exact, and SQL results reached perplexity 1.9.
  - Repository and memory-search tools stayed hardest (3.3–4.4).
- **Outputs are not collapsed.**
  - Outputs follow the call and are not copied from context or memorized from other teams.
  - How much samples agree with each other predicts how accurate they are (ρ = 0.78).
  - The main failure is greedy decoding looping on long outputs. Sampling at temperature 1 removes it: loops fell from 49 to 4 of 180 calls in a 16-trace replay.
- **The simulator does not track state.** After writing a note to the scratchpad, a read of it does not return the note. Nothing in the training data teaches read-after-write.
- **Windows with carry make the archive usable.** They put 98% of the archive's tool responses within reach, against 14% under Filter #1 (estimated).
- **Distinct data beats repetition.** Both runs were scored on the same held-out windows.
  - The single-pass stream has seen about 10,000 distinct runs and is still improving: NLL 0.983 at step 3,978 of 4,688.
  - Ten epochs over 1,100 runs peaked at 1.041 after epoch 2, then overfit to 1.283 by epoch 8 and was stopped.
- **In whole held-out runs, outputs are well-formed but content-limited.** They are often exact for structured tools. For repository contents and data values they are plausible but invented.

## Limits

- **Scope.** These results hold for PostHog Signals traces and this 4B model. They should not be assumed for other agents, tools or models without new measurements.
- **Unseen facts.** The simulator cannot know facts it never saw, such as file contents in a customer's repo or real event counts. It reproduces the shape of responses, not their facts.
- **Teacher-forced metrics.** They overstate how well a full simulated rollout holds together, and closed-loop consistency is unsolved.
- **Private data.** The traces are customer data, so models and viewers built from them stay internal.

## What comes next

- **Finish and evaluate.** Complete the streaming run, then evaluate its final checkpoint with the probe and the whole-run viewer.
- **Closed-loop rollouts.** Run the real agent against the simulator end to end and compare those runs with real ones.
- **State tracking.** Train it with synthetic write-then-read pairs, or keep explicit state for tools like the scratchpad.
- **Grounding for repository tools.** Give the simulator the relevant files, if repository fidelity matters for the use case.
- **Longer sequences.** With 64k sequences, 99% of runs would fit whole, with no windows needed.
