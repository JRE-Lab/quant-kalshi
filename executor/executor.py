#!/usr/bin/env python3
"""A small order program for Kalshi that stops whenever it is unsure. See README.md for its rules (I1 to I12).

It trades on paper unless four separate switches are all on. The strategy included here is a mechanical
test that only runs on paper, so this program will not place a real order as published.

Usage: python3 executor.py
"""
import json, os, sys, time, math, hashlib, signal, datetime, base64, urllib.request, urllib.parse, urllib.error

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
KALSHI = 'https://api.elections.kalshi.com'
UA = {'Accept': 'application/json', 'User-Agent': 'executor-v1'}
ARM_FILE = os.path.join(BASE_DIR, 'ARM_LIVE_TODAY')
LIMITS_FILE = os.path.join(BASE_DIR, 'limits.json')
JOURNAL = os.path.join(BASE_DIR, 'journal.jsonl')
PAPER_STATE = os.path.join(BASE_DIR, 'paper_state.json')
QUOTE_MAX_AGE_S = 2.0
CUTOFF_S = 120
RECONCILE_TRIES = 5
POLL_FAIL_BUDGET = 30
CLOSE_ATTEMPT_MAX = 3
KILL_VERIFY_TRIES = 3
TICK_S = 5.0
RETRY_WAIT_S = 1.0

HALT_RECONCILE = 2
HALT_LIMITS = 3
HALT_KILLED = 4


def utcnow():
    return datetime.datetime.now(datetime.timezone.utc)


def jlog(obj):
    obj = dict(obj, ts=time.time())
    with open(JOURNAL, 'a') as f:
        f.write(json.dumps(obj) + '\n')
        f.flush()
        os.fsync(f.fileno())
    return obj


def read_journal():
    rows = []
    if os.path.exists(JOURNAL):
        for line in open(JOURNAL):
            line = line.strip()
            if not line: continue
            try: rows.append(json.loads(line))
            except Exception: rows.append({'kind': 'CORRUPT_ROW', 'raw': line[:200]})
    return rows


class Halt(SystemExit):
    def __init__(self, code, why):
        jlog({'kind': 'HALT', 'code': code, 'why': why})
        sys.stderr.write('HALT(%d): %s\n' % (code, why))
        super().__init__(code)


# ---------------------------------------------------------------- limits (I5)
REQUIRED_LIMITS = ('max_open_contracts', 'max_order_count', 'max_daily_loss_usd',
                   'max_orders_per_hour', 'series_whitelist')


def load_limits():
    if not os.path.exists(LIMITS_FILE):
        raise Halt(HALT_LIMITS, 'limits.json missing; refusing to boot (I5)')
    try:
        lim = json.load(open(LIMITS_FILE))
    except Exception as e:
        raise Halt(HALT_LIMITS, 'limits.json unreadable: %s (I5)' % e)
    for k in REQUIRED_LIMITS:
        if k not in lim:
            raise Halt(HALT_LIMITS, 'limits.json missing key %s (I5)' % k)
    for k in ('max_open_contracts', 'max_order_count', 'max_daily_loss_usd', 'max_orders_per_hour'):
        v = lim[k]
        if not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0:
            raise Halt(HALT_LIMITS, 'limit %s must be a finite number > 0, got %r (I5)' % (k, v))
    if not isinstance(lim['series_whitelist'], list) or not lim['series_whitelist']:
        raise Halt(HALT_LIMITS, 'series_whitelist must be a non-empty list (I11)')
    return lim


# ---------------------------------------------------------------- venues (I1)
class PaperVenue:
    """Simulated venue against LIVE public quotes; persists to disk (R8) so restarts reconcile.
    Conservative fills: a resting buy fills only when the live ask trades STRICTLY through the limit."""
    name = 'paper'

    def __init__(self):
        self.orders = {}
        self.positions = {}
        try:
            st = json.load(open(PAPER_STATE))
            self.orders = st.get('orders', {})
            self.positions = st.get('positions', {})
        except Exception:
            pass

    def _save(self):
        tmp = PAPER_STATE + '.tmp'
        json.dump({'orders': self.orders, 'positions': self.positions}, open(tmp, 'w'))
        os.replace(tmp, PAPER_STATE)

    def _pub(self, path, params=None):
        u = KALSHI + path + ('?' + urllib.parse.urlencode(params) if params else '')
        try:
            return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=10).read())
        except Exception:
            return None

    def list_open(self, series):
        d = self._pub('/trade-api/v2/markets', {'series_ticker': series, 'status': 'open', 'limit': 200})
        return (d or {}).get('markets', [])

    def quotes(self, ticker):
        d = self._pub('/trade-api/v2/markets/%s' % ticker)
        m = (d or {}).get('market') or {}
        try:
            return {'yes_ask': float(m['yes_ask_dollars']), 'no_ask': float(m['no_ask_dollars']),
                    'yes_bid': float(m['yes_bid_dollars']), 'no_bid': float(m['no_bid_dollars']),
                    'close_time': m.get('close_time'), 'result': m.get('result') or None,
                    'fetched_at': time.time()}
        except Exception:
            return None

    def open_orders(self):
        return [o for o in self.orders.values() if o['status'] in ('PLACED', 'ACKED')]

    def open_positions(self):
        return dict(self.positions)

    def place_limit(self, client_id, ticker, side, price, count):
        if client_id in self.orders:
            return {'ok': True, 'status': 'ACKED', 'duplicate': True}
        self.orders[client_id] = {'client_id': client_id, 'ticker': ticker, 'side': side,
                                  'price': price, 'count': count, 'status': 'ACKED',
                                  'placed_at': time.time()}
        self._save()
        return {'ok': True, 'status': 'ACKED'}

    def order_status(self, client_id):
        o = self.orders.get(client_id)
        if o is None: return {'ok': True, 'status': 'NOT_FOUND'}
        if o['status'] == 'ACKED':
            q = self.quotes(o['ticker'])
            if q:
                ask = q['yes_ask'] if o['side'] == 'yes' else q['no_ask']
                if 0 < ask < o['price']:
                    o['status'] = 'FILLED'
                    pos = self.positions.setdefault(o['ticker'], {'side': o['side'], 'count': 0, 'entry': o['price']})
                    if pos['side'] == o['side']: pos['count'] += o['count']
                    self._save()
        return {'ok': True, 'status': o['status']}

    def cancel(self, client_id):
        o = self.orders.get(client_id)
        if o and o['status'] in ('PLACED', 'ACKED'):
            o['status'] = 'CANCELED'
            self._save()
        return {'ok': True}

    def close_position(self, ticker, price_bound):
        pos = self.positions.get(ticker)
        if not pos: return {'ok': True, 'already_flat': True}
        q = self.quotes(ticker)
        if not q: return {'ok': False, 'why': 'no quotes'}
        bid = q['yes_bid'] if pos['side'] == 'yes' else q['no_bid']
        if not (0 < bid < 1) or bid < price_bound:
            return {'ok': False, 'why': 'no acceptable bid (bound %.2f, bid %r)' % (price_bound, bid)}
        entry = pos.get('entry'); count = pos.get('count', 0)
        del self.positions[ticker]
        self._save()
        return {'ok': True, 'exit_price': bid, 'entry': entry, 'count': count}


class LiveVenue:
    """Kalshi adapter. Same interface as PaperVenue. Requests are signed with RSA-PSS / SHA-256.

    Reads that fail return None, because "could not read" must never look like "nothing open" (I2).
    An order request with an unclear result raises, so the Executor records UNKNOWN and checks (I3).
    One contract per order only, because partial fills are not handled.

    EXEC_V1_KEY_PATH points to a JSON file with "key_id" and "private_key_pem"."""
    name = 'live'
    PREFIX = '/trade-api/v2'   # Kalshi signs the FULL path (prefix + endpoint), WITHOUT query string

    def __init__(self, key_path):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding
        self._hashes, self._padding = hashes, padding
        with open(key_path) as f:
            kf = json.load(f)
        for _k in ('key_id', 'private_key_pem'):
            if _k not in kf:
                raise Halt(HALT_LIMITS, 'key file missing %r (need key_id + private_key_pem) (I12)' % _k)
        self.key_id = kf['key_id']
        try:
            self._pk = serialization.load_pem_private_key(kf['private_key_pem'].encode(), password=None)
        except Exception as e:
            raise Halt(HALT_LIMITS, 'key file private_key_pem unreadable: %s (I12)' % str(e)[:120])
        # sign self-test with a REAL timestamp; verify the signature decodes to a full-length RSA sig (RSA-2048
        # PSS = 256 bytes). Fail CLOSED at boot if signing is broken -- no silent live-then-401.
        try:
            _raw = base64.b64decode(self._sign(str(int(time.time() * 1000)), 'GET', self.PREFIX + '/portfolio/balance'))
        except Exception:
            _raw = b''
        if len(_raw) < 128:
            raise Halt(HALT_LIMITS, 'LiveVenue signing self-test failed (sig %d bytes); refusing to arm (I12)' % len(_raw))

    # ---- auth
    def _sign(self, ts, method, full_path):
        msg = (ts + method + full_path).encode()
        sig = self._pk.sign(msg, self._padding.PSS(mgf=self._padding.MGF1(self._hashes.SHA256()),
                                                   salt_length=self._padding.PSS.DIGEST_LENGTH),
                            self._hashes.SHA256())
        return base64.b64encode(sig).decode()

    def _headers(self, method, full_path, content=False):
        ts = str(int(time.time() * 1000))
        h = dict(UA)
        if content:
            h['Content-Type'] = 'application/json'
        h['KALSHI-ACCESS-KEY'] = self.key_id
        h['KALSHI-ACCESS-SIGNATURE'] = self._sign(ts, method, full_path)
        h['KALSHI-ACCESS-TIMESTAMP'] = ts
        return h

    def _pub(self, path, params=None):
        u = KALSHI + self.PREFIX + path + ('?' + urllib.parse.urlencode(params) if params else '')
        try:
            return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=10).read())
        except Exception:
            return None

    def _signed(self, method, path, body=None):
        """Returns parsed JSON on 2xx. RAISES on any non-2xx or transport error (so an ambiguous POST is
        treated as UNKNOWN by the Executor and reconciled, I3). Signs the FULL path with no query string."""
        full = self.PREFIX + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(KALSHI + full, data=data, headers=self._headers(method, full, content=data is not None),
                                     method=method)
        raw = urllib.request.urlopen(req, timeout=15).read()
        return json.loads(raw) if raw else {}

    def _get(self, path, params=None):
        """Signed GET: sign the bare full path (no query), put the query on the URL only. RAISES on error."""
        full = self.PREFIX + path
        u = KALSHI + full + ('?' + urllib.parse.urlencode(params) if params else '')
        raw = urllib.request.urlopen(urllib.request.Request(u, headers=self._headers('GET', full), method='GET'),
                                     timeout=15).read()
        return json.loads(raw) if raw else {}

    # ---- public reads (no auth)
    def list_open(self, series):
        d = self._pub('/markets', {'series_ticker': series, 'status': 'open', 'limit': 200})
        return (d or {}).get('markets', [])

    def quotes(self, ticker):
        d = self._pub('/markets/%s' % ticker)
        m = (d or {}).get('market') or {}
        try:
            return {'yes_ask': float(m['yes_ask_dollars']), 'no_ask': float(m['no_ask_dollars']),
                    'yes_bid': float(m['yes_bid_dollars']), 'no_bid': float(m['no_bid_dollars']),
                    'close_time': m.get('close_time'), 'result': m.get('result') or None,
                    'fetched_at': time.time()}
        except Exception:
            return None

    # ---- authed reads (I2: any failure / schema surprise -> None, never a false "flat")
    @staticmethod
    def _fp(*vals):
        for v in vals:
            if v is not None:
                try:
                    return float(v)
                except Exception:
                    pass
        return 0.0

    def open_orders(self):
        try:
            d = self._get('/portfolio/orders', {'status': 'resting', 'limit': 200})
        except Exception:
            return None
        os_ = d.get('orders')
        if not isinstance(os_, list):
            return None   # schema surprise -> unreadable, NOT a false empty book (I2)
        return [{'client_id': o.get('client_order_id'), 'order_id': o.get('order_id'),
                 'count': self._fp(o.get('remaining_count_fp'), o.get('remaining_count'),
                                   o.get('count_fp'), o.get('count'))}
                for o in os_ if o.get('client_order_id')]

    def open_positions(self):
        try:
            d = self._get('/portfolio/positions', {'limit': 200})
        except Exception:
            return None
        mp = d.get('market_positions')
        if mp is None:
            mp = d.get('positions')
        if not isinstance(mp, list):
            return None   # schema surprise -> unreadable (I2: not a false flat)
        out = {}
        for p in mp:
            tk = p.get('ticker') or p.get('market_ticker')
            if not tk:
                continue
            raw = p.get('position')
            if isinstance(raw, (int, float)) and not isinstance(raw, bool):
                n = int(raw)
                if n == 0:
                    continue
                out[tk] = {'side': 'yes' if n > 0 else 'no', 'count': abs(n)}   # + is YES, - is NO
            elif p.get('yes_count'):
                out[tk] = {'side': 'yes', 'count': int(p['yes_count'])}
            elif p.get('no_count'):
                out[tk] = {'side': 'no', 'count': int(p['no_count'])}
        return out

    def _find_order(self, client_id):
        try:
            d = self._get('/portfolio/orders', {'limit': 200})
        except Exception:
            return None   # unreadable
        os_ = d.get('orders')
        if not isinstance(os_, list):
            return None   # schema surprise -> unreadable, not "absent"
        for o in os_:
            if o.get('client_order_id') == client_id:
                return o
        return False   # definitively absent (read succeeded, not present)

    # ---- writes
    @staticmethod
    def _order_price_fields(side, cents, count):
        yes_cents = cents if side == 'yes' else (100 - cents)   # Kalshi takes the YES price, even for a NO order
        return {'count_fp': str(int(count)) + '.00', 'yes_price_dollars': '%.4f' % (yes_cents / 100.0)}

    def place_limit(self, client_id, ticker, side, price, count):
        if int(count) != 1:
            raise Halt(HALT_LIMITS, 'live orders must use count==1 (partial-fill mapping safety); got %r' % count)
        cents = int(round(float(price) * 100))
        if not (1 <= cents <= 99):
            raise Halt(HALT_LIMITS, 'price out of Kalshi 1..99c range: %r' % price)
        body = {'ticker': ticker, 'client_order_id': client_id, 'side': side, 'action': 'buy',
                'type': 'limit', 'post_only': False}
        body.update(self._order_price_fields(side, cents, count))
        r = self._signed('POST', '/portfolio/orders', body)   # raises on non-2xx -> Executor reconciles
        return {'ok': True, 'status': 'ACKED', 'order_id': (r.get('order') or {}).get('order_id')}

    def order_status(self, client_id):
        o = self._find_order(client_id)
        if o is None:
            raise IOError('orders unreadable')   # poll/reconcile treat as transient (NOT a fabricated NOT_FOUND)
        if o is False:
            return {'ok': True, 'status': 'NOT_FOUND'}
        st = (o.get('status') or '').lower()
        rem = o.get('remaining_count_fp')
        if rem is None:
            rem = o.get('remaining_count')
        try:
            rem_zero = (rem is not None) and (float(rem) == 0)
        except Exception:
            rem_zero = False
        if st in ('executed', 'filled') or (st in ('resting', 'pending') and rem_zero):
            return {'ok': True, 'status': 'FILLED'}
        if st in ('resting', 'pending'):
            return {'ok': True, 'status': 'ACKED'}
        if st in ('canceled', 'cancelled'):
            return {'ok': True, 'status': 'CANCELED'}
        if st == 'expired':
            return {'ok': True, 'status': 'EXPIRED'}
        raise ValueError('unknown Kalshi order status %r (schema surprise; fail closed)' % st)

    def cancel(self, client_id):
        o = self._find_order(client_id)
        if o is None:
            raise IOError('cannot read orders to cancel')
        if o is False or not o.get('order_id'):
            return {'ok': True}   # nothing resting to cancel
        try:
            self._signed('DELETE', '/portfolio/orders/' + o['order_id'])
        except Exception as e:
            jlog({'kind': 'DELETE_ATTEMPT_FAILED', 'client_id': client_id, 'err': str(e)[:200]})
            # not swallowed silently: kill() ALSO re-verifies via order_status and HALTs loud if still resting
        return {'ok': True}

    def close_position(self, ticker, price_bound):
        book = self.open_positions()
        if book is None:
            return {'ok': False, 'why': 'positions unreadable (I2: unreadable is NOT flat)'}
        pos = book.get(ticker)
        if pos is None:
            return {'ok': True, 'already_flat': True}
        q = self.quotes(ticker)
        if not q:
            return {'ok': False, 'why': 'no quotes to close'}
        bid = q['yes_bid'] if pos['side'] == 'yes' else q['no_bid']
        if not (0 < bid < 1) or bid < price_bound:
            return {'ok': False, 'why': 'no acceptable bid (bound %.2f, bid %r)' % (price_bound, bid)}
        cents = int(round(bid * 100))
        body = {'ticker': ticker, 'client_order_id': 'close_%s_%d' % (ticker, int(time.time())),
                'side': pos['side'], 'action': 'sell', 'type': 'limit', 'post_only': False}
        body.update(self._order_price_fields(pos['side'], cents, pos['count']))
        self._signed('POST', '/portfolio/orders', body)   # raises on non-2xx -> close_position() caller records fail
        # ok means the flattening order was accepted; kill() then VERIFIES flat against both books with retries,
        # and HALTs loud (KILL_NOT_FLAT) if the venue is not actually flat. No silent "assumed closed".
        return {'ok': True, 'exit_price': bid, 'entry': None, 'count': pos['count']}


def resolve_mode(args, limits):
    """I12 + R7: live requires ALL FOUR switches; the key must be a READABLE FILE."""
    want_live = '--live' in args
    key_path = os.environ.get('EXEC_V1_KEY_PATH')
    key_ok = bool(key_path and os.path.isfile(key_path) and os.access(key_path, os.R_OK))
    arm_ok = False
    if os.path.exists(ARM_FILE):
        try:
            arm_ok = open(ARM_FILE).read().strip() == utcnow().strftime('%Y-%m-%d')
        except Exception:
            arm_ok = False
    switches = {'cli_live_flag': want_live, 'key_readable_file': key_ok,
                'limits_live_enabled': limits.get('live_enabled') is True, 'arm_file_today': arm_ok}
    if all(switches.values()):
        jlog({'kind': 'MODE', 'mode': 'LIVE', 'switches': switches})
        return LiveVenue(key_path)
    if want_live:
        jlog({'kind': 'MODE_REFUSED_LIVE', 'switches': switches})
        sys.stderr.write('live refused; switches: %s -> PAPER\n' % switches)
    jlog({'kind': 'MODE', 'mode': 'PAPER', 'switches': switches})
    return PaperVenue()


# ---------------------------------------------------------------- core
def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100) / 100.0


NON_TERMINAL = ('INTENT', 'PLACED', 'ACKED', 'UNKNOWN')


class Executor:
    def __init__(self, venue, limits, strategy):
        self.v = venue
        self.lim = limits
        self.strat = strategy
        self.orders = {}
        self.positions = {}
        self.daily = {'date': utcnow().strftime('%Y-%m-%d'), 'realized_loss_usd': 0.0,
                      'order_times': [], 'order_count': 0}
        self.poll_fails = {}
        self.killed = False

    # ---- boot (I2, R4)
    def boot(self):
        rows = read_journal()
        today = utcnow().strftime('%Y-%m-%d')
        for r in rows:
            if r.get('kind') == 'CORRUPT_ROW':
                raise Halt(HALT_RECONCILE, 'corrupt journal row; manual review required (I6)')
            k = r.get('kind')
            rday = datetime.datetime.fromtimestamp(r.get('ts', 0), datetime.timezone.utc).strftime('%Y-%m-%d') if r.get('ts') else None
            if k == 'ORDER':
                self.orders[r['client_id']] = dict(r)
                if rday == today:
                    self.daily['order_count'] += 1
                    self.daily['order_times'].append(r['ts'])
            elif k == 'ORDER_STATE':
                if r['client_id'] in self.orders: self.orders[r['client_id']]['status'] = r['status']
            elif k == 'POSITION':
                self.positions[r['ticker']] = dict(r)
            elif k == 'POSITION_STATE':
                if r['ticker'] in self.positions:
                    self.positions[r['ticker']].update(r)
                    if r.get('status') in ('CLOSED', 'SETTLED'):
                        # R4: realized pnl rebuilt from the authoritative rows, not DAILY telemetry
                        if rday == today and isinstance(r.get('pnl_usd'), (int, float)) and r['pnl_usd'] < 0:
                            self.daily['realized_loss_usd'] += -r['pnl_usd']
                        self.positions.pop(r['ticker'], None)
        vo = self.v.open_orders()
        if vo is None: raise Halt(HALT_RECONCILE, 'cannot read venue open orders (I2)')
        vp = self.v.open_positions()
        if vp is None: raise Halt(HALT_RECONCILE, 'cannot read venue positions (I2: unreadable is NOT flat)')
        j_open = {cid for cid, o in self.orders.items() if o.get('status') in NON_TERMINAL}
        v_open = {o['client_id'] for o in vo}
        j_pos = {t: p for t, p in self.positions.items() if p.get('status') not in ('CLOSED', 'SETTLED')}
        if j_open != v_open or set(j_pos) != set(vp):
            raise Halt(HALT_RECONCILE, 'journal/venue mismatch orders %s!=%s positions %s!=%s (I2)'
                       % (sorted(j_open), sorted(v_open), sorted(j_pos), sorted(vp)))
        for t, p in j_pos.items():   # R: compare side+count where the venue exposes them, not just sets
            v_p = vp.get(t) or {}
            if 'side' in v_p and v_p.get('side') != p.get('side'):
                raise Halt(HALT_RECONCILE, 'position side mismatch on %s: journal %s venue %s (I2)'
                           % (t, p.get('side'), v_p.get('side')))
            if 'count' in v_p and abs(float(v_p.get('count', 0)) - float(p.get('count', 0))) > 1e-9:
                raise Halt(HALT_RECONCILE, 'position count mismatch on %s: journal %r venue %r (I2)'
                           % (t, p.get('count'), v_p.get('count')))
        jlog({'kind': 'BOOT_OK', 'orders_open': len(j_open), 'positions_open': len(j_pos),
              'daily_rebuilt': self.daily['realized_loss_usd'], 'venue': self.v.name})

    # ---- exposure (R3)
    def _exposure_contracts(self):
        pos_ct = sum(float(p.get('count', 0)) for p in self.positions.values())
        rest_ct = sum(float(o.get('count', 0)) for o in self.orders.values() if o.get('status') in NON_TERMINAL)
        return pos_ct + rest_ct

    def _worst_case_open_loss(self):
        wc = sum(float(p.get('entry', 0)) * float(p.get('count', 0)) for p in self.positions.values())
        wc += sum(float(o.get('price', 0)) * float(o.get('count', 0))
                  for o in self.orders.values() if o.get('status') in NON_TERMINAL)
        return wc

    def _roll_date(self):
        today = utcnow().strftime('%Y-%m-%d')
        if today != self.daily['date']:
            jlog({'kind': 'DAY_ROLLOVER', 'from': self.daily['date'], 'to': today,
                  'carried_loss': self.daily['realized_loss_usd']})
            self.daily = {'date': today, 'realized_loss_usd': 0.0, 'order_times': [], 'order_count': 0}

    # ---- risk (I5, I11, R3)
    def risk_ok(self, intent, q):
        now = time.time()
        self._roll_date()
        if self.daily['realized_loss_usd'] >= self.lim['max_daily_loss_usd']:
            self.kill('daily loss limit %.2f reached (I5)' % self.daily['realized_loss_usd'])
            return False
        if (self.daily['realized_loss_usd'] + self._worst_case_open_loss()
                + intent['price'] * intent['count']) > self.lim['max_daily_loss_usd']:
            return False   # R3: worst-case open loss + this order could breach the cap = do not enter
        self.daily['order_times'] = [t for t in self.daily['order_times'] if now - t < 3600]
        if len(self.daily['order_times']) >= self.lim['max_orders_per_hour']: return False
        if self.daily['order_count'] >= self.lim['max_order_count']: return False
        if not any(intent['ticker'].startswith(s + '-') for s in self.lim['series_whitelist']): return False
        if self._exposure_contracts() + intent['count'] > self.lim['max_open_contracts']: return False
        try:
            ct = datetime.datetime.fromisoformat(str(q['close_time']).replace('Z', '+00:00')).timestamp()
        except Exception:
            return False
        if ct - now < CUTOFF_S: return False
        return True

    @staticmethod
    def _valid_intent(it):
        try:
            return (isinstance(it.get('ticker'), str) and it['ticker']
                    and it.get('side') in ('yes', 'no')
                    and isinstance(it.get('price'), (int, float)) and math.isfinite(it['price'])
                    and 0.01 <= it['price'] <= 0.99
                    and isinstance(it.get('count'), int) and it['count'] > 0
                    and isinstance(it.get('window'), str) and it['window'] != '')
        except Exception:
            return False

    # ---- submit (I3, I8, I9, R3)
    def submit(self, intent):
        if not self._valid_intent(intent):
            jlog({'kind': 'REJECT_INTENT', 'intent': {k: str(v)[:60] for k, v in (intent or {}).items()}})
            return
        cid = hashlib.sha1(('%s|%s|%s|%s' % (self.strat.name, intent['ticker'], intent['side'],
                                             intent['window'])).encode()).hexdigest()[:20]
        if cid in self.orders:
            return
        # One market, one position. If the signal changes sides, refuse quietly instead of holding both.
        tk = intent['ticker']
        if tk in self.positions or any(o.get('ticker') == tk and o.get('status') in NON_TERMINAL
                                       for o in self.orders.values()):
            jlog({'kind': 'REJECT_DUP_MARKET', 'ticker': tk, 'side': intent['side']})
            return
        q = self.v.quotes(intent['ticker'])
        if q is None or time.time() - q['fetched_at'] > QUOTE_MAX_AGE_S:
            jlog({'kind': 'ABORT_STALE', 'ticker': intent['ticker']}); return
        if not self.strat.still_good(intent, q):
            jlog({'kind': 'ABORT_EV_AT_TOUCH', 'ticker': intent['ticker']}); return
        if not self.risk_ok(intent, q):
            return
        self.orders[cid] = jlog({'kind': 'ORDER', 'client_id': cid, 'ticker': intent['ticker'],
                                 'side': intent['side'], 'price': intent['price'],
                                 'count': intent['count'], 'status': 'INTENT'})
        try:
            r = self.v.place_limit(cid, intent['ticker'], intent['side'], intent['price'], intent['count'])
        except Exception as e:
            r = None
            jlog({'kind': 'ORDER_ERROR', 'client_id': cid, 'err': str(e)[:200]})
        # R3: the attempt consumes rate/count budget regardless of outcome (an ambiguous POST may have landed)
        self.daily['order_times'].append(time.time())
        self.daily['order_count'] += 1
        jlog({'kind': 'DAILY', 'date': self.daily['date'], 'realized_loss_usd': self.daily['realized_loss_usd'],
              'order_count': self.daily['order_count']})
        if r is None or not r.get('ok'):
            self._set_order(cid, 'UNKNOWN')
            self.reconcile_order(cid)
            return
        self._set_order(cid, 'ACKED')

    def _set_order(self, cid, status):
        self.orders[cid]['status'] = status
        jlog({'kind': 'ORDER_STATE', 'client_id': cid, 'status': status})

    # ---- reconcile (I3, R2)
    def reconcile_order(self, cid):
        nf_streak = 0
        for i in range(RECONCILE_TRIES):
            try:
                r = self.v.order_status(cid)
            except Exception:
                r = None
            st = (r or {}).get('status')
            if st in ('ACKED', 'FILLED', 'CANCELED', 'EXPIRED'):
                self._set_order(cid, st)
                if st == 'FILLED': self._record_fill(cid)
                return True
            if st == 'NOT_FOUND':
                nf_streak += 1
                if nf_streak >= RECONCILE_TRIES:
                    # R2: NOT_FOUND resolves CANCELED only after a full streak AND absence from open orders
                    try:
                        vo = self.v.open_orders()
                    except Exception:
                        vo = None
                    if vo is not None and cid not in {o.get('client_id') for o in vo}:
                        self._set_order(cid, 'CANCELED')
                        return True
                    break
            else:
                nf_streak = 0
            time.sleep(RETRY_WAIT_S)
        self.kill('order %s unresolvable after %d reconcile tries (I3/R2)' % (cid, RECONCILE_TRIES))
        return False

    def _record_fill(self, cid):
        o = self.orders[cid]
        p = self.positions.get(o['ticker'])
        if p is None:
            self.positions[o['ticker']] = jlog({'kind': 'POSITION', 'ticker': o['ticker'], 'side': o['side'],
                                                'count': o['count'], 'entry': o['price'],
                                                'close_attempts': 0, 'status': 'OPEN'})
        elif p.get('side') == o['side']:
            p['count'] += o['count']
            jlog({'kind': 'POSITION_STATE', 'ticker': o['ticker'], 'count': p['count'], 'status': 'OPEN'})
        else:
            self.kill('fill side %s conflicts with open %s position on %s; manual reconcile (fail closed)'
                      % (o['side'], p.get('side'), o['ticker']))

    # ---- fills + settlement (R5, R6)
    def poll(self):
        for cid, o in list(self.orders.items()):
            if o['status'] in ('ACKED', 'PLACED', 'UNKNOWN'):
                try:
                    r = self.v.order_status(cid)
                    self.poll_fails[cid] = 0
                except Exception:
                    self.poll_fails[cid] = self.poll_fails.get(cid, 0) + 1
                    if self.poll_fails[cid] >= POLL_FAIL_BUDGET:
                        self.kill('order %s unreadable %d consecutive polls (R5)' % (cid, POLL_FAIL_BUDGET))
                    continue
                st = (r or {}).get('status')
                if st == 'FILLED' and o['status'] != 'FILLED':
                    self._set_order(cid, 'FILLED'); self._record_fill(cid)
                elif st in ('CANCELED', 'EXPIRED'):
                    self._set_order(cid, st)
        for tk, p in list(self.positions.items()):
            q = self.v.quotes(tk)
            if q and q.get('result') in ('yes', 'no'):
                won = (q['result'] == p['side'])
                pnl = (1 - p['entry']) * p['count'] if won else (-p['entry'] * p['count'])
                pnl -= fee(p['entry']) * p['count']
                if pnl < 0: self.daily['realized_loss_usd'] += -pnl
                jlog({'kind': 'POSITION_STATE', 'ticker': tk, 'status': 'SETTLED', 'won': won,
                      'pnl_usd': round(pnl, 4)})
                self.positions.pop(tk, None)
                if self.daily['realized_loss_usd'] >= self.lim['max_daily_loss_usd']:
                    self.kill('daily loss limit hit on settlement (I5)')

    # ---- close (I4, R6)
    def close_position(self, tk, why):
        p = self.positions.get(tk)
        if not p: return True
        jlog({'kind': 'POSITION_STATE', 'ticker': tk, 'status': 'CLOSING', 'why': why})
        try:
            r = self.v.close_position(tk, price_bound=0.01)
        except Exception as e:
            r = {'ok': False, 'why': str(e)[:200]}
        if r.get('ok'):
            exit_p = r.get('exit_price')
            pnl = None
            if isinstance(exit_p, (int, float)):
                pnl = (exit_p - float(p.get('entry', 0))) * float(p.get('count', 0)) - fee(exit_p) * float(p.get('count', 0))
                if pnl < 0: self.daily['realized_loss_usd'] += -pnl   # R6: closes are not free
            jlog({'kind': 'POSITION_STATE', 'ticker': tk, 'status': 'CLOSED', 'exit_price': exit_p,
                  'pnl_usd': (round(pnl, 4) if pnl is not None else None)})
            self.positions.pop(tk, None)
            return True
        p['close_attempts'] = p.get('close_attempts', 0) + 1
        jlog({'kind': 'POSITION_STATE', 'ticker': tk, 'status': 'OPEN',
              'close_attempts': p['close_attempts'], 'close_fail': r.get('why')})
        if p['close_attempts'] >= CLOSE_ATTEMPT_MAX and not self.killed:
            self.kill('close failed %d times on %s (I4)' % (p['close_attempts'], tk))
        return False

    # ---- kill switch (I7, R1)
    def kill(self, why):
        if self.killed: return
        self.killed = True
        jlog({'kind': 'KILL', 'why': why})
        problems = []
        for cid, o in list(self.orders.items()):
            if o['status'] in NON_TERMINAL:    # R1: INTENT included
                try:
                    self.v.cancel(cid)
                except Exception as e:
                    problems.append('cancel(%s) raised %s' % (cid, str(e)[:60]))
                try:
                    r = self.v.order_status(cid)
                    st = (r or {}).get('status')
                    if st in ('ACKED', 'FILLED', 'CANCELED', 'EXPIRED', 'NOT_FOUND'):
                        if st == 'FILLED':
                            self._set_order(cid, 'FILLED'); self._record_fill(cid)
                        elif st in ('CANCELED', 'EXPIRED', 'NOT_FOUND'):
                            self._set_order(cid, 'CANCELED' if st == 'NOT_FOUND' else st)
                        else:
                            problems.append('order %s still %s after cancel' % (cid, st))
                    else:
                        problems.append('order %s unverifiable after cancel' % cid)
                except Exception as e:
                    problems.append('verify(%s) raised %s' % (cid, str(e)[:60]))
        for tk in list(self.positions.keys()):
            if not self.close_position(tk, 'kill switch'):
                problems.append('close failed %s' % tk)
        flat = False
        for _ in range(KILL_VERIFY_TRIES):     # R1: verify BOTH books at the venue, bounded retries
            try:
                vo = self.v.open_orders()
                vp = self.v.open_positions()
            except Exception:
                vo = vp = None
            if vo == [] and vp == {}:
                flat = True
                break
            time.sleep(RETRY_WAIT_S)
        if problems or not flat:
            jlog({'kind': 'KILL_NOT_FLAT', 'problems': problems[:20],
                  'venue_orders': (len(vo) if vo is not None else 'UNREADABLE'),
                  'venue_positions': (list(vp.keys()) if vp else ([] if vp == {} else 'UNREADABLE'))})
            raise Halt(HALT_KILLED, 'kill could NOT verify flat (orders+positions); problems=%s; MANUAL '
                                    'INTERVENTION REQUIRED (I7/R1)' % (problems[:5] or 'venue not flat'))
        jlog({'kind': 'KILL_FLAT_VERIFIED', 'books_checked': 'orders+positions'})
        raise Halt(HALT_KILLED, 'killed: %s (flat verified on both books)' % why)

    # ---- main loop
    def run(self, ticks=None):
        self.boot()
        n = 0
        while not self.killed and (ticks is None or n < ticks):
            n += 1
            try:
                self.poll()
                for intent in (self.strat.generate(self.v) or []):
                    self.submit(intent)
            except Halt:
                raise
            except Exception as e:
                jlog({'kind': 'TICK_ERROR', 'err': str(e)[:300]})
                self.kill('unhandled tick error: %s (fail closed)' % str(e)[:120])
            time.sleep(TICK_S)


def main():
    limits = load_limits()
    venue = resolve_mode(sys.argv, limits)
    from strategy_exerciser import ExerciserStrategy
    if venue.name != 'paper':
        raise Halt(HALT_LIMITS, 'exerciser is paper-only; refusing at boot (I10)')
    ex = Executor(venue, limits, ExerciserStrategy())

    def on_term(signum, frame):
        ex.kill('SIGTERM')
    signal.signal(signal.SIGTERM, on_term)
    ex.run()


if __name__ == '__main__':
    main()
