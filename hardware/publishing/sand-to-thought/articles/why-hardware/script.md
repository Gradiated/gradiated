# Why hardware?

<!-- scene: specialization-of-models -->

## The specialization of models

When a job has to be done well, we tend to reach for a frontier model.

<!-- scene: rocket-assembly -->

A massive frontier model behaves as an umbrella covering vast fields of knowledge and skillsets. They can perform extremely well across various domains.

<!-- scene: riemann -->

Recently, a frontier model proved the Riemann hypothesis, a 167-year-old unsolved conjecture about the pattern of prime numbers.[@riemann-clay; @riemann-proof; @riemann-verification] This was arguably the holy grail of mathematics.

<!-- scene: price-history -->

At the same time, the same level of LLM performance is getting cheaper. Much cheaper. One study found that the price for a model at the same level of intelligence fell about 13× a year from 2023 to 2026. A separate study found a drop of 5–10× a year on its maths and science tests.[@epoch-price; @price-of-progress]

<!-- scene: model-size -->

As intelligence gets cheaper, smaller models are reaching levels of performance that once took much larger ones.[@stanford-model-size]

For now, one billion paramter LLMs are still only as good as high school students [@violetto; @aime-scores] If these trajectories hold, it may be possible to solve millenium problems for 1/10th the cost and on 1/10th the hardware. Perhaps a model small enough to run on a phone may one day prove something on the scale of the Riemann hypothesis.

<!-- scene: specialists -->


But most tasks do not require something that can solve the Riemann hypothesis, or has memorised in its brain all the works of Shakespeare - these excess cognitive abilities and knowledge stores are generally unecessary.

<!-- scene: specialist-tasks -->

We believe that the more sensible approach is to break these frontier models apart into smaller, bespoke models to perform specialised tasks more quickly and cheaply at the same frontier intelligence.

<!-- scene: the-stack -->

## The stack

With this belief, let's now set our target, or rather, our unreachable limit: to lower the cost and energy of intelligence to zero. What is our path to this target, and what else must we optimise for? Speed? How long someone waits for the first token? Or perhaps we must to make sure that we can be as flexible as possible in the future, knowing that LLMs, supply chains and requirements are always changing?

<!-- scene: stack-layers -->

We are going to search for this answer from the top down. We begin at the top of the AI stack, by looking carefully at each task required.

<!-- scene: stack-task -->

Through our work directly with customers, we will find tranches of repetitive, stable tasks. Let's take one on them.

<!-- scene: stack-infrastructure -->

The software takes a stream of requests and works out how to run them. It decides which model handles each request, which requests go first, which can run together and where work can be reused.

<!-- scene: stack-chip -->

Tasks will run on either our home-grown chips or on optimal hardware at our facilities.

<!-- scene: stack-data-centres -->

These processors will be housed in the most efficient way possible, with a range of connectivity, networking and cooling requirements all designed to lower the energy for this task.

<!-- scene: stack-power -->

The location and power supply for our machines will be the bottom line: all scaling and enhancement must fundamentally be limited by energy, thus our streamlining pathway leads us to and finishes here.

<!-- scene: stack-overview -->

## The view

In this fast-changing environment, to give ourselves the most room to improve and the most flexibility to thrive, we must step back and look at the whole stack.

<!-- scene: stack-choices -->

There are choices at every layer, and each decision shapes the ones below it. That’s why different tasks are better suited to different routes.

<!-- scene: stack-focus-today -->

Right now we’re working at the top of the stack. We start with the jobs our customers do again and again, and learn what it takes to do them well. We’re already training small, bespoke models that can match frontier models on some of those specific jobs.

If we stick to software, we can only optimise up to the theoretical limit set by the stack below us. To change that limit, we need access to the layers beneath it.

<!-- scene: stack-focus-next -->

This is why we have to go all the way down to power. Squeezing out the highest energy efficiency per token is heavily dependent on every layer - with the strongest deciding factor being the final energy layer itself.

<!-- scene: stack-changing-routes -->

As our models and tasks at the top of the stack change, so can the optimal routes downwards. Having a hand in every layer gives us more knobs to turn, more room to manouvre, and leaves us with a funamentally more resilient structure. We need to carefully plan for maximum flexibility in the future, which will be crucial in this fast paced environment, whilst minimizing any trade-offs for our energy efficiency target.

Our inference business lets us see which jobs are growing, which model architectures customers use and how/when inference performs best. Most importantly, it will tell us if any jobs are worth building hardware around. Once we know which jobs are worth building for, we can measure how much memory their models need and which calculations take the most time. Our own inference service will be the only customer for any hardware we build, which enables our top-layer customer understanding to be used to its full potential.

We can streamline to an extent that horizontal companies cannot.
