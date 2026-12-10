"""Local development helper: cache official Maven artifacts using the OS proxy.
Only binds loopback and only fetches the allowlisted public Maven repositories.
"""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
import hashlib, urllib.request, urllib.error, urllib.parse, threading

CACHE = Path(__file__).resolve().parents[2] / 'node_modules/.cache/android-toolchain/maven-http'
CACHE.mkdir(parents=True, exist_ok=True)
HOSTS = {'repo.maven.apache.org', 'repo1.maven.org', 'dl.google.com', 'maven.google.com', 'plugins.gradle.org', 'plugins-artifacts.gradle.org', 'www.jitpack.io', 'jitpack.io'}
locks = {}
gate = threading.Lock()
class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args): pass
    def do_HEAD(self): self.serve(False)
    def do_GET(self): self.serve(True)
    def serve(self, body):
        url = 'https://' + self.path.lstrip('/')
        if urllib.parse.urlsplit(url).hostname not in HOSTS:
            self.send_error(403); return
        file = CACHE / hashlib.sha256(url.encode()).hexdigest()
        with gate: lock = locks.setdefault(str(file), threading.Lock())
        try:
            with lock:
                if not file.exists():
                    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent':'LX-Flow-build'}), timeout=45) as response:
                        data = response.read()
                    file.write_bytes(data)
                    print('Cached', url, len(data), flush=True)
            self.send_response(200); self.send_header('Content-Length', str(file.stat().st_size)); self.end_headers()
            if body: self.wfile.write(file.read_bytes())
        except urllib.error.HTTPError as error: self.send_error(error.code)
        except Exception as error:
            print('Failed', url, type(error).__name__, flush=True)
            try: self.send_error(502)
            except (BrokenPipeError, ConnectionResetError): pass

print('Maven bridge listening on 127.0.0.1:8876', flush=True)
ThreadingHTTPServer(('127.0.0.1', 8876), Handler).serve_forever()
