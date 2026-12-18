# Mono Chat

A responsive, black-and-white OpenAI chat interface. Conversations and actual API-reported token usage are saved in this browser's local storage. The OpenAI API key stays on the local Node server and is never exposed to client-side JavaScript.

## Run it

1. Install Node.js 18 or newer.
2. Edit `.env` and replace `your_api_key_here` with your OpenAI API key.
3. In the project folder, run `npm start`.
4. Open [http://localhost:3000](http://localhost:3000).

## Screen companion widget (Windows)

1. Install the Python dependency once: `py -3 -m pip install -r requirements.txt`.
2. Start the web app, then double-click `launch_widget.bat` (or run `npm run widget`). The launcher uses the `python` command on PATH, installs the helper dependency if needed, and keeps a console window open so startup and hotkey errors are visible. Keep that window open while using the helper.
3. While the Mono Chat page is open in Chrome, press **Ctrl+O** from any app or page to open or close its in-page panel. With the panel open, **Ctrl+T** captures the current desktop (up to 8 frames), **Ctrl+S** sends the frames, and **Ctrl+C** clears them. The panel stays in Mono and hides briefly during capture. You can also use its buttons.
4. Mono reads visible questions from the screenshots and adds the answer to the current chat. Focus the app where you want the answer and press **Ctrl+Y** to type it there.

The helper listens for Ctrl+O while the Mono page is connected, and enables Ctrl+T/S/C only while the panel is open. Ctrl+Y is enabled while the panel is open and an answer is available, so it can type into another active app. These shortcuts are global while enabled and take priority over the same shortcuts in other apps. Captures stay in memory and are cleared after a successful send. Windows handles the physical Fn key inside the keyboard firmware, so applications usually cannot detect Fn+letter shortcuts.

## IELTS writing knowledge base

The seven CSV files in `./data/` guide both screenshot answers and typed chat replies. The server reads them for each request and includes their contents with the system-level instructions sent to the OpenAI Responses API. This is runtime guidance for the model, not model training or a change to its weights.

The CSVs help Mono answer IELTS Writing prompts more directly by:

- Classifying the prompt as Task 1 or Task 2 from visible headers, instructions, and visuals.
- Selecting the matching four-paragraph blueprint for a chart, process, map, or essay question.
- Following the task-specific length and organization rules: Task 1 targets 150–200 words with a number-free overview; Task 2 targets 250–280 words.
- Using relevant reporting vocabulary, thesis patterns, and linkers from the phrase files.
- Avoiding greetings, preambles, headings, and follow-up commentary so the response contains only the requested answer.

Keep all seven CSV files in `./data/` with their existing filenames. The server loads the files at request time, so edits to them are picked up on the next request without retraining the model.

Choose GPT-5.4, GPT-5.4 mini, GPT-4o, or GPT-4o mini from the top-right menu. The server uses the OpenAI Responses API with `store: false`; the input/output counts shown in the usage panel come directly from the API response's `usage` object. Usage totals include each response's reported input tokens, including conversation context sent again on later turns. Chat history and usage history are kept in local storage on the browser and can be cleared independently.

The `.env` file is excluded from Git. Do not paste your API key into browser code or commit `.env`.

Replies stream into the chat as OpenAI generates them, with a blinking caret marking the current position. The server retries temporary connection failures and transient OpenAI errors up to two times. If it still cannot reach OpenAI, the chat shows a connection or timeout message. Check that the computer is online and that a firewall or VPN is not blocking `api.openai.com`; the server prints a sanitized connection code to its terminal for diagnosis.
