# OpenDive (오픈다이브)

**말하면 컴퓨터가 움직이고, 정말 됐는지 바로 보여 줍니다.**

OpenDive는 윈도우 컴퓨터를 대신 써 주는 프로그램입니다. 단축키를 누른 채 하고
싶은 일을 말하면 화면을 보고 마우스를 움직이고 글자를 칩니다. 한 단계가 끝날
때마다 컴퓨터가 실제로 어떻게 됐는지 확인해서 보여 줍니다. 상용이든 오픈소스든 내
컴퓨터에서 돌리는 것이든, 거의 모든 LLM으로 쓸 수 있습니다.

[Read this in English](README.md)

![연습용 화면에서 보여 주는 시연](docs/demo.ko.gif)

*연습용 화면에서 미리 짜 둔 순서대로 움직이는 시연입니다. 속도는 그대로이고, 모델은
쓰지 않았습니다.*

## 시작하기

윈도우 10(2004) 이상과 [Node](https://nodejs.org) 22.18 이상이 필요합니다.

```
git clone https://github.com/leejoong/opendive
cd opendive
npm install
npm start
```

설정 창이 열리면 서비스를 고르고 키를 붙여 넣은 뒤 **확인하고 쓰기**를 누르세요.

**아직 키가 없다면** `npm run practice`를 실행해 보세요. 연습용 화면이 열리고, 눌러
볼 수 있는 요청 세 가지가 나옵니다. 모델이 필요 없고 내 컴퓨터는 건드리지 않습니다.

## 쓰는 법

| | |
|---|---|
| `Ctrl+Alt+Space` 누르고 있기 | 말하기. 다 말했으면 손을 떼세요 |
| 짧게 누르기 | 글로 쓰기 |
| 마우스나 키보드를 만지기 | 바로 멈추고 기다립니다 |
| `Esc` | 잠시 멈춤. 두 번 누르면 그만둡니다 |

말로 시키려면 설정에서 말을 알아듣는 서비스를 골라야 합니다. 글로 쓰는 것은 바로
됩니다.

## 세 가지 약속

**눈으로 확인된 것만 됐다고 합니다.** 단추를 눌렀다고 일이 된 것은 아닙니다. 한 단계가
끝나면 화면을 다시 읽습니다. 글이 칸에 들어갔는지, 창이 앞으로 왔는지, 바뀐 것이
있는지 보고 결과를 줄 위의 점으로 알려 줍니다. ● 확인됨, ○ 화면이 바뀜, ┈ 아무 일도
없었음, ✕ 실패. 모델도 같은 결과를 받기 때문에, 눌리지 않은 단추를 눌렸다고 믿고 다음
일을 하지 않습니다.

**언제나 사람이 먼저입니다.** 마우스를 움직이면 바로 손을 뗍니다. 마음대로 다시
가져가지 않습니다. 보내기, 지우기, 결제, 올리기, 설치, 명령 실행은 허락할 때까지
기다리고, 시간이 지났다고 넘어가지 않습니다. 비밀번호는 사람만 칠 수 있습니다.

**밖으로 나가는 것이 적습니다.** 마이크는 단축키를 누르고 있는 동안에만 켜집니다. 숨길
앱으로 정한 창은 그림을 보내기 전에 가리고, 건드리지도 않습니다. 화면 그림은 내가 고른
모델에게만 내 키로 갑니다. 내 컴퓨터에서 도는 모델을 쓰면 아무 데도 가지 않습니다.
회원 가입도, 우리 쪽 서버도, 사용 기록 수집도 없습니다.

## 쓸 수 있는 LLM

| | |
|---|---|
| 모델을 만드는 회사 | OpenAI, Anthropic, Google Gemini, xAI, Mistral, DeepSeek, Alibaba Qwen, Moonshot Kimi, Z.ai GLM, MiniMax, BytePlus Seed, Tencent Hunyuan, StepFun, Cohere, 업스테이지 Solar, 네이버 CLOVA Studio, Azure OpenAI, Amazon Bedrock |
| 공개 모델을 빌려주는 곳 | OpenRouter, Groq, Cerebras, DeepInfra, Fireworks, Together, Hugging Face, NVIDIA, Vercel, Novita, Nebius, SiliconFlow, SambaNova, Baseten, FriendliAI, Hyperbolic, Cloudflare |
| 중국 안에서 쓰는 주소 | Alibaba, Volcengine, Moonshot, Zhipu, MiniMax, Tencent, StepFun, Baidu |
| 내 컴퓨터 | Ollama, LM Studio, llama.cpp, Jan, KoboldCpp, LocalAI, text-generation-webui, Lemonade, Docker Model Runner, vLLM, SGLang |
| 그 밖의 서버 | `/v1/chat/completions`를 지원하는 서버의 주소를 넣으면 됩니다 |

목록에 보이는 모델 말고도 그 서비스의 모델은 다 고를 수 있습니다. 모델을 쓰기 전에 몇
초짜리 시험을 합니다. 정해진 말로 답하는지, 화면 위의 자리를 어떻게 세는지, 눌러야 할
곳을 맞히는지 봅니다.

**그림을 못 보는 LLM도 쓸 수 있습니다.** 이런 모델에는 창 안의 단추와 칸과 글을 목록으로
알려 줍니다. 화면 읽기 프로그램이 읽을 수 있는 앱에서 되는데, 대부분의 앱이 그렇습니다.

**화면 조작용으로 만든 LLM**(UI-TARS, GUI-Owl, Holo, Fara, OpenCUA)은 배운 형식대로 답하는
버릇이 있습니다. 흔히 쓰는 형식은 OpenDive가 그대로 알아듣습니다.

**내 컴퓨터에서 돌리면** 화면이 밖으로 나가지 않고 답을 받는 데 돈도 들지 않습니다.
[Ollama](https://ollama.com)라면 명령 하나를 실행하고 설정에서 Ollama를 고르면 됩니다.

```
ollama pull qwen3.5:4b
```

이 모델은 메모리 6GB짜리 그래픽 카드에 들어갑니다. 12GB라면 `qwen3.5:9b`, 24GB라면
`qwen3.8:27b`를 쓰세요. 다른 프로그램에서는 모델을 불러올 때 문맥 길이를 16,384토큰
이상으로 잡아 주세요.

서버가 모르는 항목이 있다고 하면 그 항목을 빼고 다시 물어보고, 다음부터는 처음부터
뺍니다. 그래서 처음 보는 서비스도 대개 그대로 됩니다.

OpenRouter는 질문을 다른 회사에 넘겨주는 곳입니다. OpenDive는 받은 내용을 모으지 않는
회사만 쓰도록 요청합니다.

## 아직 부족한 점

- 만든 지 얼마 안 됐습니다. 지켜보면서 쓰고, 중요한 일을 혼자 맡기지 마세요.
- 윈도우에서만 됩니다. 연습용 화면은 맥과 리눅스에서도 열립니다.
- 모니터는 한 번에 하나만 봅니다. 맨 앞 창이 있는 모니터입니다.
- 숨긴 앱을 빼면 화면에 있는 것은 모두 모델이 봅니다. 화면에 적힌 글은 참고만 하고
  지시로 받아들이지 않으며, 언제 물어볼지는 웹 페이지가 바꿀 수 없는 코드로 정해
  두었습니다. 그래도 이런 방어가 완벽할 수는 없습니다. 무엇을 막는지는
  [SECURITY.md](SECURITY.md)에 적었습니다.
- 관리자 권한으로 실행된 창은 움직일 수 없습니다.
- 표에 있는 서비스는 각 회사의 문서를 보고 맞춘 뒤 흉내 낸 서버로 시험했습니다. 잘 안
  되는 곳이 있으면 이슈로 알려 주세요.

## 어떻게 움직이나

[docs/design.md](docs/design.md)에 구조를 정리했습니다(영어). 새 서비스는
[`services.ts`](src/brains/services.ts)에 한 줄 더하면 됩니다. 함께 만들고 싶다면
[CONTRIBUTING.md](CONTRIBUTING.md)를 읽어 주세요.

## 라이선스

[MIT](LICENSE). OpenDive는 독립된 프로젝트입니다. OpenAI를 비롯해 여기에 이름이 나온
회사와 관계가 없고, 그 회사의 보증이나 코드도 받지 않았습니다. 이름의 권리는 각 회사에
있습니다.
