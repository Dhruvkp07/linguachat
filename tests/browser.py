"""Chromium regression checks. Backend responses are fixtures, not live accounts."""
import base64
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from threading import Thread
from time import monotonic
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from playwright.sync_api import expect, sync_playwright

API = "https://rimitxgeaelssuzmkdvh.supabase.co"
USER, BOB, CHEN, FIRST, SECOND = [str(UUID(int=i)) for i in range(1, 6)]
PROFILE = {"id": USER, "email": "alice@example.test", "username": "alice", "full_name": "Alice", "language": "en"}
FRIENDS = [
    {"id": BOB, "username": "bobby", "full_name": "Bob", "language": "es"},
    {"id": CHEN, "username": "chen", "full_name": "Chen", "language": "en"},
]


def encode(data):
    return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")


def message(index, chat=FIRST, sender=BOB, text=None, **kwargs):
    date = datetime(2025, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=index)
    return {
        "id": str(UUID(int=index + 100)), "conversation_id": chat, "sender_id": sender,
        "original_text": text or f"History item {index:02}", "original_language": "en", "target_language": "en",
        "message_type": "text", "read_at": date.isoformat(), "created_at": date.isoformat(), **kwargs,
    }


class Backend:
    def __init__(self, page):
        self.sent = []
        self.read = []
        self.failed_write = False
        self.failed_translation = False
        self.pending_translation = None
        self.translations = []
        self.pending_correction = None
        self.chat_rows = [message(i) for i in range(1, 71)]
        self.chat_rows[-1].update(original_text="Hola", original_language="es", translated_text="Hello")
        self.sockets = []
        self.errors = []
        self.start_requests = []
        self.profile = PROFILE.copy()
        self.uploaded = []
        self.auth = {
            "access_token": f"{encode({'alg': 'HS256'})}.{encode({'sub': USER, 'role': 'authenticated', 'exp': 2147000000})}.test",
            "refresh_token": "fake", "expires_at": 2147000000, "expires_in": 3600, "token_type": "bearer",
            "user": {**PROFILE, "app_metadata": {}, "user_metadata": {"full_name": "Alice"}, "aud": "authenticated"},
        }
        page.add_init_script(
            f"localStorage.setItem('sb-rimitxgeaelssuzmkdvh-auth-token', {json.dumps(json.dumps(self.auth))});"
        )
        if sdk_path := os.environ.get("LINGUACHAT_SUPABASE_JS"):
            page.route("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@*", lambda route: route.fulfill(
                path=sdk_path, content_type="application/javascript"
            ))
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.route(f"{API}/**", self.respond)
        page.route_web_socket(re.compile(r"/realtime/v1/websocket"), self.realtime)

    def reply(self, route, body, status=200):
        route.fulfill(status=status, json=body, headers={
            "access-control-allow-origin": "*", "access-control-allow-headers": "*",
            "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
        })

    def wait_for_translation(self, page, count):
        deadline = monotonic() + 5
        while len(self.translations) < count and monotonic() < deadline:
            page.wait_for_timeout(20)
        assert len(self.translations) == count, self.translations
        return self.pending_translation

    def respond(self, route):
        request = route.request
        if request.method == "OPTIONS":
            self.reply(route, {})
            return
        parts = urlsplit(request.url)
        endpoint = parts.path.rsplit("/", 1)[-1]
        query = parse_qs(parts.query)
        method = request.method
        body = request.post_data_json if request.post_data and "application/json" in request.headers.get("content-type", "") else None
        if parts.path == "/auth/v1/user":
            self.reply(route, self.auth["user"])
        elif endpoint == "profiles":
            if method == "PATCH":
                self.profile.update(body)
            self.reply(route, self.profile if "object+json" in request.headers.get("accept", "") else [self.profile])
        elif endpoint == "find_chat_profile":
            result = next((friend for friend in FRIENDS if friend["username"] == body["handle"].lstrip("@")), None)
            self.reply(route, [result] if result else [])
        elif endpoint == "start_direct_chat":
            self.start_requests.append(body["friend_id"])
            self.reply(route, FIRST)
        elif endpoint == "list_direct_chats":
            self.reply(route, [
                {"id": id_, "friend": friend,
                 "last_message": next((row for row in reversed(self.chat_rows) if row["conversation_id"] == id_), None)}
                for id_, friend in zip((FIRST, SECOND), FRIENDS)
            ])
        elif endpoint == "read_chat_messages":
            self.read.extend(body["message_ids"])
            self.reply(route, {})
        elif endpoint == "translate":
            if body["mode"] == "translate":
                self.translations.append(body)
            if body["mode"] == "correct":
                self.pending_correction = route
            elif self.failed_translation:
                self.reply(route, {"error": "Language service temporarily unavailable"}, 502)
            else:
                self.pending_translation = route
        elif parts.path.startswith("/storage/v1/object/chat-media/"):
            self.uploaded.append(endpoint)
            self.reply(route, {"Key": parts.path.split("/object/", 1)[-1]})
        elif parts.path.startswith("/storage/v1/object/public/chat-media/"):
            route.fulfill(
                content_type="image/png",
                body=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0TQAAAAASUVORK5CYII="),
            )
        elif endpoint == "messages" and method == "POST":
            self.sent.append(body)
            row = {**body, "created_at": datetime.now(timezone.utc).isoformat(), "read_at": None}
            self.chat_rows.append(row)
            if self.failed_write:
                self.failed_write = False
                self.reply(route, {"message": "Connection interrupted after save"}, 503)
            else:
                self.reply(route, row)
        elif endpoint == "messages" and method == "DELETE":
            ids = query["id"][0][4:-1].split(",")
            self.chat_rows = [row for row in self.chat_rows if row["id"] not in ids]
            self.reply(route, [{"id": id_} for id_ in ids])
        elif endpoint == "messages" and method == "GET":
            rows = list(reversed(self.chat_rows))
            if "id" in query:
                rows = [row for row in rows if f"eq.{row['id']}" == query["id"][0]]
            if "conversation_id" in query:
                rows = [row for row in rows if f"eq.{row['conversation_id']}" == query["conversation_id"][0]]
            if "or" in query:
                cursor = re.search(r"created_at\.lt\.([^,]+)", query["or"][0])[1]
                rows = [row for row in rows if row["created_at"] < cursor]
            self.reply(route, rows[:int(query.get("limit", [len(rows)])[0])])
        else:
            self.errors.append(f"Unexpected request: {request.method} {parts.path}")
            self.reply(route, {}, 404)

    def realtime(self, socket):
        def respond(raw):
            join_ref, ref, topic, event, payload = json.loads(raw)
            if event not in ("phx_join", "heartbeat", "phx_leave"):
                return
            response = {}
            if event == "phx_join":
                bindings = payload["config"]["postgres_changes"]
                response["postgres_changes"] = [{**item, "id": i} for i, item in enumerate(bindings, 1)]
                self.sockets.append((socket, topic, join_ref, response["postgres_changes"]))
            socket.send(json.dumps([join_ref, ref, topic, "phx_reply", {"status": "ok", "response": response}]))
        socket.on_message(respond)

    def emit(self, event, table, row):
        for socket, topic, join_ref, bindings in self.sockets:
            matching = [item["id"] for item in bindings if item["event"] == event and item["table"] == table]
            if matching:
                socket.send(json.dumps([join_ref, None, topic, "postgres_changes", {
                    "ids": matching, "data": {
                        "schema": "public", "table": table, "commit_timestamp": "2025-01-01T00:00:01Z",
                        "type": event, "columns": [], "record": row,
                    },
                }]))


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


frontend = Path(__file__).resolve().parents[1] / "linguachat"
with ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticFiles, directory=frontend)) as server, sync_playwright() as playwright:
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    browser = playwright.chromium.launch(
        executable_path=os.environ.get("CHROMIUM_PATH"), args=["--no-sandbox"]
    )
    page = browser.new_page(viewport={"width": 1280, "height": 850})
    backend = Backend(page)
    page.goto(origin)
    expect(page.locator("#connection-state")).to_have_text("Live")
    page.get_by_role("button", name=re.compile("@bobby")).click()
    expect(page.locator("#message-rows article")).to_have_count(60)
    expect(page.locator("#message-rows")).to_contain_text("Hello")
    original = page.get_by_text("Original text", exact=True)
    original.click()
    expect(page.get_by_text("Hola", exact=True)).to_be_visible()
    page.get_by_role("button", name="Load earlier messages").click()
    expect(page.locator("#message-rows article")).to_have_count(70)
    expect(page.get_by_text("History item 01", exact=True)).to_be_visible()

    # A delayed translation must keep its original destination and reply.
    page.locator("#message-rows article").last.locator("button[data-action=reply]").focus()
    page.keyboard.press("Enter")
    expect(page.locator("#reply-preview-text")).to_have_text("Hello")
    composer = page.get_by_role("textbox", name="Message", exact=True)
    composer.fill("Translate this")
    composer.press("Enter")
    expect(page.get_by_text("Translate this", exact=True)).to_be_visible()
    page.get_by_role("button", name=re.compile("@chen")).click()
    composer.fill("A draft for Chen")
    assert backend.pending_translation
    with page.expect_response(lambda response: response.url.endswith("/rest/v1/messages?select=*") and response.request.method == "POST"):
        backend.reply(backend.pending_translation, {"translation": "Traduce esto"})
    expect(page.locator("#send-status")).to_be_empty()
    expect(composer).to_have_value("A draft for Chen")
    expect(page.get_by_text("Translate this", exact=True)).to_have_count(0)
    assert len(backend.sent) == 1
    assert backend.sent[0]["conversation_id"] == FIRST and backend.sent[0]["reply_to_id"] == str(UUID(int=170))

    # A lost insert response can be retried without duplicating a stored message.
    backend.failed_write = True
    composer.press("Enter")
    expect(page.get_by_role("button", name="Retry")).to_be_visible()
    page.get_by_role("button", name="Retry").click()
    expect(page.get_by_role("button", name="Retry")).to_be_hidden()
    expect(page.locator("#message-rows").get_by_text("A draft for Chen", exact=True)).to_have_count(1)
    assert len(backend.sent) == 2

    # Offline translation still delivers the original. Attachments are staged.
    page.get_by_role("button", name=re.compile("@bobby")).click()
    backend.failed_translation = True
    composer.fill("Photo caption")
    page.locator("#media-input").set_input_files([
        {"name": "sample.png", "mimeType": "image/png", "buffer": b"sample image"},
        {"name": "sample.mp3", "mimeType": "audio/mpeg", "buffer": b"sample audio"},
    ])
    expect(page.get_by_text("sample.png", exact=True)).to_be_visible()
    expect(page.get_by_text("sample.mp3", exact=True)).to_be_visible()
    assert not backend.uploaded
    page.get_by_role("button", name="Send", exact=True).click()
    expect(page.locator("#send-status")).to_contain_text("Sent in the original language")
    assert len(backend.uploaded) == 2
    assert [(item["message_type"], item["original_text"], item["translated_text"]) for item in backend.sent[-2:]] == [
        ("image", "Photo caption", None), ("audio", None, None),
    ]

    # Receipt updates preserve media elements, and deletion clears both views.
    stored = backend.chat_rows[-1]
    page.locator("audio").evaluate("(node) => node.testIdentity = 'playing'")
    backend.emit("UPDATE", "messages", {**stored, "read_at": datetime.now(timezone.utc).isoformat()})
    expect(page.get_by_text("Seen", exact=True).last).to_be_visible()
    assert page.locator("audio").evaluate("(node) => node.testIdentity") == "playing"
    backend.chat_rows.remove(stored)
    backend.emit("UPDATE", "conversations", {"id": FIRST, "last_deleted_message_id": stored["id"]})
    expect(page.locator("audio")).to_have_count(0)
    incoming = {**message(71, text="Live delivery"), "read_at": None,
                "created_at": datetime.now(timezone.utc).isoformat()}
    backend.chat_rows.append(incoming)
    with page.expect_response(lambda response: response.url.endswith("/rpc/read_chat_messages")):
        backend.emit("INSERT", "messages", incoming)
    expect(page.get_by_text("Live delivery", exact=True).first).to_be_visible()
    assert incoming["id"] in backend.read

    # Existing chat creation and dark mode settings use the normal entry points.
    page.get_by_label("Start a chat").fill("@bobby")
    page.get_by_role("button", name="Chat", exact=True).click()
    expect(page.get_by_label("Start a chat")).to_have_value("")
    assert backend.start_requests == [BOB]
    page.get_by_role("button", name="Settings", exact=True).click()
    page.get_by_role("switch", name="Dark mode").click()
    page.get_by_label("Writing suggestions", exact=False).check()
    page.get_by_role("button", name="Save changes").click()
    expect(page.get_by_text("Changes saved.")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    composer.fill("An older draft")
    page.wait_for_timeout(1100)
    page.get_by_role("button", name=re.compile("@chen")).click()
    assert backend.pending_correction
    backend.reply(backend.pending_correction, {"corrected": "Old suggestion", "changed": True})
    expect(page.locator("#correction-bar")).to_be_hidden()
    page.get_by_role("button", name=re.compile("@bobby")).click()
    expect(composer).to_have_value("An older draft")
    assert not backend.errors, backend.errors

    mobile = browser.new_page(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
    mobile_backend = Backend(mobile)
    mobile.goto(origin)
    expect(mobile.get_by_role("heading", name="Inbox")).to_be_visible()
    mobile.get_by_role("button", name=re.compile("@bobby")).tap()
    expect(mobile.locator("#chat-title")).to_have_text("@bobby")
    expect(mobile.get_by_role("heading", name="Inbox")).to_be_hidden()
    expect(mobile.get_by_role("textbox", name="Message", exact=True)).to_be_in_viewport()
    assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
    emoji_toggle = mobile.get_by_role("button", name="Insert emoji")
    picker = mobile.locator("#emoji-picker")
    emoji_toggle.tap()
    expect(emoji_toggle).to_have_attribute("aria-expanded", "true")
    expect(picker).not_to_have_attribute("inert", "")
    picker.get_by_role("button", name="😀", exact=True).tap()
    expect(mobile.get_by_role("textbox", name="Message", exact=True)).to_have_value("😀")
    expect(picker).to_have_attribute("inert", "")
    expect(picker).to_be_hidden()

    mobile.get_by_role("button", name="Back to inbox").tap()
    expect(mobile.get_by_role("heading", name="Inbox")).to_be_visible()
    assert not mobile_backend.errors, mobile_backend.errors

    # Start with a caption that arrived during a translator outage.
    reader = browser.new_page(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True)
    reader.add_init_script("""Object.defineProperty(window, 'speechSynthesis', {value: {
        getVoices: () => [{lang: 'es-ES', localService: true}], addEventListener() {},
        speak(speech) { window.spoken = [speech.text, speech.lang]; }, cancel() { window.spoken = null; }
    }});
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {value: class {
        constructor(text) { this.text = text; }
    }});""")
    service = Backend(reader)
    service.chat_rows = [message(1, text="Buenos días", original_language="es", message_type="image")]
    service.failed_translation = True
    reader.goto(origin)
    reader.get_by_role("button", name=re.compile("@bobby")).click()
    rows = reader.locator("#message-rows")
    expect(rows.get_by_text("Buenos días", exact=True)).to_be_visible()
    retry = rows.get_by_role("button", name="Retry translation")
    expect(retry).to_be_visible()
    assert len(service.translations) == 1
    service.failed_translation = False
    retry.click()
    service.reply(service.wait_for_translation(reader, 2), {"translation": "Good morning"})
    expect(rows.get_by_text("Good morning", exact=True)).to_be_visible()
    reader.get_by_role("button", name="Bilingual view").click()
    expect(rows.get_by_text("Buenos días", exact=True)).to_be_visible()
    rows.get_by_role("button", name="Listen").click()
    assert reader.evaluate("window.spoken") == ["Buenos días", "es-ES"]
    rows.get_by_role("button", name="Stop", exact=True).click()
    assert reader.evaluate("window.spoken") is None
    assert not service.sent

    # A language change refreshes the caption from its original. Coming back
    # to a previously translated chat reuses the account's in-memory result.
    reader.get_by_role("button", name="Back to inbox").click()
    reader.get_by_role("button", name="Settings", exact=True).click()
    reader.get_by_role("dialog", name="Settings").get_by_label("Preferred language").select_option("fr")
    reader.get_by_role("button", name="Save changes").click()
    expect(reader.get_by_text("Changes saved.")).to_be_visible()
    reader.get_by_role("button", name="Close settings").click()
    reader.get_by_role("button", name=re.compile("@bobby")).click()
    service.wait_for_translation(reader, 3)
    assert service.translations[-1] == {"text": "Buenos días", "sourceLanguage": "es", "targetLanguage": "fr", "mode": "translate"}
    service.reply(service.pending_translation, {"translation": "Bonjour"})
    expect(rows.get_by_text("Bonjour", exact=True)).to_be_visible()
    reader.get_by_role("button", name="Back to inbox").click()
    reader.get_by_role("button", name=re.compile("@chen")).click()
    reader.get_by_role("button", name="Back to inbox").click()
    reader.get_by_role("button", name=re.compile("@bobby")).click()
    expect(rows.get_by_text("Bonjour", exact=True)).to_be_visible()
    assert len(service.translations) == 3

    # Editing invalidates a preview. Sending while the next preview is in
    # flight shares that request and records exactly what the sender sees.
    draft = reader.get_by_role("textbox", name="Message", exact=True)
    preview = reader.get_by_role("button", name="Preview translation")
    draft.fill("Salut")
    preview.click()
    service.wait_for_translation(reader, 4)
    draft.fill("À demain")
    service.reply(service.pending_translation, {"translation": "Hola"})
    expect(reader.locator("#draft-preview")).to_be_hidden()
    preview.click()
    service.wait_for_translation(reader, 5)
    assert reader.evaluate("document.documentElement.scrollWidth === innerWidth")
    reader.get_by_role("button", name="Send", exact=True).click()
    service.reply(service.pending_translation, {"translation": "Hasta mañana"})
    expect(rows.get_by_text("Hasta mañana", exact=True)).to_be_visible()
    assert len(service.translations) == 5 and len(service.sent) == 1
    assert service.sent[0]["original_text"] == "À demain" and service.sent[0]["translated_text"] == "Hasta mañana"
    assert not service.errors, service.errors
    reader.close()
    # Compare the same interactions with motion enabled and reduced. Inspect
    # the opening animations in the same frame as each action.
    for preference, animated in [("no-preference", True), ("reduce", False)]:
        motion = browser.new_page(reduced_motion=preference)
        motion_backend = Backend(motion)
        motion.goto(origin)
        chen = motion.get_by_role("button", name=re.compile("@chen"))
        expect(chen).to_be_visible()
        assert chen.evaluate("""button => {
            button.click();
            return document.querySelector('#active-chat').getAnimations().length > 0;
        }""") == animated
        toggle = motion.get_by_role("button", name="Insert emoji")
        expect(toggle).to_be_visible()
        assert toggle.evaluate("""button => {
            button.click();
            return document.querySelector('#emoji-picker').getAnimations().length > 0;
        }""") == animated
        motion.locator("#emoji-picker").get_by_role("button", name="😀", exact=True).focus()
        motion.keyboard.press("Escape")
        expect(toggle).to_be_focused()
        expect(toggle).to_have_attribute("aria-expanded", "false")
        expect(motion.locator("#emoji-picker")).to_have_attribute("inert", "")

        motion.get_by_role("textbox", name="Message", exact=True).fill("Motion check")
        send = motion.get_by_role("button", name="Send", exact=True)
        assert send.evaluate("""button => {
            button.click();
            return document.querySelector('#message-rows article:last-child').getAnimations().length > 0;
        }""") == animated
        expect(motion.get_by_text("Motion check", exact=True).first).to_be_visible()
        expect(send).to_be_disabled()
        expect(motion.locator("#send-status")).to_be_empty()
        assert len(motion_backend.sent) == 1
        assert not motion_backend.errors, motion_backend.errors
        motion.close()

    print("Chromium regression checks passed (desktop, 360px touch, and reduced motion)")
