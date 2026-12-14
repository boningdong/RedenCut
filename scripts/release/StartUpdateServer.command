#!/usr/bin/env python3
"""Serve only the two files requested by the RedenCut upgrade rehearsal."""

import shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

UPDATES = Path(__file__).resolve().parent / "updates"
FILES = {
    "/latest-mac.yml": ("test-mac.yml", "application/yaml"),
    "/RedenCut-0.0.2-arm64.zip": ("RedenCut-0.0.2-arm64.zip", "application/zip"),
}


class UpdateHandler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        # electron-updater may append a cache-busting query to the channel URL.
        entry = FILES.get(self.path.partition("?")[0])
        if not entry:
            self.send_error(404)
            return
        name, content_type = entry
        path = UPDATES / name
        if UPDATES.is_symlink() or path.is_symlink() or not path.is_file():
            self.send_error(404)
            return
        with path.open("rb") as source:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(path.stat().st_size))
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(source, self.wfile)


if __name__ == "__main__":
    for name, _ in FILES.values():
        if not (UPDATES / name).is_file():
            raise SystemExit(f"Missing updates/{name}. Extract the complete kit first.")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 49372), UpdateHandler)
    except OSError as error:
        raise SystemExit(f"Cannot start on 127.0.0.1:49372: {error}. Close any other test server.")
    with server:
        print("Serving http://127.0.0.1:49372/ — launch RedenCut 0.0.1 now. Press Control-C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
