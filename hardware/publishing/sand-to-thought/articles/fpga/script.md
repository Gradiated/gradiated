# We put a tiny LLM on an FPGA. How fast could it go?

<!-- scene: reconfigure -->

## A chip that can change its job

A field-programmable gate array, or FPGA, is a chip whose internal circuit we can configure after manufacture. Think of it as blank slate of of available logic blocks and wires arranged in a grid which we can connect in almost any way we'd like.[@fpga-introduction] The transistors and metal wires already exist, but logic outputs and signal pathways can be written into small SRAM memory blocks spread throughout the chip.

In this article we will demonstrate the basic workings of an FPGA along with all its advantages, such as configurability (they are **P**rogrammable in the **F**ield), speed, parallelisability and ability to simultaneously read and control huge numbers of inputs and outputs. Its disadvantages include high cost and power consumption, and complexity. Later we will use our FPGA (AMD's KRIA KV260) to run inference of a tiny LLM, and explore ways of improving performance.

<!-- scene: map-io -->

Around the edge of the chip, input/output blocks connect the internal circuit to physical pins and thus the outside world. Pins can be configured to receive signals, send them, or do both.[@fpga-bidirectional-io] Other dedicated pins such as the power supply are not shown.

This large number of connections lets an FPGA exchange several streams of data at once. This is useful anywhere needing lots of fast data movement: cameras, large displays, robots and drones. However the achievable data rate depends also on the user's custom design implemented within the FPGA's circuits, not simply the number of pins.[@sensor-processing]

<!-- scene: map-logic -->

The larger squares are configurable logic blocks, or CLBs. Each contains circuitry with stored settings that we can choose, dictating how it transforms its incoming signals into outputs. Later, we will open one up and see how it stores and performs a simple task.[@clb-overview]

<!-- scene: map-routing -->

The CLBs and I/Os are interconnected by many wires carrying electrical signals.

<!-- scene: map-junctions -->

The routes these wires take is chosen by electrically controlled, configurable switches. Stored settings at the wire junctions choose which wire segments they connect, directing signals through the chip.[@routing-interconnect]

<!-- scene: first-circuit -->

Let’s configure our first circuit. We can represent one bit, either `0` or `1`, using a low or high voltage respectively. A logic gate is a circuit that takes one or several inputs and produces an output bit according to a set rule.

We choose two pins as inputs, `A` and `B`, and one as an output. Our selected paths lead through the upper-left CLB, which we have configured to perform the logic gate AND: its output is `1` only when both inputs are `1`. With `A = 1` and `B = 1`, the output is `1`.

<!-- scene: input-change -->

Say `B` now changes to `0`. The inputs are no longer both `1`, so the output becomes `0`. The AND rule and connections stay in place: the circuit responds to a new input without being reconfigured.

<!-- scene: rule-change -->

Now keep `A` at `1` and `B` at `0`, and change the stored rule in the CLB to OR. OR outputs `1` if at least one input is `1`, so our output changes to `1`. The same block and paths perform a different function because we changed a setting inside the CLB.

Changing an input supplies new data. Changing the stored rule reconfigures how that data is processed. Before peering inside a CLB to explore how they work, let’s consider why engineers use FPGAs at all.

<!-- scene: why-fpgas -->

## Why use an FPGA?

Imagine our chip among the electronics of the ATLAS particle detector at CERN. Particles produced in a collision scatter and pass through layers of sensors, which produce electrical signals for the processing electronics.[@detector-signals] There is far too much data to record in full.

The first stage of filtering looks at signals from several parts of the detector. FPGAs help identify promising events from the energy measured by the detector. The first stage can take in about 40 million events per second and passes on around 100,000 for closer analysis.[@atlas-trigger]

<!-- scene: why-display -->

Now imagine the same chip sits between incoming live video and a set of large LED displays, perhaps at a live concert. Each display tile needs the correct pixels at the correct time, with as little delay as possible. The FPGA organises the picture and sends several streams of pixels to the LED display circuits in parallel.[@led-video-display]

This case requires a large amount of both input and output data processing each second, and very meticulous and coordinated timing. A good FPGA design can do all of this at once.

<!-- scene: why-prototype -->

And for perhaps our most relevant use case: testing a circuit we might eventually manufacture as an application-specific integrated circuit, or ASIC: a chip designed to accelerate a particular tast, but unalterable once mass-produced. Engineers can load a proposed design, supply test inputs, read the results and reconfigure the FPGA to correct mistakes before making the final custom chip.[@fpga-prototyping] The prototype tests behaviour rather than the final ASIC’s speed or power consumption.

These examples show the advantages we introduced at the start. At CERN, an FPGA processes many inputs in parallel to make fast decisions. For the display, it coordinates many outputs with precise timing. In the prototype, reconfigurability lets engineers correct and test a design without manufacturing another chip.

The trade-offs matter too: our design must fit the chip’s available resources, and making it work can be complex. We’ll also consider cost and power consumption, which often make other chips a better choice for most tasks. First, let’s return to the chip and open one logic block to understand how these capabilities work.

<!-- scene: inside-chip -->

## Inside a logic block

Let's zoom in on one configurable logic block.

<!-- scene: clb-resources -->

A CLB contains several look-up tables, or *LUTs*: small circuits that store an output for each possible combination of inputs. It also contains *flip-flops*, which remember results. We’ll examine each in turn. CLBs in our FPGA contain eight LUTs and sixteen flip-flops, alongside other circuitry.[@clb-overview]

<!-- scene: inside-clb -->

We will follow one LUT and one flip-flop. We’ll start with how the LUT produces a result in a small corner of the FPGA chip, then see how the flip-flop remembers and moves it.

<!-- scene: truth-table -->

A LUT implements a logical rule by storing the output bit for every possible combination of inputs. Our example has two inputs, `A` and `B`, giving four combinations: `AB = 00`, `01`, `10` and `11`. This means we need four storage bits to decide what the output should be for each of these inputs.

In the figure, the `AB` column labels these input combinations. For each input, there is a stored output answer in SRAM, resulting in four bits of SRAM. The input signals `A = 1` and `B = 0`, select the SRAM answer bit for `10`. For AND, shown in the figure now, that answer is `0`: only `11` gives `1`. Changing the stored answers in SRAM changes the logic rule. OR, for example, gives `1` whenever either input is `1`:

| `A` | `B` | Stored SRAM for AND | Stored SRAM for OR |
| --- | --- | --------------------- | -------------------- |
| `0` | `0` | `0`                   | `0`                  |
| `0` | `1` | `0`                   | `1`                  |
| `1` | `0` | `0`                   | `1`                  |
| `1` | `1` | `1`                   | `1`                  |

<!-- scene: selector -->

Selection circuits called [multiplexers](/library/sand-to-thought/how-to-get-an-answer-out-of-sand/#sand-select-values), labelled MUX, connect one of those answers to the output. A two-input MUX uses a selection bit to choose its first input for `0` or its second for `1`.[@multiplexers]

Here, the input `B` is connected to the first two MUXes, and selects within each pair of answers. `A` is connected to the final MUX and selects between the pairs. With `A = 0` and `B = 1`, the final MUX selects the top channel and the top MUX selects its lower input, resulting in a final output with the answer from SRAM row `01`, which is `0`, as expected for AND. The input signals are designed to select a path through the circuit. They do not search the rows one after another or rewrite the stored answers.[@lut-table-lookup]

Let’s make the same change we saw at the start, from AND to OR, by rewriting those two bits.

<!-- scene: stored-bit -->

## Writing the stored rule

Let's zoom into the SRAM block for row `01`. Static random-access memory, or SRAM, uses the feedback principle we explored in [Sand to Thought’s Memory chapter](/library/sand-to-thought/how-to-get-an-answer-out-of-sand/#sand-latch). In this case, two connected NOT gates reinforce opposite values (while power is supplied).[@sram-writing]

The triangles with small circles at their tips represent NOT gates, each [built from two transistors](/library/sand-to-thought/fabricating-a-transistor/#fab-destination). The two dots on the wires show where each NOT gate’s output connects to the other’s input. The right side of the cell holds the LUT’s stored answer. The left side of the cell holds the opposite value. The two access transistors act as switches that connect each side of the cell to its writing wire. Together, the NOT gates and switches use just six transistors, making a compact, rewritable cell.[@sram-writing]

With access set to `0`, the switches are off and the cell holds `0`, even though the writing wires are ready to change it.

<!-- scene: write-and-hold -->

To store a `1`, we set the left writing wire to `0` and the right one to `1`. Turning access on connects the writing wires to the cell. The left side of the cell goes low. The right side of the cell goes high, changing the stored answer to `1`.[@sram-writing]

<details>
<summary>Don't we get a short circuit?</summary>

Yes, briefly. During a write, current can flow from the power supply to ground (0 V).

<figure class="fpga-inline-circuit">
<img src="/assets/fpga/sram-write-contention.svg" width="524" height="366" alt="Six-transistor SRAM cell. Moving yellow dots trace one temporary current path from the supply through a pull-up and an access transistor to a writing wire held at ground by the external writing circuitry.">
</figure>

The writing circuit pulls the left side of the cell low. The right side goes high, switching off the transistor at the top left. That cuts off the current.[@sram-writing]

</details>

<!-- scene: cell-hold -->

Turn access off again. The writing wires are isolated from the storage circuit, and powered feedback maintains the new answer. We have successfully programmed this storage cell from a `0` to a `1`.

<!-- scene: lut -->

Now zoom back out to the complete LUT. We changed row `AB = 01` from `0` to `1`. Repeating that write for row `10` completes the change from AND’s `0, 0, 0, 1` to OR’s `0, 1, 1, 1`. The selector circuit formed of MUXes stays the same, all that needs to change are the SRAM answer bits. We have rewritten the answers to convert this LUT into an OR gate.

For a LUT with `n` inputs and one output, we need `2ⁿ` SRAM answers: four inputs need `2⁴ = 16`, while six need `2⁶ = 64`. Several LUTs can be stacked together to perform more complex functions.[@lut-table-lookup] A larger LUT can reduce the number of logic stages and wired connections, but each extra input doubles its answer storage. In our MUX design, it also doubles the number of branches. Manufacturers balance these costs against speed.[@lut-size-tradeoff]

We will return to how this SRAM configuration data reaches the chip later.

<!-- scene: flip-flop -->

## Keeping a result

Let's zoom back out to our CLB. After the LUT comes a flip-flop: a circuit whose output remembers one bit. It is designed to hold, at its output, the last bit value fed into its input, when the clock was last triggered. Between clock triggers, it holds that saved value even if the input changes, which allows the LUT's previous result to be held steady and passed into later LUTs/CLBs for processing while the preceding LUT calculates the next value. Here, the LUT has prepared `1`, but the flip-flop still holds `0` from an earlier capture.[@nandland-flip-flops]

For a closer look inside a flip-flop, see MIT’s illustrated explanation.[@flip-flop-latches]

<!-- scene: logic-block -->

Now the clock is triggered, and the flip-flop captures the waiting `1` from the LUT. The bit's signal moves from the input side to the output side, and the saved value becomes `1`. Each later clock pulse captures the input again. Between pulses, the saved output stays in place.

<!-- scene: flip-flop-hold -->

Now let's pause the clock and change the LUT’s inputs, forcing its output become `0`. With no new trigger, the flip-flop’s saved value stays `1`.

The MUX on the right chooses what leaves the logic block. It can send the LUT’s new `0` straight through to be immediately processed or pass on the `1` the flip-flop has buffered from the last clock pulse.

<!-- scene: clb-output-setting -->

A stored setting chooses between the LUT’s direct output and its saved result.[@clb-overview] In our diagram, an SRAM bit tells the MUX which path to use. Here the setting is `1`, so the MUX selects the flip-flop and the block sends out the saved `1`.

The LUT’s SRAM configuration remembers the logic or function the LUT should enact, while the flip-flop's memory remembers and buffers a result produced as the circuit runs. We will introduce more kinds of memory and their uses in our FPGA later.

<!-- scene: routing-grid -->

## Choosing the connections

Now we zoom back out to see the whole chip. While one CLB can only perform simple calculations among its array of LUTs and flip-flops, combining blocks introduces the possibility to perform much larger, more complex maths and functions. This programmable routing is achieved using the wires and configurable switches between CLBs.

Let's zoom into one particular switch at the junction between four CLBs. This switch is connected to, at its inputs, a wire from the upper-left CLB `1` and the one below it (`4`). Its output feeds into the central CLB `5`.

<!-- scene: routing-switch -->

Inside, another MUX connects one of two incoming wires to an outgoing wire.[@multiplexers] A configuration SRAM cell holds a bit whose voltage controls the MUX's transistors. With its SRAM set to `0`, the CLB `1` is connected to CLB `5`, carrying signal `1`. The lower wire remains unselected.

This is another important use of SRAM configuration memory: here it remembers a connection choice rather than a LUT answer. This setting stays in place while data signals pass through, and the MUX behaves as a railway switch for voltage. Each junction contains many MUXes and configuration bits, giving us much freedom in the connections between CLBs.

<!-- scene: routing-change -->

Rewrite the SRAM setting to `1`. Now, CLB `4` is connected to CLB `5`, carrying signal `0`. The transistors inside the MUX now select a different existing path - the wires themselves have not moved.

Each of these switches take up space. Compared with a hardwired chip wired for the same job, signals may travel along longer wires or through more switches. Charging and discharging those longer wires and extra connections can use more energy and take more time, but this is the trade-off for configurability.[@fpga-asic]

<!-- scene: configuration-map -->

We changed one connection by rewriting a single bit. How do we load all the SRAM settings for a whole circuit?

<!-- scene: configuration-source -->

## Configuring the whole chip

Let’s widen the circuit to allow more blocks on our chip. To configure an FPGA, we load a file of settings called a *bitstream*. In this example, the bitstream is stored in off-chip flash memory.[@configuration-load] Flash retains its contents when the power is off.[@flash-memory] On [our KV260](#fpga-our-board), Linux loads the inference bitstream from microSD.[@kv260-bitstream-load] The *configuration block* on the chip receives these settings and writes them into memory spread throughout the logic and routing. AMD calls the cells that hold the settings *configuration latches*. They can be rewritten and hold their settings while the chip is powered, like the SRAM cell we drew earlier.[@configuration-physical]

Before we can load a bitstream, design tools have to fit our circuit into the available blocks, find routes between them and check that signals arrive in time for the next clock edge. A design can give the right answers in simulation and still miss its timing target. An early version of our inference circuit missed its target of `100 MHz`, or 100 million clock cycles per second.

<!-- scene: configuration-distribute -->

The configuration block has a dedicated path for loading settings.[@configuration-load] Here we show it writing a red `0` into the routing MUX’s storage cell. This selects the upper incoming wire connecting CLB `1` to CLB `5`.

<!-- scene: configuration-luts -->

Looking inside CLB 1 we see four simplified LUTs, each with four SRAM answer bits. Our configuration block sends data to each, setting each LUT to respectively perform AND, OR, NOR (NOT OR) and NAND (NOT AND) operations. In reality this writing occurs in batches.[@configuration-frames]

<!-- scene: clock-network -->

All the many flip-flops inside CLBs also need a shared clock to coordinate when to move results across to their next position. Let's add a clock system to distribute an incoming clock through a dedicated network of wires and buffers, separate from ordinary data routing. This delivers the oscillating clock signal across the chip with minimal difference in arrival times.[@clock-network]

<!-- scene: resources-map -->

## Memory and arithmetic

So far, we have used SRAM to hold settings, and flip-flops to hold results. But suppose our circuit receives a stream of, say, sensor readings and needs to keep many of them for later. We need somewhere to store a collection of numbers.

Some LUTs can use their SRAM to hold working data. This use is called *distributed RAM*.[@distributed-ram] It is useful for small memories, but storing larger collections this way can use up the CLBs we need for calculations and control.

To fix this problem, let’s introduce *block RAM*, or BRAM, a dedicated memory for working data. Each address selects a group of bits that the circuit can read or write together. We could save one reading at address `0`, the next at `1` and so on, to read them back when needed, much like the memory array we built in [Sand to Thought’s Memory chapter](/library/sand-to-thought/how-to-get-an-answer-out-of-sand/#sand-memory-array).

<!-- scene: block-ram -->

Let’s zoom into that memory block. Like the LUT storage, BRAM uses SRAM cells. Here we will store information for the circuit to work on, rather than the answers that define a LUT’s logic rule. Saving a new reading changes the data at the chosen address.

Our KV260’s FPGA has 144 BRAM blocks, together providing about 660 kilobytes (KB) of storage. Its LUTs can also provide up to roughly 450 KB of distributed RAM.[@our-memory-capacity]

Our FPGA also has 64 larger dedicated SRAM blocks called *UltraRAM*, providing another 2.4 megabytes (MB) of storage.[@our-memory-capacity] Each holds eight times as much as a BRAM block and can be linked to others to store larger collections of data, such as model weights, without using LUTs for storage.[@ultraram]

Our example has four memory locations, each holding four bits. The thick lines with slashes represent bundles of wires, called *buses*. The address bus has two wires, each carrying one bit. Together they carry the signals `00`, `01`, `10` or `11`, selecting locations `0`, `1`, `2` or `3`. Each data bus (read or write) has four wires and carries four bits at once, such as `0011` for the number `3`. To read, the circuit supplies an address and receives the stored bits. To write, it supplies an address, the new bits and a write-enable signal, set to `1` to allow writing or `0` to prevent it. The clock pulse determines when the memory carries out the read or write.[@nandland-block-ram]

In the figure, each square is one SRAM bit, with green `1`s and red `0`s. Our example begins with a BRAM full of SRAM zeros, then automatically writes random values to different addresses. You can pause it and choose your own address and data. Write enable opens the small gate on the data bus (this is a visual aid, not a literal moving part). The selected row saves the new bits when the clock pulse arrives.

The address, data and control wires connect to other blocks through the routing grid, allowing CLBs to control BRAM.[@routing-interconnect]

<!-- scene: arithmetic-map -->

We can now store our readings and processed data, but what if we want to perform the common task of multiplication? We could build a multiplier from LUTs and other CLB circuitry, but this can use up many resources.

Adding two unsigned 12-bit numbers would take roughly a dozen LUTs plus dedicated carry logic, based on AMD’s example of an eight-bit adder.[@adder-lut-estimate] A carry chain gives carries a dedicated path between neighbouring logic cells, speeding up addition.[@fpga-carry-logic] On its XCZU9EG chip, AMD reports 125 and 141 LUTs for two versions of a 12-bit multiplier built without DSPs.[@multiplier-lut-utilisation] On our FPGA, the same multiplication fits into one DSP block.[@dsp-arithmetic]

A *digital signal processing* block, or DSP block, provides dedicated multiplication and addition circuitry already hardwired into the silicon, leaving more CLBs free for other tasks. Its specialised circuitry can be faster and use less power than an equivalent circuit built from CLBs.

<!-- scene: arithmetic-blocks -->

Let’s zoom into a DSP block. Here, a stored reading of `3` is multiplied by `2`, producing `6`. The ready-made multiplication circuitry is already there, connected to inputs. We only need to configure how to connect it, rather than constructing the multiplier from LUTs. [See Xilinx’s detailed DSP block diagram.](https://docs.amd.com/api/khub/documents/pTysoma4TYgNH95BrY1Sbw/content#page=8)

<!-- scene: arithmetic-accumulate -->

DSP blocks can also add each new product to a *running total*, the sum of the products processed so far, which turns out to often be very useful.[@dsp-arithmetic] The DSP’s built-in output register holds this total between clock edges. It uses one flip-flop for each bit of the total. The saved register value starts at `0`. The multiplier supplies `6`, and the adder prepares `0 + 6 = 6`. The register holds `0` until the next clock edge.

<!-- scene: arithmetic-save -->

Upon a clock trigger, the register replaces `0` with `6`. Its output connects back to the adder along the lower wire which lets the next addition use the running total.

<!-- scene: arithmetic-next -->

Say we have a new set of inputs `2 × 2` producing `4`. The adder combines this with our saved `6`, preparing `6 + 4 = 10`. The next clock trigger replaces the saved total with `10`. We have added two products, `6` and `4`, using the same multiplier, adder and register.

<!-- scene: pins -->

Finally, the I/O blocks around the chip's edge provide another source of input and output data. They receive signals from physical pins and drive signals out through them.

In this example, a signal from an input pin starts the calculation. The CLBs tell BRAM which pair of numbers to send to the DSP. The DSP updates the running total, and the result leaves through an output pin.

Our inference design will use DSPs this way, reusing the arithmetic circuitry across many pairs and we will follow how a neural network activation calculation maps on to a DSP soon.

<!-- scene: memory-roles -->

Configuration SRAM memory holds the settings that define the circuit’s logic and connections. Flip-flops keep individual bits, such as those in the DSP’s running total, directly available to the logic that uses them. Some LUTs can store small collections of working data as distributed RAM.[@distributed-ram] BRAM provides a dedicated data bank that packs more bits into the same chip area than a bank of flip-flops. The trade-off is that the circuit can read or write only a few bits per block at a time.[@fpga-architecture]

In our inference design, we use BRAM for the model’s weights and for the KV cache.

<!-- scene: resource-columns -->

Real FPGAs contain many copies of CLB, BRAM and DSP blocks. Different chip families provide different mixes, quantities and memory configuration.[@resource-columns]

Together, these blocks form a simple FPGA: BRAM holds data, DSPs multiply and add, and CLBs implement the remaining logic, save results and control what happens next. Routing carries signals between them, while the clock coordinates when calculations are performed and results are captured. By configuring these blocks of specialised circuits and their connections, we can build our neural-network inference circuit.

<!-- scene: neuron-map -->

## Our FPGA’s first neuron

Our goal is to run a tiny language model on our FPGA. Given some text, it predicts the next piece of text, called a *token*. It then uses that token to help predict the next one.

We trained an extremely small, rather mindless model with 26,720 parameters on forty-eight chip jokes we wrote ourselves. It is heavily overfitted, so it tends to repeat the jokes it has seen. Our tiny model shares the basic architecture of much larger language models. It gives us a way to test, on a small scale, ideas that could make inference faster or more energy-efficient on larger models.

<!-- scene: network-layers -->

Each token starts as a list of learned numbers. Attention combines information from this token and earlier ones. The next set of results from calculations in the feed-forward network is added to those numbers again, and the model uses the final result to score possible next tokens.

<!-- scene: network-sum -->

Let’s zoom into one of those calculations. Each incoming number is multiplied by a *weight*, a number learned during training. Adding the products gives a weighted sum. This is the arithmetic at the heart of an artificial neuron.[@neural-network-basics]

To make it easy to follow, we show just two inputs, `3` and `2`, with weights of `2` and `−1` for each connection.

<!-- scene: network-products -->

The first connection contributes `3 × 2 = 6`. The second contributes `2 × (−1) = −2`, reducing the total. Together they give `6 + (−2) = 4`. The result becomes one of the numbers used by the next calculation in the next neural network layer. The weights stay fixed throughout.

<!-- scene: neuron-hardware -->

We already have the FPGA blocks needed for this sum. BRAM holds the input numbers and weights. CLBs control which pair to read next, and a DSP multiplies the pair and adds its product to a running total.

The two input–weight pairs can take turns through the same DSP. We can reuse that circuitry for other neurons too. Let’s open it and follow the same numbers.

<!-- scene: neuron -->

First, memory supplies input `3` and weight `2`. The multiplier produces `6`. Our running total starts at `0`, so the adder prepares `0 + 6 = 6`. A clock edge saves `6` in the DSP’s register, just as in our earlier running-total example.

<!-- scene: neuron-next -->

Next, memory supplies input `2` and weight `−1`. The same multiplier now produces `−2`. The adder combines it with the saved `6`, and the next clock edge saves `4`. We have carried out both connections using one multiplier, one adder and one register.

This is one small part of a neuron’s calculation. Neural networks also apply rules that reshape these sums before passing numbers onward. Our transformer combines many such calculations to produce its next-token scores.

<details>
<summary>Can our neural network use fixed-point numbers?</summary>

Fixed-point numbers represent fractions using integers and an agreed scale. If we count in sixteenths, stored `20` means `20 ÷ 16 = 1.25`. Using fewer bits saves memory and can simplify the arithmetic, but rounding can change the model’s predictions.[@inference-quantisation]

Each input and weight in our weighted sum fits in 16 bits. A product can need up to 32 bits, and adding many products can take even more room. The DSP keeps the running total in 48 bits. Once it has added all the products, we convert the total from the products’ scale to the scale used for the output, then round it to an integer for 16-bit storage.

</details>

<!-- scene: transformer-cache-map -->

## Running a tiny transformer

The first words of a sentence can change what comes next. Our transformer uses *attention* to decide how much information to draw from each token it has processed so far. Each time it processes a token, it makes a *key* and a *value*, both lists of numbers. The key helps a later token decide how much to draw on this position. The value supplies the numbers it can draw on. The multiply-and-add operation we just followed helps make these lists. Let’s zoom back out from the DSP to see where we keep them.

<!-- scene: transformer-cache -->

Let’s open BRAM. The first two rows of the *KV cache* hold keys and values for tokens we’ve already processed. Each new token adds its own pair.[@kv-cache-explainer] Attention compares the current token’s *query*, another list of numbers, with the stored keys to decide how much of each value to mix in.[@transformer-attention]

To calculate the query, the FPGA starts with the same weighted sum we saw in the neuron example. For each sum, the FPGA reuses one DSP multiplier 32 times, multiplying one input by its learned weight each time. It adds each product to a running total. Each sum gives one number in the query. For the next number, the FPGA uses the same inputs with a different set of weights.

Each square represents one number. Each key and value has one grid per attention head. We follow the first head.

Each token adds `128` bytes to our cache. Saving those numbers lets us reuse them for later predictions. The learned weights stay the same as the cache grows.

<details>
<summary>How are the cache addresses arranged?</summary>

There is room for `256` tokens, including the start token, so the cache can hold `32 KiB`. Keys and values occupy separate memory banks. In each bank, a token takes up thirty-two consecutive entries, each holding one two-byte number. The entry index is `position × 32 + coordinate`, where the coordinate is the number’s place within the key or value, counting from zero.

</details>

<!-- scene: token-journey -->

Let’s follow the first two predictions from a request containing the letter `a`. Once the FPGA has processed the prompt, it sends a list of scores to the CPU. The CPU picks the token with the highest score, adds it to the output and sends it back through the model. That pass adds another entry to the cache and produces scores for the next token.

Picking the highest score is a simple job for the CPU. Sending it all 320 scores also lets us compare the FPGA’s results with our software model. The round trip adds time to every prediction as the FPGA waits for the chosen token to come back. In our first experiment, we move that choice onto the FPGA and measure the time saved.

<details>
<summary>How exactly is text encoded and a token chosen?</summary>

Our model splits each byte of the prompt into two input tokens. The letter `a` is one byte, so it becomes two tokens after the start token. On output, each token that contributes to the reply represents one byte.

UTF-8 represents text as bytes. Split each input byte into its high and low hexadecimal digits. For byte `b`, the tokens are `272 + (b >> 4)` and `288 + (b & 15)`. The start token is `256`. For example, `a` is byte `97`, hexadecimal `61`. Its high digit gives `272 + 6 = 278`, and its low digit gives `288 + 1 = 289`. With the start token, that is `[256, 278, 289]`. This encoding is lossless. Inputs longer than forty-eight bytes are rejected, rather than silently cut short.

Output byte tokens are `0` through `255`. The end token is `257`, and the vocabulary has `320` slots in total. The CPU uses *argmax*, choosing the largest of all `320` scores without random sampling. There is no input hash, joke identifier, sentence lookup, retry or output replacement. Each request starts a new completion rather than retaining a chat history.

</details>

<details>
<summary>What is inside our tiny model?</summary>

Our model has one Llama-style transformer block with an attention section and a feed-forward network.[@llama-architecture] It represents each token with thirty-two numbers, and its two attention heads each work with sixteen. The feed-forward network expands the list to 128 numbers before bringing it back to thirty-two. The model’s 16-bit weights occupy `53,440` bytes.

</details>

<!-- scene: our-board -->

Let’s return to our KV260 and see where its parts sit. A smaller board mounted on it, the K26 module, carries a Zynq UltraScale+ chip. The chip combines Arm CPUs that run software with the FPGA we have introduced.[@our-board-system] Both are built from the kinds of [logic gates we met in Sand to Thought](/library/sand-to-thought/how-to-get-an-answer-out-of-sand/#sand-not). The larger carrier board provides power and connections to other devices.[@our-board]

- **DDR4 RAM**, on the module, holds running programs and working data for both the CPU and FPGA. It is separate from the FPGA’s BRAM.[@our-board-system]
- **Boot flash**, also on the module, holds the firmware that starts the board.[@kv260-boot-flash]
- **microSD** is removable storage on the carrier. In the standard KV260 setup, it holds the Linux operating system and application files.[@kv260-sd-storage]
- **Controllers** manage DDR4, boot flash and microSD. The FPGA can use the DDR4 controller without going through the CPU.[@kv260-ddr-access]
- **Power in** connects and regulates an external supply.[@kv260-power]

<!-- scene: board-request -->

With the FPGA configured and the model’s weights loaded, the laptop sends a prompt to the CPU through the carrier board’s Ethernet port. The CPU sends input tokens to the FPGA. The FPGA logic does the neural-network arithmetic and holds the KV cache in BRAM. It returns a score for each possible next token. The CPU chooses the highest-scoring token and sends it back to the FPGA for the next prediction. It also sends the token’s text to the laptop, where the reply grows one character at a time.

The CPU–FPGA exchange stays inside the Zynq chip.[@our-board-system] The FPGA reads its weights from BRAM in this build. In [experiment 12](#fpga-measure-lutram), we move some of those weights into LUT memory. In [experiment 14](#fpga-measure-ddr-weight), we will moving the weights into DDR4.

<!-- scene: measuring-inference -->

## Measuring inference on the KV260

How much faster could the same FPGA run the same transformer? With GPT-6 Astra, we iterated on the circuit while keeping the model, its weights and the maths behind its predictions the same. Each experiment took roughly 1 hour. We timed the first token and the rest of the reply separately, and measured energy usage.

<details>
<summary>How did we measure speed and energy use?</summary>

For each comparison, we ran the changed circuit and the circuit it was meant to improve in adjacent runs on the same KV260.

We kept the weights loaded, started each prompt with an empty KV cache and ran one request at a time. The three fixed prompts were `Hello`, a six-byte gibberish prompt and a 48-byte prompt. Each point in the graph averages results from all three prompts.

For the first 24 experiments, the graph uses timing from blocks that ran all three prompts together. After warm-up, the number of timed replies was varied to obtain reasonable averages.

The board’s CPU started timing just before it prepared each prompt. We measured how long the board took to produce the first token, then how quickly it produced the rest of the reply. Communication with the laptop falls outside these timings.

Through experiment 24, we averaged first-token waits across all three prompts and pooled the decode intervals. From experiment 25, we take each prompt’s median and average the three medians. The graph shows results measured on the board with a logarithmix y axis.

We logged power roughly every 50 ms. As inference got faster, a whole reply could finish between readings, so we ran replies back to back and measured their combined energy. We divided the energy supplied to the K26 module over that time by the number of output tokens. The sensor covers both the CPU and the FPGA. The energy per token also includes energy used between requests, while checking answers and by any background activity during the measurement.

</details>

<!-- scene: measure-token-loop -->

### Low-hanging fruit

Here we made simple changes to remove calculation dependence on the CPU and other redundant actions our first version was taking.

In **experiment 1**, we removed a round trip for every output token. The FPGA used to send 320 scores to the CPU and wait for one token ID in return. Now two registers on the FPGA remember the best score and its token ID as the scores arrive, remaining entirely on-FPGA-chip. The FPGA can then start the next prediction as soon as the last score is in. Decode rose from 205 to 251 tokens per second.

In **experiment 2** we also stopped scoring every prompt token. After reading the `H` in `Hello`, the next character is already available, and doesn't need to be scored, which was the case in our first version. The FPGA still saves the key and value for attention. It only needs to score the next token after the final `o`. Average first-token time fell from 125 to 108 ms, while decode stayed the same at 251 tokens per second.

<!-- scene: measure-finish-sooner -->

### Shortening arithmetic

The first experiments saved time by cutting out unnecessary work. For many of the next experiments, we sped up the calculations the FPGA still had to do. Much of inference is multiplication and addition. Doing that arithmetic in fewer clock cycles lets the FPGA produce tokens sooner. It can also save energy, even if the faster circuit draws a little more power while it runs.

In **experiment 5**, we changed when the scoring circuit reads a weight. It used to switch between reading a weight and adding its product to the score. We made the memory read the next weight from BRAM while the DSP added the current product. The board went from 422 to 461 tokens per second with the same number of DSPs.

The same idea was used over and over again in the transformer. We also shortened exact multiplication and division. The chart shows these trials in chronological order, gaps of missing experiments will be filled below.

<!-- scene: measure-feed-the-lanes -->

### Give more calculations their own lanes

A weighted sum builds up one product at a time. Give each arithmetic its own lane and running total, and the FPGA can advance several sums on the same clock tick. We used this to calculate several token scores at once, then to run both attention heads side by side. The trick is keeping every lane supplied with the numbers it needs. If they arrive late, the lane has to wait.

In **experiment 50**, small on-chip buffers kept sixteen score lanes supplied. Decode rose 15–20% across the three prompts, while first-token time barely moved, as expected. Most of the prompt processing happens before that scoring circuit kicks in. With all the later on-chip changes, the fastest measured build peaked at almost 20 thousand output tokens per second across the three prompts.

<!-- scene: measure-move-to-ddr -->

### Move the weights and cache to DDR4

Our tiny model fits in the FPGA’s on-chip memory. To see what happens when a model outgrows that memory, as any useful model is expected to, in **experiment 58** we moved the weights and persistent KV cache off-chip, into the board’s DDR4. The FPGA still did the arithmetic. Across the three test prompts, it spent 44–46% of its processing time waiting for data from memory. Compared with our fastest on-chip circuit, average decode speed fell from about 19,550 to 1,645 tokens per second, and module energy rose from 0.23 to 2.45 millijoules per output token. We kept the weights and cache in DDR4 for the next experiments and looked for ways to keep the FPGA busy while it fetched them.

<!-- scene: measure-ddr-recovery -->

In **experiment 112**, we found a way to spend less time waiting for memory. The FPGA could ask DDR4 for four groups of weights before the first group even arrived. The next requests were already underway, so there were fewer pauses between calculations. The FPGA still read the same amount of data. Compared with a fresh test of the earlier circuit, it produced 20–28% more tokens per second once the reply began and used 18% less energy per output token.

<!-- scene: measure-ddr-final -->

The final DDR4 circuit starts fetching the next group of weights while earlier calculations are still running. It keeps up to eight cache reads in flight and skips cached values whose attention weight is exactly zero.

By the end of this campaign, we had reached averaged **7,267 tokens per second** and **4.00 ms to the first token** across the three prompts. The K26 module used **0.595 millijoules per useful output token** across the mixed workload.

<!-- scene: measure-autonomous -->

### 1. Let the FPGA choose the next token

**Skip work**

Our original circuit sent all 320 scores to the CPU. Even on the same chip, copying those scores across the wire bus takes clock cycles. The CPU then had to find the highest score and send its token ID back. The FPGA needed that ID as its next input, so every round trip delayed the next prediction.

In our first experiment, the FPGA chose the token itself. The scores are calculated one at a time. One register in the CLB logic holds the best score so far. Another holds its token ID. The CLB logic compares each new score with the saved one. If it is higher, the FPGA updates both registers. After the last score, it uses the saved ID to look up the token’s embedding and start the next prediction.

We expected this to save time because the FPGA compares each score while it calculates the rest. By the time the last score arrives, only one comparison remains. The CPU can send the prompt once and collect the reply. The whole change, including buffers for the prompt and reply, used 1,446 more LUTs and 2,671 more flip-flops. It used the same 10 DSPs and 36.5 BRAM tiles. Across all three prompts, decode speed rose from 205 to 251 tokens per second. A complete reply took 545 ms on average, down from 671 ms.

<!-- scene: measure-skip -->

### 2. Skip unused next-token scores

**Skip work**

Take the prompt `Hello`. After processing `H`, our FPGA used to calculate all 320 next-token scores even though `e` was already waiting. We changed the controller, which tells the FPGA which step to run next. It is built from LUTs and flip-flops spread across several CLBs. The FPGA still saves each token’s key and value in the KV cache after running the attention block. When another prompt token is waiting, the controller skips scoring and moves straight to that token. After `o`, it starts the scoring circuit to choose the first token of the reply.

Across all three prompts, the average wait for the first token fell from 125 to 108 ms. After that, every prediction was needed, so decode speed maintained at 251 tokens per second, as expected. We still needed the scoring circuit, so DSP and BRAM use stayed the same.

<!-- scene: measure-multiply -->

### 3. Multiply four bits at a time

**More work per tick**

The DSPs we introduced earlier multiply our 16-bit inputs and weights. Some other calculations, including normalisation, use wider, 64-bit numbers. We handle these with a separate multiplication circuit, using CLBs to control the steps and hold intermediate results.

Our original circuit checked one binary digit of an input per clock cycle, starting from the right. For example, `13` is `1101` in binary, or `8 + 4 + 1`. To calculate `5 × 13`, it added `5`, skipped `10`, added `20`, then `40`, giving `65`. The possible contribution doubles at each step because each binary digit is worth twice as much as the one to its right.

We built a larger multiplication circuit that processes four binary digits per clock cycle. It uses additional DSP blocks and LUT logic to calculate each contribution and combine it with the saved partial result, reducing the multiplication from 64 steps to 16. The input numbers and final answer stayed the same. The total DSP count rose from 10 to 30. Each time the model needed one of these products, it saved 48 clock cycles. Decode speed rose from 251 to 318 tokens per second.

<!-- scene: measure-divide -->

### 4. Divide two bits at a time

**More work per tick**

We applied the same idea to division. Our original divider worked like long division in binary, finding one binary digit of the answer per clock cycle. We built a larger circuit that finds two digits per cycle, reducing a 64-bit division from 64 calculation steps to 32. The answer and the rounding at the end stayed the same.

This used 540 more LUTs and 284 more flip-flops, with the DSP count still at 30 (our division does not use DSPs). The average time for a complete reply fell from 410 to 308 ms.

<!-- scene: measure-score-pipeline -->

### 5. Read the next weight while adding

**More work per tick**

After the final normalisation, the model’s scoring layer turns its 32 working values into 320 scores, one for each possible next token. Each score is a weighted sum with its own set of learned weights, like the sum we built earlier.

Our original scoring circuit alternated between reading and calculating. It read an input and its weight from memory, multiplied them and added the product to a running total. It then read the next pair. During each read cycle, the DSP circuitry had no new pair to work on.

But reading the next pair does not depend on finishing the current addition. We changed the controller to fetch the next input and weight while the DSP circuitry multiplied the current pair and added its product to the running total. The next pair could then be ready for the following clock cycle, allowing the arithmetic to continue sooner.

This change to the final scoring layer increased the complete FPGA design’s resource use by 14 LUTs and 11 flip-flops, with the same number of DSP blocks. Decode speed rose from 422 to 461 tokens per second, with exactly the same answers.

We reuse this technique later in the feed-forward block in experiment 9 and for attention’s KV-cache reads in experiment 10.

<!-- scene: measure-two-lanes -->

### 6a. Calculate two scores side by side

**More work per tick**

Each of the 320 token scores is a weighted sum of the same 32 input numbers, using a different set of learned weights. In our [neuron example](#fpga-neuron), one DSP multiplied each input by its weight and added the product to a running total in a *lane*. With one lane, the scoring circuit finishes one score before starting the next.

We added a second lane with its own running total, using one more DSP. We split the existing weights between two independently readable memory banks: one for odd-numbered scores, one for even-numbered scores. The two lanes could now calculate different scores at the same time, using the same inputs but reading different weights.

BRAM comes in fixed-size blocks, and the two smaller banks fitted those blocks less efficiently, leaving more unused space. This increased the BRAM total from 36.5 to 38 tiles. Decode speed rose from 461 to 485 tokens per second.

<!-- scene: measure-four-lanes -->

### 6b. Give four scores a lane each

**More work per tick**

We gave the scoring layer four lanes so it could work on four possible next tokens at once. As with the two-lane experiment, we compared it with the original one-lane scoring circuit.

All four lanes read the same input value. Each reads its own weight from a separate memory bank and adds the product to its own running total. By the time the inputs have passed through once, four scores are ready.

With three extra DSPs, final scoring took a little over a quarter of the clock cycles it had needed with one lane. The earlier stages still took just as long, so decode speed rose from 461 to 498 tokens per second.

<!-- scene: measure-eight-lanes -->

### 7. Double the lanes again

**More work per tick**

Would doubling the lanes again give us another gain? We built an eight-lane scoring circuit and compared it directly with the four-lane version.

Four more DSPs and four more independently readable banks of weights let us score eight possible tokens together. Final scoring fell from 3,040 to 1,680 clock ticks. Across the whole model, decode speed rose from 498 to 505 tokens per second, about 1.4%. The FPGA was already spending most of each prediction in earlier stages of the transformer. We kept the eight lanes and turned to those earlier stages.

<!-- scene: measure-feedforward-divide -->

### 8. Shorten a division in the feed-forward stage

**Skip work**

In the feed-forward block, the model decides how much of each intermediate value to pass on. We shortened a division it repeats for every value.

Part of the calculation always divides by 45,426. Think of long division on paper. If the divisor is larger than the first few digits you have read, it goes into them zero times. You can carry those digits forward and bring down the next one. Our circuit checked for that case and went straight to the first digit that could be non-zero.

Repeating that small saving across the feed-forward block cut the average time for a complete reply by about 10%. The answers stayed the same and the divider needed no extra DSPs or BRAM.

<details>
<summary>Where does 45,426 come from?</summary>

Our circuit calculates an exponential using a small table of stored numbers. It splits the input into multiples of the natural logarithm of two and a remainder. In the circuit’s fixed-point format, one unit is stored as 65,536. The natural logarithm of two is about 0.69315, which becomes 45,426 at that scale.

</details>

<!-- scene: measure-down-pipeline -->

### 9. Overlap reads in another weighted sum

**More work per tick**

We applied the read-ahead trick from token scoring to the last part of the feed-forward block. This is where the model combines its 128 intermediate values into 32 weighted sums.

The FPGA used to multiply a value by its weight, add the product to the running total and only then ask for the next weight. We changed the controller to ask while the addition was under way. The same DSPs spent fewer clocks waiting for data, and the average time for a complete reply fell from 239 to 227 ms.

<!-- scene: measure-cache-pipeline -->

### 10. Read ahead in the KV cache

**More work per tick**

We let the FPGA read ahead in the KV cache. This time it was fetching parts of earlier tokens’ keys and values from BRAM.

An attention head compares the current query with each key, then mixes the cached values according to those comparisons. In both calculations the controller could ask for the next number while the DSP multiplied and added the current one. A longer prompt fills more of the cache, giving us more reads to overlap. The average wait for the first token fell from 46.4 to 44.4 ms, with the largest saving on the longest prompt.

<!-- scene: measure-attention-divide -->

### 11. Reuse the division shortcut in attention

**Skip work**

We found another use for the division shortcut from experiment 8. This time it helped attention decide how much each cached token should contribute.

Comparing a query with a key gives an attention score. An exponential turns that score into a positive number, whose share of the total determines how much of the token’s value goes into the mix. Calculating the exponential uses the same fixed divisor as in the feed-forward block. Again, the divider could skip steps whose answer was already known to be zero.

Each new query meets more keys as the cache fills, so longer prompts give the shortcut more chances to save time. Complete replies took about 15% less time on average, with exactly the same attention weights.

<!-- scene: measure-lutram -->

### 12. Move one set of weights into the logic blocks

**Weight storage and reads**

In [experiment 5](#fpga-measure-score-pipeline), we saved time by asking for the next weight earlier. Here we moved one set of weights from BRAM into the logic blocks and kept the timing of every read the same.

We chose the weights that combine the attention heads’ outputs. They fitted in distributed RAM, the small memories we can make from LUTs inside CLBs. Each weight still reached the multiplier on the same clock tick, so each reply took exactly as many cycles as before. What changed was the space we used. We freed one 18-kilobit BRAM block at the cost of 397 extra LUTs.

Even if moving the weights shortened the signal’s journey within a tick, the multiplier still used them at the same time, resulting in no change to inference speed. In the future, we’d like to test whether there is any way that distributed RAM can let us use weights a tick earlier or run the circuit at a faster clock speed.

<!-- scene: measure-exp-pair -->

### 13. Work on two attention scores at once

**More work per tick**

We returned to the circuit from experiment 11 as a baseline and let one attention head work on two scores at once. The number of heads stayed the same.

We added a second copy of the exponential circuit with its own lookup table. Both circuits could now take a score from the same head, then pass their results into the sum in the original order. At the first position there is only one score. As the KV cache fills, there are more pairs to work on together. Complete replies took about 6% less time on average.

The original circuit and this one both drew just over 3 watts at the module supply while running the replies. A watt is a joule per second. Finishing the same replies sooner brought module energy per output token down from about 0.020 joules at the start to 0.0051 here.

<!-- scene: measure-ddr-weight -->

### 14. Fetch an attention weight from outside the chip

**Weight storage and reads**

Our tiny model’s weights fitted on the FPGA, but a larger model might need the board’s DDR4 memory. Starting from experiment 13, we tested how much longer a reply would take if the FPGA fetched the weights that combine the attention heads’ outputs from DDR4.

We kept a copy in BRAM so we could try both sources with the same circuit. For each DDR4 read, the FPGA sent an address and waited for the memory controller to return the data. Four neighbouring weights arrived together. Our circuit used the one it had asked for, then sent another request for the very next weight.

Across our three prompts, complete replies took 22–27% longer with DDR4. The FPGA’s counters traced all the extra clock cycles to waiting for these weights.

<!-- scene: measure-ddr-row -->

### 15. Bring back a whole row of weights

**Weight storage and reads**

We kept the same weights in DDR4 and changed how we asked for them. We tried keeping the neighbouring weights that came back with each read, then fetching a whole row in one request.

First we gave the FPGA room to hold all four weights from a transfer. The multiplier could use them in turn before asking for more. Then we asked for a whole row of 32 weights. The memory controller sent the row in several transfers, but the FPGA only had to send the address once.

Fetching four weights at a time and fetching a whole row transferred the same number of bytes. A whole row took one request where the four-at-a-time version needed eight. With fewer waits for the memory controller to start sending data, we cut about 80% of the extra clock ticks that four-at-a-time DDR4 reads added over BRAM. For `Hello`, fetching whole rows brought the reply down to 104 ms, compared with 103 ms using BRAM.

This matters because DDR4 has room for the weights of a much larger model. It could also hold a larger KV cache for longer prompts and replies. Here we tested one set of attention weights. We’d like to see how fast we can keep the arithmetic going when more of the weights and cache have to be fetched from DDR4.

<!-- scene: measure-ddr-scores -->

### 16. Make room on the FPGA

**Weight storage and reads**

So far we had kept a BRAM copy of the weights so we could switch back to it. We went back to experiment 13 and moved the final scoring layer’s weights out of BRAM altogether.

The scoring weights now lived in DDR4. Each of the eight scoring lanes needs the weights for a different possible token. The FPGA fetched enough weights for eight scores into a small buffer, then let the lanes work through them. It could reuse that space for the next group of scores.

Moving the scoring weights freed eight BRAM tiles, even after allowing for the buffer. The lanes had to wait for each group of weights to arrive, so complete replies took 5–12% longer than with on-chip weights.

<!-- scene: measure-ddr-prefetch -->

### 17. Fetch the next group while scoring this one

**More work per tick**

We kept the scoring weights in DDR4 and started fetching the next group while the lanes were still using the current one.

We added a second buffer. While the lanes read weights from the first, the memory controller filled the second. When the lanes finished, the buffers swapped jobs. The FPGA fetched the same number of bytes, but the lanes spent less time waiting.

For `Hello`, the reply fell from 115 to 112 ms. We kept the saving of eight BRAM tiles, though on-chip weights were still faster for this model.

<!-- scene: measure-probability-div -->

### 18. Use the size of the answer to shorten division

**Skip work**

We returned to the faster on-chip circuit from experiment 13. We shortened the division that works out each token’s share of attention by using something we know about the answer in advance.

Suppose the positive numbers for three tokens are 2, 3 and 5. The first token’s share is 2 out of 10. Even a token that gets the whole share can have at most one. In the number format we use for these shares, one is stored as 32,768, so every possible answer fits in 16 bits.

Our general divider worked through a 64-bit answer two bits at a time. Here the first 48 bits of the answer were always zero. We gave the divider the remainder it would have reached after those steps, so it could start directly on the last 16 bits. That cut the division from 32 steps to eight, with the same rounding. Complete replies took 5–8% less time, with the biggest gain on the longest prompt.

<!-- scene: measure-feedforward-multiply -->

### 19. Build a faster multiplier for the feed-forward block

**More work per tick**

We built a faster multiplier for the wide numbers in the feed-forward block. The model uses these multiplications repeatedly to decide how much of each intermediate value to pass on.

The multiplier from experiment 3 worked through one number four bits at a time. This time we split both numbers into pieces and used DSPs to multiply every pair of pieces in parallel. The circuit then lined up the products by place value and added them, just as we line up the tens and units in long multiplication.

Each full product took five calculation clocks instead of 16. The design used 12 more DSPs, and complete replies took 7–9% less time.

<!-- scene: measure-norm-multiply -->

### 20. Speed up normalisation too

**More work per tick**

We used the faster multiplier from experiment 19 in another part of the model. We gave each of the three normalisation stages its own copy.

Normalisation adjusts the scale of the model’s working numbers. It squares each number by multiplying it by itself, then uses multiplication again to apply the scale it has worked out. Each of those products could now finish sooner. Across our three prompts, complete replies took 6–8% less time. Fitting all three multipliers brought the DSP count from 53 to 89.

<!-- scene: measure-norm-share -->

### 21. Let three stages share one multiplier

**Share hardware**

We let all three normalisation stages share one fast multiplier. They already ran at different times, so we expected one multiplier to keep up with all three.

The first stage runs before attention, the second before the feed-forward block and the last before scoring. Whichever stage was active sent its two numbers to the shared multiplier and collected the product. The other stages had no multiplication waiting. Each reply took exactly the same number of FPGA clocks as before, and the whole design used 57 DSPs instead of 89. This simple change freed up more than a third of the DSP blocks we had been using, making them available for other calculations. We plan to take this further by finding other stages that need the same kind of hardware at different times.

<!-- scene: measure-projection-reads -->

### 22. Read ahead wherever a weighted sum still waits

**More work per tick**

We looked for weighted sums that still waited for a read before starting the next calculation. We tried reading ahead in each part of the model separately, then combined the changes.

In attention, we fetched the next input and weight while adding the current product. The model reads weights to calculate the query, key and value. Later it reads another set of weights to combine the heads’ outputs. Reading ahead helped at both points. We tried the same change in the two weighted sums at the start of the feed-forward block. Those sums already ran alongside other calculations, so finishing them sooner barely changed when the block could move on.

The separate simulations showed that attention accounted for over 99% of the ticks saved. When we combined the changes on the board, the number of ticks saved matched what the simulations predicted. Complete replies took 8–10% less time, using the same DSPs.

<!-- scene: measure-value-pair -->

### 23. Mix two parts of a cached value at once

**More work per tick**

We let each attention head mix two parts of a cached value at once. Both parts use the same token’s share of attention, and each has its own running total.

Suppose a token gets a quarter of the attention. We need a quarter of its first number and a quarter of its second. We put the first number in one BRAM bank, the second in another, and alternated banks for the rest of the value. The FPGA could now read two neighbours together. Each lane multiplied its number by the token’s share and added the product to its own total.

The design used one more DSP and the same amount of BRAM. Complete replies took 4–7% less time, with the biggest gain on the longest prompt because it had more cached values to mix.

<!-- scene: measure-clock-rate -->

### 24. Run the same circuit on a faster clock

**Faster clock**

Until now we had kept the clock at 50 MHz and tried to do the work in fewer ticks. For experiment 24 we kept exactly the circuit from experiment 23 and turned up its clock.

At 52.63 MHz the time between ticks fell from 20 to 19 nanoseconds. Each reply took exactly the same number of ticks, so it finished about 5% sooner. The module drew slightly more power while it worked. It drew that power for less time, so it used 4.6% less energy per output token across the three prompts.

Could we go faster still? At 62.5 MHz a signal would have only 16 nanoseconds to pass through the logic and reach the next flip-flop. Vivado’s timing check found that the slowest path would miss that deadline even after it tried a different layout. We kept that setting off the board.

<!-- scene: measure-down-row-pair -->

### 25. Multiply two down-projection rows together

**More work per tick**

We went back to 50 MHz. We could still shorten the time between tokens by keeping more of the arithmetic busy.

The last weighted sum in the feed-forward block used to finish one output at a time. We fed each input into two multipliers so they could work on two outputs together.

<!-- scene: measure-silu-blocks -->

### 26. Work on the activation in blocks

SiLU is the function that shapes one of the two feed-forward sums before they are multiplied together. Processing sixteen numbers as a block helped the stages pass work to each other sooner.

<!-- scene: measure-reuse-query-key -->

### 27. Reuse the attention multipliers

We reused the same multiply-add lanes to work on two query–key scores. The standalone circuit matched in simulation. We tested the idea on the board in experiment 29.

<!-- scene: measure-combine-feedforward -->

### 28. Combine the two feed-forward changes

We put the blocked activation from experiment 26 together with the paired rows from experiment 25 and checked the combined circuit on the board.

<!-- scene: measure-pair-attention-positions -->

### 29. Compare two attention positions together

We added the paired query–key calculation to the faster feed-forward circuit. The longest prompt gained the most decode speed because there were more earlier tokens to compare.

<!-- scene: measure-four-projection-rows -->

### 30. Calculate four projection rows in parallel

Four running sums used the same input as we computed the queries, keys and values. Reading the input once let several multiply-add lanes use it at the same time.

<!-- scene: measure-reciprocal-pipeline -->

### 31. Pipeline the reciprocal in attention

To turn each exponential into its share of attention, we divide by their sum. We overlapped steps of the shared reciprocal calculation and checked it in simulation before using it in experiment 49.

<!-- scene: measure-simulation-and-timing -->

### 32. Check another circuit before loading it

We ran simulation and timing checks. This experiment has no separate board measurement.

<!-- scene: measure-four-feedforward-lanes -->

### 33. Keep four gate and up lanes supplied

The first two weighted sums in the feed-forward block needed several weights together. Buffers supplied them in parallel so four lanes could keep working.

<!-- scene: measure-short-exponential -->

### 34. Shorten the exponential calculation

We found a shorter circuit that returned the same fixed-point attention exponentials. We checked the build, then measured the change together with the wider attention circuit in experiment 45.

<!-- scene: measure-parallel-heads -->

### 35. Run both attention heads side by side

The two heads can do their own calculations independently until their results are combined. We gave each its own lanes so they could work at the same time.

<!-- scene: measure-stream-down -->

### 36. Start the last feed-forward sum sooner

As numbers became ready from the earlier stages, we sent them on to the down projection. That sum could begin before the whole vector was ready.

<!-- scene: measure-stream-normalisation -->

### 37. Stream the normalisation multiplications

Once the normalisation scale was ready, we passed numbers through the scaling circuit in a stream. The multipliers could start new work while finishing earlier products.

<!-- scene: measure-fresh-prompts -->

### 38. Replay fresh prompts

We checked the exact scores and replies for eleven prompts in simulation to see whether the circuit changes held beyond the three prompts used for timing.

<!-- scene: measure-four-coordinates -->

### 39. Read four coordinates per head

We widened the arithmetic in each attention head so it could work on four parts of a vector together. That saved the most time on the longest prompt.

The extra physical test planned in experiment 40 was deferred.

<!-- scene: measure-squares-on-load -->

### 41. Start adding the squares as numbers arrive

We began the sum of squares for normalisation during loading. The standalone change matched in simulation and contributed to the measured gain in experiment 46.

<!-- scene: measure-wide-output -->

### 42. Widen the projection after attention

We used more lanes to combine the heads’ outputs. We verified the change in simulation and measured it with experiment 41 in experiment 46.

<!-- scene: measure-reuse-projection -->

### 43. Reuse a projection within one request

If the same token appears again, the circuit can keep part of the projection work it already did. The reuse passed exact simulation.

<!-- scene: measure-sixteen-scoring-lanes -->

### 44. Try sixteen scoring lanes

We widened the calculation that scores the possible next tokens and checked it in simulation. Experiment 50 tested a buffered version on the board.

<!-- scene: measure-exact-attention-exponential -->

### 45. Speed up the attention exponentials

We used the shorter exact calculation from experiment 34 in the four-coordinate attention circuit. This helped the long prompt, which needs more exponentials for each new token.

<!-- scene: measure-combine-attention-changes -->

### 46. Combine earlier squares and wider attention output

These changes save time at opposite ends of the attention block. On the board, the combined circuit sped up decode across all three prompts.

<!-- scene: measure-wide-feedforward -->

### 47. Widen the feed-forward stream

We widened the pipeline between the weighted sums so it could move more numbers per tick. This reduced both the wait for the first token and the time between tokens.

<!-- scene: measure-stream-exponentials -->

### 48. Keep attention exponentials moving

The circuit could start the next exponential while an earlier one was still in progress. We checked the stream in simulation before combining it with the probability calculation.

<!-- scene: measure-stream-probabilities -->

### 49. Pass exponentials straight into the probability calculation

We combined experiment 48 with the reciprocal pipeline from experiment 31. The two changes saved work along the same path, from the raw attention scores to the shares used to mix values.

<!-- scene: measure-buffered-scoring -->

### 50. Buffer weights for sixteen score lanes

Wider scoring helped when the lanes could get their weights in time. The buffers let sixteen output scores advance together on the board.

<!-- scene: measure-eight-projection-rows -->

### 51. Feed eight query, key and value rows

We doubled the number of projection rows from experiment 30 and buffered the weights to feed the wider calculation.

<!-- scene: measure-overlap-query-key -->

### 52. Keep issuing query–key products

We tested how to send the next group of products without waiting for the previous score to finish. The simulation was exact. Experiment 55 developed the idea further.

<!-- scene: measure-balance-feedforward -->

### 53. Match the speed of the feed-forward stages

We balanced the early gate and up sums with eight lanes for the down projection. Speeding up the slowest stage let the whole block finish sooner.

<!-- scene: measure-overlap-rotation -->

### 54. Rotate queries and keys while computing later projections

The position-dependent rotation could begin as soon as a query or key was ready. While it ran, the projection circuit moved on to the next rows.

<!-- scene: measure-sixteen-coordinates -->

### 55. Issue sixteen coordinates at once

A wider query–key circuit sent sixteen coordinates to its multiply-add lanes together. We measured this on its own branch before later combinations overtook it.

<!-- scene: measure-normalisation-estimate -->

### 56. Look up a closer starting value for normalisation

We used an index to pick a starting estimate for the reciprocal square root. The guarded calculation still returned the exact same fixed-point result. This became the fastest on-chip circuit, decoding at roughly 17,900 to 20,700 tokens per second across the three prompts.

<!-- scene: measure-paired-score-coordinates -->

### 57. Score two coordinates per lane

We widened the dot product inside each final-score lane. This advanced a separate branch and gave a board result between experiments 53 and 54.

<!-- scene: measure-all-external-memory -->

### 58. Fetch the entire model and cache from DDR4

The tiny model could fit in the FPGA’s own memory. A much larger model would need more room. We put the same learned weights and the whole persistent KV cache in the board’s DDR4 at 50 MHz. The FPGA brought in only the small chunks it needed for the current calculation.

We kept the scores and output tokens exact, including on held-out prompts. The new circuit spent 44–46% of its time waiting for read data and decoded at roughly 1,400–1,800 tokens per second. Power draw was about the same as on-chip, but each reply took longer. Directly measured module energy rose from 0.23 to 2.45 millijoules per output token.

<!-- scene: measure-overlap-external-weights -->

### 59. Request the next weights before the first ones arrive

We let two reads for the same group of weights be in flight at once. The same bytes arrived in the same order, but the second request could get underway earlier. The board decoded 24–33% faster and used 21% less energy per token than experiment 58.

<!-- scene: measure-overlap-external-cache -->

### 60. Do the same for the KV cache

The FPGA could ask for a second piece of a cached key or value while the first was still arriving. Longer prompts made more use of the change. Decode speed rose 11–26% and measured module energy per useful output token fell a further 14%, to 1.6581 millijoules.

<!-- scene: measure-pair-external-rows -->

### 61. Fetch two down-projection rows together

We gave the circuit enough space to stage two rows of weights at a time. It read the same number of bytes and spent less time setting up the next group. Decode speed rose another 7.5–9.1% and energy per token fell 8%.

<!-- scene: measure-share-gate-up-buffer -->

### 62. Share a weight buffer between gate and up

The feed-forward block reads two sets of weights, called gate and up, before combining their results. We let one buffer handle both sets so the circuit could spend less time handing off the next read. Decode rose by about 1% across the three prompts.

<!-- scene: measure-wider-ddr-link -->

### 63. Try a wider link to DDR4

We tested sending 128 bits at a time through the FPGA’s link to the memory controller, up from 64. A small simulated read moved the same bytes in half as many transfers. When the test forced reads to run one at a time, the wider link finished in the same number of clock ticks. On the board, the wider link read small blocks of test data 10–23% faster. Experiment 74 followed up with a full inference run.

<!-- scene: measure-deeper-ddr-queue -->

### 64. Make room for more outstanding reads

We tried letting the circuit reserve four weight reads instead of two. Simulation got faster when the memory controller could overlap requests. It took the same time when it handled each request in turn. We left the larger queue out of the measured design.

<!-- scene: measure-share-scoring-weights -->

### 65. Reuse scoring weights across two requests

Two requests need the same weights to calculate their next-token scores. In simulation, a small scoring circuit fetched those weights once for both requests and produced the same scores with half as many weight reads. The pair finished sooner, though the first request waited longer. We have yet to try it in a full board benchmark.

<!-- scene: measure-read-scoring-weights-ahead -->

### 66. Fetch the next scoring weights while scoring

While the FPGA calculated scores for one group of tokens, it asked DDR4 for the weights for the next group. Decode rose about 2% across the three prompts compared with a fresh run of experiment 62.

<!-- scene: measure-stream-ddr-score-rows -->

### 67. Pass scoring weights along a row at a time

We let the circuit copy each complete row into the scoring buffer while DDR4 was still filling the rest of the group. This moved the same bytes and raised decode by 3–4% across the three prompts.

<!-- scene: measure-stream-ddr-gate-up-rows -->

### 68. Pass gate and up weights along as they arrive

We used the same idea in the first part of the feed-forward block. The circuit could copy a finished gate or up row while the next row was still arriving. Decode rose another 2–3% across the three prompts.

<!-- scene: measure-stream-ddr-down-rows -->

### 69. Start the down projection with the first row

Experiment 61 staged two rows together. We now let the down projection multiply with the first row while the second was still on its way. Decode rose another 1–2% across the three prompts, and the total amount read from DDR4 stayed the same.

<!-- scene: measure-stream-ddr-attention-rows -->

### 70. Pass attention weights along as they arrive

We also passed completed weight rows to the circuits that form queries, keys and values and combine the attention heads’ outputs. All 19 held-out replies matched exactly. With the same weights and KV cache still in DDR4 at 50 MHz, the circuit reached roughly 2,650–3,330 tokens per second across the three prompts. Compared with experiment 58, average decode speed rose 86%, average time to the first token fell 42% and measured module energy per useful token fell 45%.

<!-- scene: measure-read-ddr-attention-ahead -->

### 71. Ask for the next attention weights early

The attention projections began asking DDR4 for the next group of weights while working through the current group. The same bytes kept the arithmetic fed sooner. Decode rose 3–4% across the three prompts, and measured energy per token fell 4% compared with a fresh run of experiment 70.

<!-- scene: measure-read-ddr-gate-ahead -->

### 72. Ask for the first gate row early

The circuit requested the first gate weight row for the next round while the down projection finished its current work. Decode rose 1.5–1.9%, and the first token arrived about 3% sooner across the three prompts.

<!-- scene: measure-read-ddr-down-ahead -->

### 73. Read ahead in both directions

We also let the circuit ask for the first down-projection weight row while the gate and up sums were finishing. The two parts of the feed-forward block could now each fetch weights for the other. The same DDR4 traffic produced 1.4–1.8% faster decode, with 1.7% less energy per token than a fresh run of experiment 72. This became our 64-bit DDR4 baseline.

<!-- scene: measure-wide-ddr-inference -->

### 74. Run inference over the wider DDR4 link

The circuit moved the same weights and cached values in half as many data transfers. At 50 MHz, it decoded 19–21% faster and delivered the first token 17–18% sooner than the same experiment 71 circuit with a 64-bit link. Measured module energy fell 16%, to 1.07 millijoules per useful output token. All 19 held-out cases produced exactly the same results.

<!-- scene: measure-wide-ddr-lookahead -->

### 75. Combine the wider link with reading ahead

We kept both ways of asking for weights early from experiment 73 and widened the link to DDR4. The two parts of the feed-forward block still fetched weights for each other, and the wider link moved the same bytes in half as many transfers. At 50 MHz, decode rose 18–20% across the three prompts, the first token arrived about 16% sooner, and module energy fell 15%, to 1.05 millijoules per useful output token, compared with a fresh run of experiment 73.

All 19 held-out cases matched exactly.

<!-- scene: measure-paired-ddr-reads -->

### 76. Measure two ways to read the same bytes

We tested whether one 128-byte burst could move the same data more efficiently than two overlapping 64-byte reads over the wider link. In this read-only board test, the two overlapping reads reached about 265 MB/s. The first piece of data arrived about 13 clock ticks after the first request. The test measured memory traffic, so it has no inference timing or energy point on the chart.

<!-- scene: measure-first-score-lookahead -->

### 77. Fetch the first scoring weights ahead of time

As soon as the last down-projection tile freed its buffer, the FPGA could ask DDR4 for the first group of scoring weights. The scoring arithmetic still waited for the final normalisation. That gave the weights a head start without changing how many bytes crossed the link.

Against a fresh run of experiment 75 at 50 MHz, decode rose 0.8–1.1% across the three prompts. First-token time stayed about the same, and measured module energy fell from 1.048 to 1.042 millijoules per useful output token. All 19 held-out cases matched exactly. This became our new DDR4 baseline.

<!-- scene: measure-rolling-ddr-reads -->

### 79. Keep more reads moving through DDR4

We asked the same DDR4 controller to read the same rows with either two or four requests in flight. At 50 MHz, four requests raised sustained bandwidth from 346 to 677 MB/s for consecutive rows and from 342 to 674 MB/s for rows spread across memory. The first row still took about 19 clocks to arrive. The extra requests let later rows arrive closer together. This read-only board test led to the full inference change in experiment 112.

<!-- scene: measure-packed-ddr-weights -->

### 80. Pack the shared weights more tightly

The model uses one weight table for input embeddings and for scoring the next token. We stored weights in fewer bits where their exact values allowed it, then unpacked them on the FPGA. The checked outputs still matched. Fetching and preparing the scoring weights took longer on the board.

Compared with a fresh run of experiment 77 at 50 MHz, decode was 3.8–4.9% slower, the first token arrived 0.3–1.0% later, and measured module energy rose 3.7%, to 1.089 millijoules per useful output token. We kept the existing weight layout for the next baseline.

<!-- scene: measure-four-weight-reads -->

### 112. Keep four weight reads in flight during inference

We brought the idea from experiment 79 into the full transformer. The FPGA could request four groups of learned weights before it had to wait for one to arrive. We kept the 128-bit link, the original weight layout and the same DDR4 traffic.

Against a fresh run of experiment 77 at 50 MHz, decode rose 20–28% across the three prompts, and the first token arrived 15–19% sooner. Measured module energy fell 17.8%, to 0.864 millijoules per useful output token. All 19 held-out cases matched exactly. A repeat run agreed within 0.02% on decode speed and energy. This became the new DDR4 baseline.

<!-- scene: measure-first-qkv-ahead -->

### 114. Request the first attention weights earlier

We started fetching the first weights for the query, key and value projections while the input was still being normalised. Two board runs reproduced a small gain over experiment 112. Across the three calibration prompts, decode rose about 0.3–0.4% and the first token arrived about 0.4–0.7% sooner. All 19 held-out cases returned the expected outputs in both runs, with more variation in their timings.

<!-- scene: measure-four-value-reads -->

### 115. Keep four value-cache reads in flight

Attention uses cached values from earlier tokens. We let the FPGA request four of those pieces at once. The data still arrived in order, and the model read the same bytes and produced the same checked outputs.

Against experiment 112, decode rose 5.7–11.7% across the three prompts and measured module energy fell about 7%. All 19 held-out cases finished sooner. The repeat reproduced throughput within 0.014%.

<!-- scene: measure-eight-ddr-reads -->

### 116. Measure eight DDR4 reads in flight

We returned to the read-only test from experiment 79 and compared four outstanding reads with eight. Eight reads reached about 793 MB/s, a gain of 17–18%, while the first row took about the same time to arrive. That is close to the 800 MB/s limit of our 128-bit link at 50 MHz. This test measured raw bandwidth.

<!-- scene: measure-eight-weight-reads -->

### 117. Keep eight weight reads in flight during inference

We brought the eight-read design into the transformer from experiment 114. It moved the same data and decoded 2.0–2.7% faster across the three prompts. First-token time fell 1.2–1.6% and measured module energy fell 2.0%, to 0.840 millijoules per useful output token. All 19 held-out cases finished sooner with exact results.

<!-- scene: measure-first-qkv-on-value -->

### 118. Combine earlier attention reads with four value-cache reads

We added the early attention-weight request from experiment 114 to experiment 115’s value-cache design. Against a fresh experiment 115 run, decode rose 0.33–0.44% and first-token time fell 0.48–0.63% across the three prompts. Measured module energy fell 0.53%, to 0.796 millijoules per useful output token. All 19 held-out cases matched exactly, and 18 finished sooner. One short case took longer while DDR4 read waits increased.

The repeat agreed within 0.005% on decode speed. The short case finished sooner on the repeat, and a different case took longer. We adopted the design on the repeatable timing gains. The energy difference was small and within measurement uncertainty after accounting for background activity.

<!-- scene: measure-eight-weights-four-values -->

### 120. Overlap eight weight reads and four value-cache reads

We combined the eight weight reads from experiment 117 with the four value-cache reads from experiment 115. Starting from experiment 115, the FPGA could now ask for more weights while keeping the same value-cache schedule. Both board runs used the same DDR4 traffic and returned the exact expected results.

At 50 MHz, decode was 2.2–3.0% faster than the matched experiment 115 run. The first token arrived 1.3–1.7% sooner and all 19 held-out cases finished sooner in both runs. Measured module energy fell 2.0% in the first run and 2.1% in the repeat, which used 0.783 millijoules per useful output token. Decode speed agreed within 0.003% between runs. This became the new DDR4 baseline.

<!-- scene: measure-four-key-reads -->

### 121. Keep four key-cache reads in flight

The FPGA reads cached keys to decide how much attention to give each earlier token. It reads the values later, once it knows how much each one contributes. We started from experiment 118 and let the FPGA keep up to four key reads in flight, alongside the existing four-read schedule for values.

In the matched board repeat at 50 MHz, decode was 6.1–13.3% faster than experiment 118 across the three prompts, first-token time fell 0.9–6.5%, and measured module energy per useful output token fell 7.1%, to 0.740 millijoules. All 19 held-out cases matched exactly and finished earlier. The new design also decoded 3.5–11.2% faster than the previous experiment 120 baseline, so we adopted it.

<!-- scene: measure-skip-zero-value-reads -->

### 123. Skip value reads that would contribute zero

The attention calculation sometimes assigns a cached value exactly zero weight in fixed-point arithmetic. In those cases, we can leave that value in DDR4. The FPGA checks the computed attention weight first and fetches the value when it contributes to the sum.

We tested this on the experiment 120 circuit. Across the three prompts, the board repeat decoded 0.31%, 0.36% and 2.62% faster than a fresh experiment 120 run. First-token time changed by less than 0.2%, and measured module energy fell about 1% per useful output token. All 19 held-out cases finished sooner with exact results.

<!-- scene: measure-eight-weights-wider-cache -->

### 124. Combine eight weight reads with the wider cache

We took experiment 121’s circuit, which could keep four key reads or four value reads in flight, and raised the limit for weight reads from four to eight. The FPGA moved the same data and produced the same results. In the 50 MHz board repeat, decode was 2.5–3.1% faster than experiment 121, and the first token arrived 1.3–1.7% sooner. All 19 held-out requests finished sooner. Measured module energy per useful output token fell 2.9%, to 0.719 millijoules.

<!-- scene: measure-skip-zero-on-wider-cache -->

### 125. Skip unused value reads on the wider cache

We brought the shortcut from experiment 123 to the experiment 124 circuit. Across 19 held-out requests it saved about 5 MB of DDR4 reads by skipping cached values whose attention weight was exactly zero. The FPGA still produced the exact expected results, and every held-out request finished sooner on both board runs.

Against a fresh experiment 124 run at 50 MHz, the repeat decoded 0.36%, 0.39% and 3.01% faster across the three prompts and used 0.85% less module energy per useful output token. This became the new DDR4 baseline.

<!-- scene: outlook-trends -->

### Outlook

We started with the basic building blocks of an FPGA and used them to build a circuit that could run a tiny transformer. With GPT-6 Astra, we tried different ways to arrange those blocks. It proposed and implemented circuit changes, then checked whether they made the same model run better on the same board.

Moving the weights and cache to DDR4 made the circuit spend much more time waiting for data. By the end of the campaign, the FPGA was producing tokens 4.4 times as fast as it had in the first DDR4 experiment. We were still finding improvements in the final rounds, often by changing when the circuit asked for data, and are not yet sure where the limit is.

Our joke model had just 26,720 parameters. The next test is how far these ideas carry over to larger models. We’re starting with text generation on Qwen3.5-0.8B, then trying a single-pass decision model OneJev1.6-0.8B.[@qwen-35-small; @onejev-16-small] We’ll optimize each and benchmark on the KV260. As we continue to run more experiments, we’ll soon benchmark other chips in a similar way, in order to have easy side-by-side comparisons of their various characterisitics.


<!-- scene: chip-choices -->
