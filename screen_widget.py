"""Headless desktop helper for Mono's in-page screen companion."""

import base64
import ctypes
import io
import json
import queue
import threading
import time
from ctypes import wintypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import URLError
from urllib.request import Request, urlopen
import tkinter as tk

from PIL import Image, ImageGrab


APP_URL = 'http://127.0.0.1:3000'
HELPER_HOST = '127.0.0.1'
HELPER_PORT = 3001
WM_HOTKEY = 0x0312
WM_TIMER = 0x0113
MOD_CONTROL = 0x0002
MOD_NOREPEAT = 0x4000
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004
INPUT_KEYBOARD = 1

HOTKEYS = {
    1: ('toggle', ord('O')),
    2: ('capture', ord('T')),
    3: ('send', ord('S')),
    4: ('type', ord('Y')),
    5: ('clear', ord('C')),
}
widget_open = False
answer_available = False
frames_available = False
client_available = False
state_lock = threading.Lock()
hotkey_actions = queue.Queue()
toast_events = queue.Queue()
toast_window = None


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
                ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.c_size_t)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG), ('mouseData', wintypes.DWORD),
                ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.c_size_t)]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [('uMsg', wintypes.DWORD), ('wParamL', wintypes.WORD), ('wParamH', wintypes.WORD)]


class INPUTUNION(ctypes.Union):
    _fields_ = [('mi', MOUSEINPUT), ('ki', KEYBDINPUT), ('hi', HARDWAREINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [('type', wintypes.DWORD), ('union', INPUTUNION)]


def set_widget_open(value):
    global widget_open
    with state_lock:
        widget_open = bool(value)


def set_client_available(value):
    global client_available
    with state_lock:
        client_available = bool(value)


def has_client():
    with state_lock:
        return client_available


def is_widget_open():
    with state_lock:
        return widget_open


def set_frames_available(value):
    global frames_available
    with state_lock:
        frames_available = bool(value)


def has_frames():
    with state_lock:
        return frames_available


def set_answer_available(value):
    global answer_available
    with state_lock:
        answer_available = bool(value)


def has_answer():
    with state_lock:
        return answer_available


def json_response(handler, status, payload):
    body = json.dumps(payload, separators=(',', ':')).encode('utf-8')
    handler.send_response(status)
    handler.send_header('Content-Type', 'application/json; charset=utf-8')
    handler.send_header('Content-Length', str(len(body)))
    handler.send_header('Cache-Control', 'no-store')
    handler.end_headers()
    handler.wfile.write(body)


class HelperHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        return

    def do_GET(self):
        if self.path == '/health':
            return json_response(self, 200, {'ok': True})
        json_response(self, 404, {'error': 'Not found.'})

    def do_POST(self):
        if self.path == '/capture':
            try:
                hidden = threading.Event()
                toast_events.put(('hide', hidden))
                hidden.wait(0.5)
                image = ImageGrab.grab(all_screens=True).convert('RGB')
                image.thumbnail((1600, 1200), Image.Resampling.LANCZOS)
                buffer = io.BytesIO()
                image.save(buffer, format='JPEG', quality=78, optimize=True)
                encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
                return json_response(self, 200, {'frame': 'data:image/jpeg;base64,' + encoded})
            except Exception as error:
                return json_response(self, 500, {'error': f'Screenshot failed: {error}'})
        if self.path == '/state':
            try:
                length = int(self.headers.get('Content-Length', '0'))
                payload = json.loads(self.rfile.read(min(length, 10_000)) or b'{}')
                set_widget_open(payload.get('open'))
                set_frames_available(payload.get('framesAvailable'))
                set_answer_available(payload.get('answerAvailable'))
                return json_response(self, 200, {'ok': True})
            except Exception:
                return json_response(self, 400, {'error': 'Invalid widget state.'})
        if self.path == '/toast':
            try:
                length = int(self.headers.get('Content-Length', '0'))
                payload = json.loads(self.rfile.read(min(length, 1_000)) or b'{}')
                message = payload.get('text')
                if message not in {'open', 'close', 'taken', 'sending', 'cleared'}:
                    return json_response(self, 400, {'error': 'Invalid popup text.'})
                toast_events.put(('show', message))
                return json_response(self, 200, {'ok': True})
            except Exception:
                return json_response(self, 400, {'error': 'Invalid popup request.'})
        json_response(self, 404, {'error': 'Not found.'})


def post_app_json(path, payload, timeout=2):
    data = json.dumps(payload).encode('utf-8')
    request = Request(APP_URL + path, data=data, headers={'Content-Type': 'application/json'}, method='POST')
    with urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode('utf-8'))


def get_app_json(path, timeout=3):
    with urlopen(APP_URL + path, timeout=timeout) as response:
        return json.loads(response.read().decode('utf-8'))


def poll_widget_state():
    while True:
        try:
            state = get_app_json('/api/widget/helper-state', timeout=1)
            set_client_available(state.get('clientAvailable'))
            set_widget_open(state.get('open'))
            set_frames_available(state.get('framesAvailable'))
            set_answer_available(state.get('answerAvailable'))
        except (URLError, TimeoutError, OSError, ValueError):
            set_client_available(False)
            set_widget_open(False)
            set_frames_available(False)
            set_answer_available(False)
        time.sleep(0.5)


def type_unicode_text(text):
    user32 = ctypes.WinDLL('user32', use_last_error=True)
    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    user32.SendInput.restype = wintypes.UINT
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    inputs = []

    def pair(down, up):
        inputs.extend((down, up))

    for character in text:
        if character == '\n':
            down = INPUT(type=INPUT_KEYBOARD, union=INPUTUNION(ki=KEYBDINPUT(0x0D, 0, 0, 0, 0)))
            up = INPUT(type=INPUT_KEYBOARD, union=INPUTUNION(ki=KEYBDINPUT(0x0D, 0, KEYEVENTF_KEYUP, 0, 0)))
            pair(down, up)
            continue
        encoded = character.encode('utf-16-le')
        for offset in range(0, len(encoded), 2):
            unit = int.from_bytes(encoded[offset:offset + 2], 'little')
            down = INPUT(type=INPUT_KEYBOARD, union=INPUTUNION(ki=KEYBDINPUT(0, unit, KEYEVENTF_UNICODE, 0, 0)))
            up = INPUT(type=INPUT_KEYBOARD, union=INPUTUNION(ki=KEYBDINPUT(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)))
            pair(down, up)

    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    for offset in range(0, len(inputs), 400):
        chunk = (INPUT * min(400, len(inputs) - offset))(*inputs[offset:offset + 400])
        sent = user32.SendInput(len(chunk), chunk, ctypes.sizeof(INPUT))
        if sent != len(chunk):
            raise ctypes.WinError(ctypes.get_last_error())


def type_latest_answer():
    try:
        answer = get_app_json('/api/widget/latest-answer').get('answer', '').strip()
        if answer:
            user32 = ctypes.windll.user32
            for _ in range(100):
                if not (user32.GetAsyncKeyState(0x11) & 0x8000) and not (user32.GetAsyncKeyState(ord('Y')) & 0x8000):
                    break
                time.sleep(0.01)
            type_unicode_text(answer)
    except Exception as error:
        print(f'Could not type the latest answer: {error}')


def dispatch_hotkey(hotkey_id):
    action = HOTKEYS[hotkey_id][0]
    if action == 'type':
        type_latest_answer()
        return
    try:
        post_app_json('/api/widget/shortcut', {'action': action}, timeout=2)
    except Exception as error:
        print(f'Could not send the {action} shortcut to Mono: {error}')


def hotkey_action_loop():
    while True:
        dispatch_hotkey(hotkey_actions.get())


def show_desktop_toast(root, message):
    global toast_window
    if toast_window is not None:
        try:
            toast_window.destroy()
        except tk.TclError:
            pass
    window = tk.Toplevel(root)
    window.overrideredirect(True)
    window.attributes('-topmost', True)
    window.configure(bg='#ffffff')
    tk.Label(window, text=message, bg='#ffffff', fg='#777771', font=('Consolas', 12), padx=20, pady=12).pack()
    window.update_idletasks()
    x = max(0, (window.winfo_screenwidth() - window.winfo_width()) // 2)
    y = max(0, (window.winfo_screenheight() - window.winfo_height()) // 2)
    window.geometry(f'+{x}+{y}')
    toast_window = window

    def dismiss():
        global toast_window
        try:
            if window.winfo_exists():
                window.destroy()
        except tk.TclError:
            pass
        if toast_window is window:
            toast_window = None

    root.after(1000, dismiss)


def process_toast_events(root):
    global toast_window
    while True:
        try:
            action, value = toast_events.get_nowait()
        except queue.Empty:
            break
        if action == 'show':
            show_desktop_toast(root, value)
        elif action == 'hide':
            if toast_window is not None:
                try:
                    toast_window.withdraw()
                except tk.TclError:
                    toast_window = None
            value.set()
    root.after(25, process_toast_events, root)


def hotkey_message_loop():
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    thread_id = kernel32.GetCurrentThreadId()
    message = wintypes.MSG()
    user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 0)
    user32.SetTimer(None, 1, 50, None)
    registered = set()
    failed = set()

    def update_hotkeys():
        connected = has_client()
        opened = is_widget_open()
        desired = set()
        if connected:
            desired.add(1)  # Ctrl+O opens or closes the in-page panel from any app.
            if opened:
                desired.update((2, 3))
                if has_frames():
                    desired.add(5)
        if connected and opened and has_answer():
            desired.add(4)  # Ctrl+Y remains available in the target app.

        for hotkey_id in registered - desired:
            user32.UnregisterHotKey(None, hotkey_id)
        registered.difference_update(registered - desired)
        failed.intersection_update(desired)

        for hotkey_id in desired - registered:
            key = HOTKEYS[hotkey_id][1]
            if user32.RegisterHotKey(None, hotkey_id, MOD_CONTROL | MOD_NOREPEAT, key):
                registered.add(hotkey_id)
                failed.discard(hotkey_id)
            elif hotkey_id not in failed:
                print(f'Could not register Ctrl+{chr(key)} (Windows error {ctypes.get_last_error()}). Another app may already be using it.', flush=True)
                failed.add(hotkey_id)

    while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
        if message.message == WM_TIMER:
            update_hotkeys()
        elif message.message == WM_HOTKEY:
            hotkey_actions.put(int(message.wParam))

    for hotkey_id in registered:
        user32.UnregisterHotKey(None, hotkey_id)
    user32.KillTimer(None, 1)
    kernel32.PostThreadMessageW(thread_id, 0x0012, 0, 0)


def main():
    server = ThreadingHTTPServer((HELPER_HOST, HELPER_PORT), HelperHandler)
    root = tk.Tk()
    root.withdraw()
    threading.Thread(target=poll_widget_state, daemon=True).start()
    threading.Thread(target=hotkey_action_loop, daemon=True).start()
    threading.Thread(target=hotkey_message_loop, daemon=True).start()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    root.after(25, process_toast_events, root)
    print(f'Mono screen companion helper is ready on {HELPER_HOST}:{HELPER_PORT}.')
    try:
        root.mainloop()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
