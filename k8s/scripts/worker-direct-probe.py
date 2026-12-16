"""Run inside the test network only. Echo opaque bytes across an upgraded socket during renewal."""
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha1
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import shutil
import socket
import ssl
import time

HOST = "worker.oyabrowser.com"
KEY = "dGhlIHNhbXBsZSBub25jZQ=="
GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
HANDSHAKE = (f"GET /ws HTTP/1.1\r\nHost: {HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
             f"Sec-WebSocket-Key: {KEY}\r\nSec-WebSocket-Version: 13\r\n"
             "X-Real-IP: fake\r\nX-Forwarded-For: fake\r\nCF-Connecting-IP: fake\r\nAuthorization: fake\r\n\r\n")
seen = []


class Worker(BaseHTTPRequestHandler):
    """Check the allowlist at the upstream, even when hostile forwarding headers were sent."""
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        """Act like an upgrade endpoint without accepting any real account or key."""
        seen.append((self.path, dict(self.headers)))
        digest = sha1((KEY + GUID).encode()).digest()
        self.send_response_only(101)
        self.send_header("Connection", "Upgrade")
        self.send_header("Upgrade", "websocket")
        self.send_header("Sec-WebSocket-Accept", b64encode(digest).decode())
        self.end_headers()
        self.close_connection = True
        while data := self.connection.recv(256):
            self.connection.sendall(data)


ctx = ssl.create_default_context(cafile="/certs/first.crt")
ctx.load_verify_locations("/certs/next.crt")
ctx.hostname_checks_common_name = True


def connect(host=HOST):
    """Trust just the two synthetic certificates and require the worker name."""
    raw = socket.create_connection(("127.0.0.1", 8443), timeout=4)
    return ctx.wrap_socket(raw, server_hostname=host)


def request(sock, message):
    """Read the response headers without exposing URLs or TLS key material in failures."""
    sock.sendall(message.encode())
    data = b""
    while b"\r\n\r\n" not in data:
        part = sock.recv(2048)
        assert part
        data += part
    return int(data.split()[1])


def rejection():
    """Neither other websites nor non-upgrades may reach the backend."""
    try:
        connect("oyabrowser.com").close()
        raise AssertionError("Unexpected TLS handshake")
    except ssl.SSLCertVerificationError:
        raise AssertionError("Unknown SNI should be rejected before serving a certificate")
    except ssl.SSLError:
        pass
    invalid = [HOST, "Connection: Upgrade", "Upgrade: websocket", "GET ", KEY, "Version: 13"]
    cases = [HANDSHAKE.replace(s, "invalid") for s in invalid]
    for path in ["/api", "/connect", "/ws/", "/ws?secret=1", "/a/../ws", "/%77s"]:
        cases.append(HANDSHAKE.replace("/ws", path))
    for message in cases:
        with connect() as sock:
            assert 400 <= request(sock, message) < 500
    assert not seen


def rotate(live):
    """Reject a mismatched pair, then load the new certificate without closing the existing tunnel."""
    old = live.getpeercert(binary_form=True)
    shutil.copyfile("/certs/next.crt", "/certs/tls.crt")
    time.sleep(2)
    with connect() as check:
        assert check.getpeercert(binary_form=True) == old
    shutil.copyfile("/certs/next.key", "/certs/tls.key")
    for _ in range(20):
        time.sleep(0.25)
        with connect() as check:
            if check.getpeercert(binary_form=True) != old:
                break
    else:
        raise AssertionError("New certificate never served")
    time.sleep(1.5)  # One watcher interval after convergence must leave the new worker running.
    live.sendall(b"ping")
    assert live.recv(4) == b"ping"


def burst(index):
    """Vary forged addresses while all attempts come from the same real peer."""
    with connect() as sock:
        return request(sock, HANDSHAKE.replace("fake", str(index)))


server = ThreadingHTTPServer(("127.0.0.1", 3100), Worker)
server.request_queue_size = 128
Thread(target=server.serve_forever, daemon=True).start()
rejection()
with connect() as live:
    assert request(live, HANDSHAKE) == 101
    assert seen == [("/ws", {"Host": HOST, "X-Real-IP": "127.0.0.1", "Connection": "upgrade",
                             "Upgrade": "websocket", "Sec-WebSocket-Key": KEY, "Sec-WebSocket-Version": "13"})]
    rotate(live)
with ThreadPoolExecutor(max_workers=12) as pool:
    responses = set(pool.map(burst, range(100)))
assert responses == {101, 429}, responses
print("PASS TLS, rejection, header isolation, upgrade, live rotation and per-peer limit")
