# OpenDive

**Say it, watch it happen, see the proof.**

OpenDive uses your Windows PC for you. Hold a shortcut and say what you want. It
looks at the screen, moves the mouse and types, and after every step it checks
what the computer really did and shows you. It works with nearly any AI model
(LLM): commercial, open, or running on your own PC. If you know OpenAI's Skydive,
this is an open counterpart, written from scratch, and you choose the model.

[한국어로 읽기](README.ko.md)

![The scripted demo on the practice desk](docs/demo.gif)

*The scripted demo on the practice desk, at normal speed. No model took part.*

## Start

You need Windows 11, or Windows 10 version 2004 or later. First install
[Git](https://git-scm.com) and [Node](https://nodejs.org) (22.18 or later). What
their installers suggest is fine. Then press the Windows key, type `cmd` and press
`Enter`. A black window opens, the Command Prompt. Type these lines into it one by
one, and press `Enter` after each:

```
git clone https://github.com/leejoong/opendive
cd opendive
npm install
npm start
```

The first start downloads a part it needs (Electron) and takes a few minutes. Then
the settings open. Pick a service, paste your key, press **Check and use**. A key is
a password for programs, and **Get a key** opens the page where you make one. What
you use is billed there, apart from any subscription you have.

**No key yet?** Press **See a demo without a model** in the settings. It opens a
make-believe desktop with three requests to press. It needs no model and touches
nothing on your computer.

Now press `Ctrl+Alt+Space` and type something like *Open Notepad and write a
shopping list*. From then on OpenDive waits next to the clock, perhaps behind the
arrow. Right-click its icon for the settings and **Quit**.

OpenDive runs as long as the black window stays open. To start it another day, open
the Command Prompt again and type `cd opendive`, then `npm start`.

## Use

| | |
|---|---|
| Hold `Ctrl+Alt+Space` | talk, and let go when you have said it |
| Tap it | type instead |
| Touch the mouse or press a key | OpenDive lets go at once and waits for you. `Ctrl`, `Alt` and `Shift` count together with another key |
| `Esc` | pauses; twice within a second stops |

Talking needs a service of its own, which you choose in the settings: OpenAI, Groq
or Google, with a key. Your recordings go there. [Ollama](https://ollama.com) can
do it on your own PC: run `ollama pull gemma4:e2b` and choose **Another server**
under Talking. That is a second model of 4.6 GB. When the graphics card has no room
for both, Ollama loads them in turns, and you wait a little longer. Typing works
without any of this.

Each request costs what your service charges. OpenDive stops one at half a dollar
if it knows the price, and after sixty answers of the model in any case.

## What it promises

**A step counts only when it can be seen.** Sending a click is not success. After
each step OpenDive reads the screen again: is the text in the field, is the window
in front, did anything change at all? You see the answer as a line of knots:
● it can be read back, ○ the screen reacted, ┈ nothing happened, ✕ it failed.
The model gets the same answer, so it knows when a click did nothing. The sentence
at the end is the model's own. The knots are the proof.

**You always win.** Move the mouse and OpenDive lets go. It does not take the
mouse back by itself. Sending, deleting, paying, publishing, installing and
running commands wait for your yes, with no countdown. Passwords are yours to
type: it refuses to.

**You decide what leaves your computer.** The microphone is open only while you
hold the shortcut. Apps on your hidden list are painted over before a picture is
sent. OpenDive opens one when you ask for it, but reads, presses and types nothing
in it. Pictures go to the service you picked, with your key, and nowhere else. With
a model on your own PC they stay there. There is no account, no server of ours and
no telemetry.

## Which LLM

| | |
|---|---|
| Model makers | OpenAI, Anthropic, Google Gemini, xAI, Mistral, DeepSeek, Alibaba Qwen, Moonshot Kimi, Z.ai GLM, MiniMax, BytePlus Seed, Tencent Hunyuan, StepFun, Cohere, Upstage Solar, Naver CLOVA Studio, Azure OpenAI, Amazon Bedrock |
| Hosts of open models | OpenRouter, Groq, Cerebras, DeepInfra, Fireworks, Together, Hugging Face, NVIDIA, Vercel, Novita, Nebius, SiliconFlow, SambaNova, Baseten, FriendliAI, Hyperbolic, Cloudflare |
| In mainland China | Alibaba, Volcengine, Moonshot, Zhipu, MiniMax, Tencent, StepFun, Baidu |
| On your PC | Ollama, LM Studio, llama.cpp, Jan, KoboldCpp, LocalAI, TextGen (text-generation-webui), Lemonade, Docker Model Runner, vLLM, SGLang |
| Anything else | the address of any server that offers `/v1/chat/completions` |

Any model of these services can be used, not only the ones in the list. Before a
model is used, a short test shows whether it answers in a form that OpenDive
understands, whether it sees the screen and hits what it should press, and whether
it calls things done too early.

**LLMs that cannot see pictures work too.** They get the window as a list of
buttons, fields and texts. That works in programs that describe themselves to
screen readers, which most do.

**LLMs made for screens** (UI-TARS, GUI-Owl, Holo, Fara, OpenCUA) tend to answer in
the form they were trained in. OpenDive understands the usual ones.

**On your own PC** an answer costs nothing and the screen stays where it is. Install
[Ollama](https://ollama.com), type this command, and choose Ollama in the settings:

```
ollama pull qwen3.5:4b
```

That model fits a graphics card with 6 GB. With 12 GB take `qwen3.5:9b`, with
24 GB `qwen3.8:27b`. In other programs, load the model with a context of at least
16,384 tokens.

How far does so small a model get? On a PC with such a card (GTX 1660 SUPER),
Qwen3.5 4B was given sixteen tasks on the practice desk, three times each: rename a
file, buy two lamps, answer a mail, find the amount of a bill and write it down. It
ran in llama.cpp and got only the list, no pictures. **45 of 48 runs** ended exactly
as asked, half of them within 21 seconds. Asked in Korean, it was 34 of 48.

It has weak spots. Asked about a file that does not exist, it went on looking instead
of saying so, in four of six runs. Asked in Korean for two lamps, it bought three,
twice. Asked for a copy of a note, it left out the text every other time. Before
OpenDive presses a button that says it buys or pays, it asks you: look at the amount
then. The smaller model of the same family, 2B, was not up to these tasks.

To measure yours, put your service and your model into this line. If the service
needs a key, it is taken from an environment variable such as `OPENAI_API_KEY` here,
and not from the settings:

```
npm run bench -- --service=ollama --model=qwen3.5:4b --times=3
```

A server that does not know something OpenDive sends along says so. OpenDive then
leaves it out, asks again and remembers it. That is why a service nobody has heard
of should work as well.

OpenRouter, Hugging Face and Vercel pass a question on to other companies. Only at
OpenRouter can OpenDive rule out those that collect what they get, so a model that
only such companies offer cannot be used there.

## Limits

- It is young. Watch it, and do not leave it alone with anything that matters.
- Windows only. The practice desk also runs on macOS and Linux. On Ubuntu, Electron
  first has to be allowed to build its sandbox, see [CONTRIBUTING.md](CONTRIBUTING.md).
- It looks at one display at a time: the one with the window in front.
- A model sees whatever is on the screen, except hidden apps. Text on the screen
  is treated as information and never as an instruction, and the rules about
  asking are code that a web page cannot talk to. Still, no such defence is
  complete. [SECURITY.md](SECURITY.md) says what is covered.
- Windows that run as administrator do not accept input from it.
- A network that lets programs out only through a proxy is not supported yet.
- The services in the table were set up from their own documentation and tested
  against imitations of them. Of the programs for your own PC, Ollama, llama.cpp,
  KoboldCpp, LocalAI, Lemonade, Docker Model Runner, TextGen and vLLM have also
  answered for real. No service on the internet has been tried with a real account
  yet. If one misbehaves, please open an issue.

## How it works

[docs/design.md](docs/design.md) explains the parts in ten minutes. A new service
is one row in [`services.ts`](src/brains/services.ts). See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). OpenDive is an independent project. It is not affiliated with or
endorsed by OpenAI or any other company named here. Apart from Electron, on which it
runs, it contains no code of the products named here. The names belong to their owners.
