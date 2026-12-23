# OpenDive

**Say it, watch it happen, see the proof.**

OpenDive uses your Windows PC for you. Hold a shortcut and say what you want. It
looks at the screen, moves the mouse and types, and after every step it checks
what the computer really did and shows you. It works with nearly any LLM:
commercial, open, or running on your own PC.

[한국어로 읽기](README.ko.md)

![The scripted demo on the practice desk](docs/demo.gif)

*The scripted demo on the practice desk, at normal speed. No model took part.*

## Start

You need Windows 10 (2004) or later and [Node](https://nodejs.org) 22.18 or later.

```
git clone https://github.com/leejoong/opendive
cd opendive
npm install
npm start
```

The settings open. Pick a service, paste your key, press **Check and use**.

**No key yet?** `npm run practice` opens a make-believe desktop with three
requests to press. It needs no model and touches nothing on your computer.

## Use

| | |
|---|---|
| Hold `Ctrl+Alt+Space` | talk, and let go when you have said it |
| Tap it | type instead |
| Touch the mouse or a key | OpenDive lets go at once and waits for you |
| `Esc` | pauses; twice stops |

To talk, choose a service for speech in the settings. Typing works without one.

## What it promises

**A step counts only when it can be seen.** Sending a click is not success. After
each step OpenDive reads the screen again: is the text in the field, is the window
in front, did anything change at all? You see the answer as a line of knots:
● it can be read back, ○ the screen reacted, ┈ nothing happened, ✕ it failed.
The model gets the same answer, so it cannot build on a click that did nothing.

**You always win.** Move the mouse and OpenDive lets go. It does not take the
mouse back by itself. Sending, deleting, paying, publishing, installing and
running commands wait for your yes, with no countdown. Passwords are yours to
type: it refuses to.

**Little leaves your computer.** The microphone is open only while you hold the
shortcut. Apps you put on the hidden list are painted over before a picture is
sent, and never touched. Pictures go to the model you picked, with your key, and
to nobody else. With a model on your own PC they go nowhere. There is no account,
no server of ours and no telemetry.

## Which LLM

| | |
|---|---|
| Model makers | OpenAI, Anthropic, Google Gemini, xAI, Mistral, DeepSeek, Alibaba Qwen, Moonshot Kimi, Z.ai GLM, MiniMax, BytePlus Seed, Tencent Hunyuan, StepFun, Cohere, Upstage Solar, Naver CLOVA Studio, Azure OpenAI, Amazon Bedrock |
| Hosts of open models | OpenRouter, Groq, Cerebras, DeepInfra, Fireworks, Together, Hugging Face, NVIDIA, Vercel, Novita, Nebius, SiliconFlow, SambaNova, Baseten, FriendliAI, Hyperbolic, Cloudflare |
| In mainland China | Alibaba, Volcengine, Moonshot, Zhipu, MiniMax, Tencent, StepFun, Baidu |
| On your PC | Ollama, LM Studio, llama.cpp, Jan, KoboldCpp, LocalAI, text-generation-webui, Lemonade, Docker Model Runner, vLLM, SGLang |
| Anything else | the address of any server that offers `/v1/chat/completions` |

Any model of these services can be used, not only the ones in the list. Before a
model is used, a test of a few seconds shows whether it keeps to the script, how
it counts places on the screen, whether it hits what it should press, and whether
it calls things done too early.

**LLMs that cannot see pictures work too.** They get the window as a list of
buttons, fields and texts. That works in programs that describe themselves to
screen readers, which most do.

**LLMs made for screens** (UI-TARS, GUI-Owl, Holo, Fara, OpenCUA) tend to answer in
the form they were trained in. OpenDive understands the usual ones.

**On your own PC** nothing leaves it and no answer costs anything. With
[Ollama](https://ollama.com) one command is enough, then choose Ollama in the
settings:

```
ollama pull qwen3.5:4b
```

That model fits a graphics card with 6 GB. With 12 GB take `qwen3.5:9b`, with
24 GB `qwen3.8:27b`. In other programs, load the model with room for at least
16,384 tokens.

A server that does not know one of our fields says so, and OpenDive leaves the
field out, asks again and remembers it. That is why a service nobody has heard of
usually works as well.

OpenRouter passes a question on to other companies. OpenDive only lets it use those
that do not collect what they get. A model that nobody else offers cannot be used
there.

## Limits

- It is young. Watch it, and do not leave it alone with anything that matters.
- Windows only. The practice desk also runs on macOS and Linux.
- It looks at one display at a time: the one with the window in front.
- A model sees whatever is on the screen, except hidden apps. Text on the screen
  is treated as information and never as an instruction, and the rules about
  asking are code that a web page cannot talk to. Still, no such defence is
  complete. [SECURITY.md](SECURITY.md) says what is covered.
- Windows that run as administrator do not accept input from it.
- The services in the table were set up from their own documentation and tested
  against imitations of them. If one misbehaves, please open an issue.

## How it works

[docs/design.md](docs/design.md) explains the parts in ten minutes. A new service
is one row in [`services.ts`](src/brains/services.ts). See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). OpenDive is an independent project. It is not affiliated with,
endorsed by or built with code from OpenAI or any other company named here. The
names belong to their owners.
