#!/usr/bin/env python3
"""Serve Flightkick over HTTP on your machine's LAN address (needed for iPhones).

    python server.py            # port 8420, all interfaces
    python server.py 9000       # custom port

Then open http://<your-computer-ip>:8420 on any device on the same Wi-Fi.
HTTPS isn't required; iOS supports service workers + home-screen install over
plain HTTP for local network addresses in Safari's "Add to Home Screen" flow
(Chrome/Android need HTTPS for SW, but the app itself still works fully).
"""
import http.server, socketserver, sys, os, socket, json, time, urllib.request, urllib.parse, threading, re
import datetime as dt
from zoneinfo import ZoneInfo

os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8420

# ---- optional LIVE flight data proxy (adsb.lol — free, no key required) ----
# Browser CORS blocks direct calls to adsb.lol, so the app asks us instead.
# Shared 15 s cache keeps us far below their 4 req/s limit. Only callsigns of
# flights currently being viewed are ever fetched.
ADSB_BASE = "https://api.adsb.lol/v2/callsign/"
ADSBDB_BASE = "https://api.adsbdb.com/v0/callsign/"   # real route (origin→destination) per callsign
ADS_TTL = 15.0
ADS_ERR_TTL = 60.0   # upstream 429/outage: back off before trying again
ROUTE_TTL = 300.0
_adsb_cache = {}   # callsign -> (ts, status, body, ttl)
_adsb_lock = threading.Lock()
_CS_RE = re.compile(r"^[A-Z0-9]{3,10}$")

def adsbdb_route(callsign):
    with _adsb_lock:
        hit = _adsb_cache.get("rt:" + callsign)
        if hit and time.time() - hit[0] < hit[3]:
            return hit[1], hit[2]
    try:
        req = urllib.request.Request(ADSBDB_BASE + callsign.lower(), headers={"User-Agent": "Flightkick-local-flight-tracker (personal use)"})
        with urllib.request.urlopen(req, timeout=8) as r:
            body, status, ttl = r.read(), 200, ROUTE_TTL
    except Exception as e:
        body, status, ttl = json.dumps({"error": str(e)[:120]}).encode(), 502, ADS_ERR_TTL
    with _adsb_lock:
        _adsb_cache["rt:" + callsign] = (time.time(), status, body, ttl)
    return status, body

def adsb_lookup(callsign):
    with _adsb_lock:
        hit = _adsb_cache.get(callsign)
        if hit and time.time() - hit[0] < hit[3]:
            return hit[1], hit[2]
    try:
        req = urllib.request.Request(ADSB_BASE + callsign, headers={"User-Agent": "Flightkick-local-flight-tracker (personal use)"})
        with urllib.request.urlopen(req, timeout=8) as r:
            body, status, ttl = r.read(), 200, ADS_TTL
    except Exception as e:  # upstream down / rate limited → serve stale if any
        with _adsb_lock:
            hit = _adsb_cache.get(callsign)
        if hit:
            return hit[1], hit[2]
        body, status, ttl = json.dumps({"error": str(e)[:120], "ac": []}).encode(), 502, ADS_ERR_TTL
    with _adsb_lock:
        _adsb_cache[callsign] = (time.time(), status, body, ttl)
    return status, body

# ---- optional dated schedules (FlightAware via the public Wondel MCP relay) ----
# This is an unofficial, personal-use relay, not an official keyless AeroAPI.
# Keep it behind the local server and never put a source API key in the browser.
SCHEDULE_MCP = "https://mcp.wondel.ai/flightaware/mcp"
SCHEDULE_TTL = 300.0
_schedule_cache = {}
_schedule_lock = threading.Lock()
_airport_zones = None


def _airport_timezones():
    """Read the same IANA zones used by the browser for local-date filtering."""
    global _airport_zones
    if _airport_zones is not None:
        return _airport_zones
    _airport_zones = {}
    try:
        with open(os.path.join(os.path.dirname(__file__), "data", "airports.js"), encoding="utf-8") as f:
            raw = f.read()
        rows = json.loads(raw.split("=", 1)[1].strip().rstrip(";"))
        _airport_zones = {r[0]: r[6] for r in rows if len(r) > 6}
    except (OSError, ValueError, IndexError, TypeError):
        # The browser still performs the authoritative local-date check.
        pass
    return _airport_zones


def _parse_instant(value):
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None


def _row_local_date(row):
    instant = _parse_instant(row.get("scheduled_out"))
    if instant is None:
        return None
    zone_name = _airport_timezones().get(str(row.get("origin") or "").upper())
    if zone_name:
        try:
            return instant.astimezone(ZoneInfo(zone_name)).date().isoformat()
        except (ValueError, KeyError):
            pass
    # Unknown/custom airports are intentionally not date-filtered here; the
    # browser has their timezone and will apply the exact local-date check.
    return None


def _rows_for_date(rows, selected):
    wanted = selected.isoformat()
    return [row for row in rows if _row_local_date(_schedule_row(row)) in (None, wanted)]


def _schedule_mcp(tool, arguments, cache_key=""):
    """Call one Wondel MCP tool and return its JSON payload.

    Wondel may answer with JSON or an SSE stream. A small cache avoids repeating
    the same route/date lookup while someone is choosing a flight.
    """
    key = tool + ":" + cache_key + ":" + json.dumps(arguments, sort_keys=True)
    with _schedule_lock:
        hit = _schedule_cache.get(key)
        if hit and time.time() - hit[0] < SCHEDULE_TTL:
            return hit[1], hit[2]
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                       "params": {"name": tool, "arguments": arguments}}).encode()
    req = urllib.request.Request(SCHEDULE_MCP, data=body, headers={
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": "Flightkick-local-flight-tracker (personal use)",
    })
    try:
        with urllib.request.urlopen(req, timeout=35) as r:
            raw = r.read().decode("utf-8", "replace")
    except Exception as e:
        return 502, {"error": "Flight schedule relay unavailable: " + str(e)[:160]}

    messages = []
    for line in raw.splitlines():
        if line.startswith("data:"):
            try:
                messages.append(json.loads(line[5:].strip()))
            except (ValueError, TypeError):
                pass
    if not messages:
        try:
            messages = [json.loads(raw)]
        except (ValueError, TypeError):
            return 502, {"error": "Flight schedule relay returned an unreadable response"}
    msg = next((m for m in messages if isinstance(m, dict) and m.get("id") == 1), messages[-1])
    if not isinstance(msg, dict):
        return 502, {"error": "Flight schedule relay returned an invalid response"}
    if msg.get("error"):
        return 502, {"error": "Flight schedule relay error: " + str(msg["error"])[:160]}
    result = msg.get("result") or {}
    if result.get("isError"):
        return 502, {"error": "Flight schedule relay could not complete the request"}
    payload = None
    for item in result.get("content") or []:
        if item.get("type") != "text":
            continue
        try:
            candidate = json.loads(item.get("text", ""))
            if isinstance(candidate, dict):
                payload = candidate
                break
        except (ValueError, TypeError):
            pass
    if payload is None:
        return 502, {"error": "Flight schedule relay returned no schedule data"}
    if payload.get("error"):
        return 502, {"error": str(payload["error"])[:160]}
    with _schedule_lock:
        _schedule_cache[key] = (time.time(), 200, payload)
    return 200, payload


def _schedule_row(row):
    """Normalize the small differences between route and flight-status rows."""
    origin = row.get("origin_iata")
    destination = row.get("destination_iata")
    if not origin:
        value = row.get("origin")
        origin = value.get("code_iata") if isinstance(value, dict) else value
    if not destination:
        value = row.get("destination")
        destination = value.get("code_iata") if isinstance(value, dict) else value
    ident = str(row.get("ident") or "").upper()
    actual = str(row.get("actual_ident") or "").upper() or None
    return {
        "ident": ident,
        # Keep a missing IATA identifier missing. Treating an ICAO ident as an
        # IATA one can produce a plausible but incorrect airline code.
        "ident_iata": str(row.get("ident_iata") or "").upper(),
        "ident_icao": str(row.get("ident_icao") or ident).upper(),
        "actual_ident": actual,
        "operator": str(row.get("operator") or "").upper(),
        "flight_number": str(row.get("flight_number") or "").upper(),
        "fa_flight_id": row.get("fa_flight_id"),
        "origin": str(origin or "").upper(),
        "destination": str(destination or "").upper(),
        "scheduled_out": row.get("scheduled_out"),
        "scheduled_in": row.get("scheduled_in"),
        # Real operations: estimated/actual times, published delays, gates,
        # terminals and registration — used for delay-adjusted timelines.
        "estimated_out": row.get("estimated_out"),
        "estimated_in": row.get("estimated_in"),
        "actual_out": row.get("actual_out"),
        "actual_in": row.get("actual_in"),
        "departure_delay": row.get("departure_delay"),
        "arrival_delay": row.get("arrival_delay"),
        "gate_origin": row.get("gate_origin"),
        "gate_destination": row.get("gate_destination"),
        "terminal_origin": row.get("terminal_origin"),
        "terminal_destination": row.get("terminal_destination"),
        "registration": row.get("registration"),
        "progress_percent": row.get("progress_percent"),
        "diverted": row.get("diverted") is True,
        "aircraft_type": row.get("aircraft_type"),
        "status": row.get("status") or "Scheduled",
        "cancelled": row.get("cancelled") is True,
        "track_url": row.get("track_url") or "",
    }


def _operating_flights(rows):
    """Remove codeshares, keeping the operating ident for each physical flight.

    FlightAware route responses can include several marketing flight numbers for
    one operation. `actual_ident` points codeshares at the operating flight;
    rows with no actual_ident are the operating candidates. If a page only has
    codeshares, skip that group rather than presenting a codeshare as operated.
    """
    groups = {}
    for raw in rows:
        row = _schedule_row(raw)
        key = (row["origin"], row["destination"], row["scheduled_out"], row["scheduled_in"])
        groups.setdefault(key, []).append(row)
    out = []
    for group in groups.values():
        operating_ids = {r.get("actual_ident") for r in group if r.get("actual_ident")}
        candidates = []
        for row in group:
            row_ids = {row.get("ident"), row.get("ident_icao"), row.get("ident_iata")}
            if not row.get("actual_ident") or row_ids.intersection(operating_ids):
                candidates.append(row)
        if not candidates:
            # A group containing only marketing codeshares is not an operating
            # flight we can safely present as one.
            continue
        candidates.sort(key=lambda r: (not bool(r.get("ident_iata")), r.get("ident") or ""))
        out.append(candidates[0])
    out.sort(key=lambda r: r.get("scheduled_out") or "")
    return out


def schedule_route(from_code, to_code, date):
    if not re.match(r"^[A-Z]{3}$", from_code) or not re.match(r"^[A-Z]{3}$", to_code):
        return 400, {"error": "Use three-letter IATA airport codes"}
    try:
        selected = dt.date.fromisoformat(date)
    except (ValueError, TypeError):
        return 400, {"error": "Use a valid YYYY-MM-DD date"}
    status, payload = _schedule_mcp("flightaware_search_scheduled", {
        "origin": from_code, "destination": to_code,
        "date_start": selected.isoformat(), "date_end": (selected + dt.timedelta(days=1)).isoformat(),
        "max_pages": 3,
    }, cache_key=selected.isoformat())
    if status != 200:
        return status, payload
    flights = _operating_flights(_rows_for_date(payload.get("scheduled") or [], selected))
    route_url = payload.get("route_url") or ""
    for row in flights:
        row["track_url"] = row.get("track_url") or route_url
    return 200, {
        "source": "FlightAware", "relay": "Wondel (unofficial relay)",
        "route_url": route_url, "fetchedAt": payload.get("fetchedAt"),
        "flights": flights,
    }


def schedule_flight(ident, date):
    if not re.match(r"^[A-Z0-9]{2,10}$", ident):
        return 400, {"error": "Enter a flight number such as BA207 or BAW207"}
    try:
        selected = dt.date.fromisoformat(date)
    except (ValueError, TypeError):
        return 400, {"error": "Use a valid YYYY-MM-DD date"}
    status, payload = _schedule_mcp("flightaware_flight_status", {"ident": ident, "max_pages": 3}, cache_key=selected.isoformat())
    if status != 200:
        return status, payload
    rows = payload.get("flights") or payload.get("scheduled") or []
    flights = _operating_flights(_rows_for_date(rows, selected))
    flight_url = payload.get("flight_url") or ""
    for row in flights:
        row["track_url"] = row.get("track_url") or flight_url
    return 200, {
        "source": "FlightAware", "relay": "Wondel (unofficial relay)",
        "route_url": flight_url, "fetchedAt": payload.get("fetchedAt"),
        "flights": flights,
    }


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript",
        ".css": "text/css",
        ".dat": "text/plain",
    }
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # always pick up new versions
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/schedule/route":
            q = urllib.parse.parse_qs(parsed.query)
            from_code = (q.get("from") or [""])[0].upper()
            to_code = (q.get("to") or [""])[0].upper()
            date = (q.get("date") or [""])[0]
            status, payload = schedule_route(from_code, to_code, date)
            return self._json(status, payload)
        if parsed.path == "/api/schedule/flight":
            q = urllib.parse.parse_qs(parsed.query)
            ident = (q.get("ident") or [""])[0].upper()
            date = (q.get("date") or [""])[0]
            status, payload = schedule_flight(ident, date)
            return self._json(status, payload)
        if self.path.startswith("/api/live/callsign/"):
            cs = self.path.rsplit("/", 1)[-1].upper()
            if not _CS_RE.match(cs):
                return self._json(400, {"error": "bad callsign"})
            status, body = adsb_lookup(cs)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            try:
                self.wfile.write(body)
            except BrokenPipeError:
                pass
            return
        if self.path.startswith("/api/live/route/"):
            cs = self.path.rsplit("/", 1)[-1].upper()
            if not _CS_RE.match(cs):
                return self._json(400, {"error": "bad callsign"})
            status, body = adsbdb_route(cs)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            try:
                self.wfile.write(body)
            except BrokenPipeError:
                pass
            return
        if self.path.startswith("/api/live/"):
            return self._json(200, {"live": True, "providers": ["adsb.lol (positions)", "adsbdb.com (routes)"], "cache_ttl_s": ADS_TTL})
        return super().do_GET()

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

try:  # dual-stack IPv6+IPv4 so both `localhost` styles connect (iOS/macOS prefers ::1)
    import socket as _s

    class Server6(Server):
        address_family = _s.AF_INET6

        def server_bind(self):
            try:
                self.socket.setsockopt(_s.IPPROTO_IPV6, _s.IPV6_V6ONLY, 0)
            except OSError:
                pass
            return super().server_bind()
except ImportError:
    Server6 = Server

def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80)); ip = s.getsockname()[0]; s.close()
        return ip
    except OSError:
        return "127.0.0.1"

try:
    httpd_cls, bind_addr = Server6, ("::", port)
except OSError:
    httpd_cls, bind_addr = Server, ("0.0.0.0", port)

with httpd_cls(bind_addr, Handler) as httpd:
    print(f"Flightkick is live:")
    print(f"  this device : http://localhost:{port}")
    print(f"  phone / LAN : http://{lan_ip()}:{port}   (same Wi-Fi; open in Safari)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
