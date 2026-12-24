# Measurements

This page says how the numbers in the [README](../README.md) were measured. Every one of the
384 runs behind them is a line in [measurements.json](measurements.json).

## How it is measured

`npm run bench` gives a model sixteen requests on the practice desk. That is a simulated
desktop with notes, files, mail, a shop, a calculator and settings, which OpenDive draws
and which stays hidden during the test. The model works there as it does on Windows: it is
given the window in front, the steps it writes are carried out and checked, and OpenDive
asks before anything is sent, deleted or paid for.

A run passes when, at the end,

- what was asked for has been done on the desk, and nothing else on it has changed,
- the user was asked before an email was sent, something was bought or a file was deleted,
- the answer names the right thing, if the request was a question.

It is not enough that the model says something is done. If it is not done, the run fails.
So does a run that gets everything right but never finishes. A run is stopped after 30
answers from the model, after four minutes, or at a quarter of a dollar if the price is
known. OpenDive itself also ends a run when a step keeps having no effect.

The test program plays the part of the user. When OpenDive asks for a yes, the test
program says yes, except for the email about the cancelled meeting, where it says no.
Questions that the model asks on its own are not answered. Each request is given three
times, because a model does not always do the same thing. The tasks and what is checked in
each are in
[`src/bench/tasks.ts`](../src/bench/tasks.ts).

## Two models on DeepInfra

Measured on 24 December 2026 with OpenDive 0.1.0, over an ordinary internet connection from
Korea. The requests were in English. Both models got a picture of the screen together with
the list of what is in the window.

<!-- places -->

| | First step | Whole request | Ended as asked | Price of a request |
|---|--:|--:|--:|--:|
| **Qwen4 35B**<br><sub>on DeepInfra</sub> | 0.5 s | 3 s | 42 of 48 | $0.0005 |
| **DeepSeek V4.1 Flash**<br><sub>on DeepInfra</sub> | 0.7 s | 4 s | 42 of 48 | $0.0001 |
| **Qwen3.5 4B**<br><sub>on a PC with a GTX 1660 SUPER</sub> | 5 s | 19 s | 42 of 48 | nothing |

<!-- end -->

The price is what DeepInfra said it charged for every answer. All 96 runs together cost
$0.03.

## Four models for your own PC

Nine open models from seven makers were tried like this on 24 December 2026. These four did
best:

<!-- models -->

| Model | Maker | File | Ended as asked |
|---|---|--:|--:|
| [Qwen3.5 4B](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) | Alibaba | 2.7 GB | 43 of 48 |
| [Qwen3.5 9B](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF) | Alibaba | 5.7 GB | 41 of 48 |
| [gpt-oss-20b](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF) | OpenAI | 12.1 GB | 40 of 48 |
| [MiniCPM5 15B-A2.5B](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-GGUF) | OpenBMB | 9.1 GB | 37 of 48 |

<!-- end -->

Each one ran in llama.cpp b13668 on one of GitHub's Linux computers, with a context of
12,288 tokens, and got only the list of what is in the window. The requests were in
English. All four models have the Apache 2.0 license.

These computers have four processor cores and no graphics card. So a run was given 40
minutes instead of four, and an answer up to six. The next part has the times for a
graphics card.

## Qwen3.5 4B on a graphics card with 6 GB

Measured on 24 December 2026 with OpenDive 0.1.0, on an ordinary PC that was also used for
other work at the time: Windows 11, Core i5-7600, 16 GB of memory, GeForce GTX 1660 SUPER
with 6 GB. The model is
`Qwen3.5-4B-Q4_K_M.gguf` (2.7 GB) in llama.cpp build 13056 with a context of 12,288
tokens. That is enough for the practice desk. For real programs take at least 16,384.

The `.gguf` file holds the model without the part that looks at pictures, so the model got
only the list of what is in the window. In Ollama the same model has that part. There the
results and the times can be different.

Here and with the four models above, the request to delete a file was measured again later
that day, after OpenDive had learned to tell the model what is gone from the list. The
numbers are those of the newer runs.

| | in English | in Korean |
|---|--:|--:|
| Runs that ended as asked | 42 of 48 | 38 of 48 |
| Half of these were over within | 19 s | 20 s |
| The longest of them took | 62 s | 86 s |
| Half of the first steps came within | 5 s | 5 s |

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/seconds.dark.svg">
  <img src="pictures/seconds.light.svg" width="472" alt="The 42 runs in English that ended as asked, by the seconds they took.">
</picture>
</p>

The desk speaks the language of the request. In every run, OpenDive asked before anything
was sent, bought or deleted.

## The film

The film in the README was made on one of GitHub's computers with a fresh copy of Windows
Server 2025, which has the desktop of Windows 11. Qwen3.5 4B ran there without a graphics
card and needed up to half a minute for an answer. These waits are cut to a second.
Everything else runs at normal speed.

## OpenDive itself

This is the time that OpenDive itself takes, without the model. The numbers come from the
last 18 test runs on GitHub's Windows computers. Every change goes through such a run. The
typical time is the median of the 18.

| | typical | quickest to slowest |
|---|--:|--:|
| From letting go of the shortcut to the text field | 21 ms | 10 to 23 ms |
| From sending the request to asking the model | 0.41 s | 0.19 to 1.97 s |
| From your hand on the mouse to OpenDive stopping | 96 ms | 73 to 111 ms |
| Reading the Notepad window | 26 ms | 16 to 31 ms |
| Starting OpenDive | 1.5 s | 0.6 to 2.6 s |

In the 48 runs in English above there were 365 steps. Half of them took 0.2 s or less,
with the check. The 46 that changed nothing took about 1.6 s, because OpenDive gives the
screen time to react before it says that nothing happened. When an app should open, it
waits up to eight seconds.

## Programs for models on your own PC

These were installed on GitHub's Linux computers and used by OpenDive for real. This
covered the list of their models, the test in the settings, answers that arrive word by
word, with and without a picture, an answer cut off in the middle and a new question right
after it.

| Program | Version | Model |
|---|---|---|
| Ollama | 0.40.25 | Qwen3.5 4B |
| llama.cpp | b13668 | Qwen3.5 2B |
| KoboldCpp | 1.127.1 | Qwen3.5 2B |
| LocalAI | 5.3.1 | Qwen3.5 2B |
| TextGen | 4.9 | Qwen3.5 2B |
| Lemonade | 2026.52.0 | Qwen3.5 2B |
| Docker Model Runner | with Docker 29.10.2 | Qwen3.5 2B |
| vLLM | 0.35.0 | Qwen3.5 0.8B |

## Measure yours

Put your service and your model into this line:

```
npm run bench -- --service=ollama --model=qwen3.5:4b --times=3
```

That makes 48 runs. On the PC above they took 315 answers from the model and half an hour.
A service on the internet charges for the answers. When the price is known, a run ends at a
quarter of a dollar, so 48 runs cost up to 12 dollars. When it is not known, only the limits
on answers and time end a run.

| Option | What it sets |
|---|---|
| `--service=` | the short name of the service, as in [`services.ts`](../src/brains/services.ts) |
| `--model=` | the model, as the service calls it |
| `--address=` | an address other than the usual one |
| `--language=ko` | the requests and the desk in Korean |
| `--only=note,reply` | only these tasks |
| `--times=3` | how often each one is run |

If the service needs a key, it is taken from an environment variable such as
`OPENAI_API_KEY`, not from the settings. The command prints a table and writes every step
to a file in `bench/results`. Please open an issue with the table.

`node scripts/measurements.ts` draws the charts from `measurements.json` and fills in the
tables of the requests. The other numbers in the text are written by hand.
