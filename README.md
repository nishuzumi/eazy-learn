# Eazy Learn

English · [中文](README.zh.md)

A learning agent for any subject. Tell it what you want to learn and what you already know. It draws a knowledge map, then builds a bite-sized lesson for each concept, with explanations, diagrams and exercises, and schedules reviews before you forget.

Try it at https://learn.bytemahou.com. Sample courses are open without signing in.

![Lesson map](docs/images/lesson-map.en.jpg)

## Features

### Say what you want to learn

Describe your goal, what you already know and what you expect. A sentence or two is enough.

![Entering a learning goal](docs/images/prompt.en.jpg)

### Approve the map, then generate

You get a course plan and a knowledge map: one color per module, arrows for learning order, nodes you can drag. Keep refining it in the chat ("make it easier", "add a module on troubleshooting"), then select **Confirm and generate**. A pre-check lets you skip what you already know.

![Reviewing the knowledge map before generating](docs/images/confirm.en.jpg)

### Illustrated lessons in three levels

Each concept has Beginner, Intermediate and Advanced levels. Pass with 80% first-try accuracy, or retake a new set built around what you missed. Exercises include multiple choice, true or false, fill in the blanks, matching, ordering and slider estimates. Explanations come with diagrams. Every lesson is reviewed after it is written, by a separate model if you choose one.

![Lesson with a diagram](docs/images/lesson.en.jpg)

- **Tutor**: ask anything, anytime. It only gives hints until you answer. If a question is too hard, warm up first or adjust the questions that follow.
- **Runnable code**: run a course's Python code line by line in the browser.
- **Courses from your sources** (local version): start from PDFs, images or URLs, with citations in each lesson.

### Knowledge base and reviews

Terms you have learned are collected automatically, with the courses they came from. Each concept gets its own review schedule, with new questions every time. Anything you have already learned is marked in new courses; pass a short review to move on.

![Knowledge base](docs/images/knowledge-base.en.jpg)

### Share and adapt

Share a course as a file, or by code and link on the website. Unfinished courses share only the outline; completed ones share the full course. If someone else's course doesn't suit you, say so in the chat and the tutor creates an adapted copy. The original stays unchanged.

### English and Chinese

The interface follows your browser's language. Switch it in the sidebar or in Settings. Courses are written in the language you use in the chat.

## Choose a version

| | Local | Website |
|---|---|---|
| Use | Runs on your computer | Open https://learn.bytemahou.com |
| Models | Claude Code, Codex, OpenCode or Pi on your machine, or a custom endpoint | Your own OpenAI- or Anthropic-compatible endpoint. The browser connects directly; keys never reach the server |
| Data | Stored locally in `data/` | Stored on the server after sign-in, synced across devices |
| Courses from sources | Yes | No |

There is also a cloud version packaged as a single HTML file. See the [architecture overview](docs/architecture.md) (in Chinese).

## Run locally

Requires Node 24. Claude Code is the default, so sign in first (`claude auth login`), or pick another engine in Settings after starting.

```bash
npm install
```

```bash
npm start
```

Your browser opens http://localhost:8787, or the next free port.

Courses, chats and progress are stored in `data/`. To back up or move to another computer, stop the server and copy that folder. `data/settings.json` contains API keys in plain text, so delete it before giving `data/` to anyone.

### Run the local version with Docker

On Linux, run this command from the repository root. Docker Desktop 4.34 or later requires host networking to be enabled.

```bash
docker compose up -d --build
```

Open http://127.0.0.1:8787 and choose **Custom** in the AI model settings. The container can reach Ollama on the host at `http://127.0.0.1:11434/v1`. It does not inherit your CLI sign-ins. If port 8787 is busy, prefix the command with `PORT=18787` and use that port in your browser.

The service uses the host network and listens only on loopback. Keep it off public networks and reverse proxies. The Docker volume `data` holds SQLite and the server settings, separately from the checkout's `data/` folder. The server stores the API key in plain text with file mode `0600` and only tells the browser whether a key is saved. `docker compose down` keeps the volume. Adding `-v` deletes it.

### Models

Choose a writer model and a reviewer model in Settings. Use a highly capable model for writing; a mid-range one is enough for reviewing.

| Option | Notes |
|---|---|
| Claude Code | Default. Uses your `claude` CLI sign-in |
| Codex | Uses your `codex login` sign-in, or `OPENAI_API_KEY` |
| OpenCode | Uses your `opencode auth login` sign-in, or provider API key variables |
| Pi | Uses your `/login` in `pi`, or provider API key variables |
| Custom | Enter an endpoint URL; the protocol is detected automatically. For DeepSeek, Kimi, GLM, Ollama and others |

### Share on your network

```bash
HOST=0.0.0.0 npm start
```

People on the same network can learn at `http://YOUR_IP:8787`. They can't generate courses or see your chats. Don't put a reverse proxy in front of it or expose it to the internet.

## Host the website

The website requires PostgreSQL. For Railway deployment and environment variables, see [operations](docs/operations.md#部署到-railway) (in Chinese).

## Development

```bash
npm run dev
```

```bash
npm test
```

```bash
npx tsc --noEmit
```

Architecture, product rules and module notes are in [docs](docs/README.md) (in Chinese).
