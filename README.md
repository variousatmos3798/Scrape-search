# Council

Different AI models answer your question, attack each other's answers, and fix them.
Using different models avoids one model agreeing with itself.

## Methods

- **Adversarial debate** – Model A answers. Model B attacks. Model A fixes. A judge writes the final answer.
- **Town hall** – Every model answers alone. Each then sees the others' answers (names hidden), critiques, and revises. A moderator writes the final answer.

## Setup (one time)

1. Install Node.js 20 or newer: https://nodejs.org
2. ChatGPT subscription: install Codex and sign in with your ChatGPT account.
   ```
   npm install -g @openai/codex
   codex login
   ```
3. Claude subscription: install Claude Code and sign in with your Claude account.
   ```
   npm install -g @anthropic-ai/claude-code
   claude
   ```
   Type `/login`, finish sign-in, then type `/exit`.

## Run

1. Open a terminal in this folder.
2. Run `node server.js`
3. Open http://localhost:3000

## Add other models

1. Click the **Models** tab.
2. Click **+ Add OpenAI-compatible API**.
3. Fill in base URL, model name, and API key.
4. Click **Test**.

| Service | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (on your computer) | `http://localhost:11434/v1` |

API keys are saved only on your computer, in `config.json`.
