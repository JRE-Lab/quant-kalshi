#!/usr/bin/env python3
"""Each test causes one kind of failure and checks that the executor stops or keeps its state.
Run: python3 test_executor.py"""
import json, os, sys, time, tempfile, shutil, traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import executor as X

X.RETRY_WAIT_S = 0.01   # same retries, shorter waits


class MockVenue:
    """Scriptable venue for fault injection."""
    name = 'paper'

    def __init__(self):
        self.placed = []
        self.fail_place = False
        self.status_script = {}          # client_id -> status to report (or 'RAISE')
        self.positions_view = {}
        self.orders_view = []
        self.positions_unreadable = False
        self.close_fails = 0
        self.quotes_view = {'yes_ask': 0.50, 'no_ask': 0.52, 'yes_bid': 0.48, 'no_bid': 0.50,
                            'close_time': '2099-01-01T00:00:00Z', 'result': None}

    def quotes(self, tk):
        q = dict(self.quotes_view); q['fetched_at'] = time.time(); return q

    def open_orders(self):
        return self.orders_view

    def open_positions(self):
        if self.positions_unreadable: return None
        return dict(self.positions_view)

    def place_limit(self, cid, tk, side, price, count):
        self.placed.append(cid)
        if self.fail_place: raise RuntimeError('venue 500')
        return {'ok': True, 'status': 'ACKED'}

    def order_status(self, cid):
        s = self.status_script.get(cid, 'ACKED')
        if s == 'RAISE': raise RuntimeError('venue timeout')
        return {'ok': True, 'status': s}

    def cancel(self, cid):
        return {'ok': True}

    def close_position(self, tk, price_bound):
        if self.close_fails > 0:
            self.close_fails -= 1
            return {'ok': False, 'why': 'scripted close failure'}
        self.positions_view.pop(tk, None)
        return {'ok': True, 'exit_price': 0.50}


TMP = tempfile.mkdtemp(prefix='exv1test_')
PASS, FAIL = 0, 0


def fresh(limits=None):
    """New journal/limits in tmp; returns (executor, venue)."""
    X.JOURNAL = os.path.join(TMP, 'j_%d.jsonl' % time.time_ns())
    X.LIMITS_FILE = os.path.join(TMP, 'limits_%d.json' % time.time_ns())
    lim = limits if limits is not None else {'max_open_contracts': 10, 'max_order_count': 100,
                                             'max_daily_loss_usd': 50, 'max_orders_per_hour': 60,
                                             'series_whitelist': ['KXBTCD', 'KXBTC15M']}
    json.dump(lim, open(X.LIMITS_FILE, 'w'))
    v = MockVenue()

    class S:
        name = 'test'
        def generate(self, venue): return []
        def still_good(self, intent, q): return True
    return X.Executor(v, X.load_limits(), S()), v


def check(name, fn):
    global PASS, FAIL
    try:
        fn()
        PASS += 1
        print('PASS  %s' % name)
    except AssertionError as e:
        FAIL += 1
        print('FAIL  %s: %s' % (name, e))
    except Exception as e:
        FAIL += 1
        print('FAIL  %s: unexpected %r' % (name, e))
        traceback.print_exc()


def expect_halt(fn, code):
    try:
        fn()
    except SystemExit as e:
        assert e.code == code, 'halt code %r != %r' % (e.code, code)
        return
    raise AssertionError('expected Halt(%d), none raised' % code)


def intent(tk='KXBTCD-TEST-T1', side='yes', price=0.50, count=1, window='w1'):
    return {'ticker': tk, 'side': side, 'price': price, 'count': count, 'window': window}


# T5: limits fail-closed -------------------------------------------------------
def t5_missing():
    X.JOURNAL = os.path.join(TMP, 'j5.jsonl')
    X.LIMITS_FILE = os.path.join(TMP, 'nonexistent.json')
    expect_halt(lambda: X.load_limits(), X.HALT_LIMITS)


def t5_zero():
    X.JOURNAL = os.path.join(TMP, 'j5b.jsonl')
    X.LIMITS_FILE = os.path.join(TMP, 'limits_zero.json')
    json.dump({'max_open_contracts': 10, 'max_order_count': 100, 'max_daily_loss_usd': 0,
               'max_orders_per_hour': 60, 'series_whitelist': ['KXBTCD']}, open(X.LIMITS_FILE, 'w'))
    expect_halt(lambda: X.load_limits(), X.HALT_LIMITS)


# T1: boot reconcile or halt ---------------------------------------------------
def t1_phantom_position():
    ex, v = fresh()
    X.jlog({'kind': 'POSITION', 'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
            'close_attempts': 0, 'status': 'OPEN'})
    v.positions_view = {}                      # venue says flat, journal says position
    expect_halt(lambda: ex.boot(), X.HALT_RECONCILE)


def t1_unreadable_not_flat():
    ex, v = fresh()
    v.positions_unreadable = True              # unreadable must not look like empty
    expect_halt(lambda: ex.boot(), X.HALT_RECONCILE)


# T3: error = UNKNOWN, never fill ---------------------------------------------
def t3_error_never_fill():
    ex, v = fresh()
    ex.boot()
    v.fail_place = True
    v.status_script = {}                       # status replies ACKED on reconcile -> resolves, no fill
    ex.submit(intent())
    cid = list(ex.orders)[0]
    assert ex.orders[cid]['status'] == 'ACKED', 'reconcile should resolve to venue truth'
    assert ex.positions == {}, 'an errored POST must never create a position (error-as-fill)'


def t3_unresolvable_kills():
    ex, v = fresh()
    ex.boot()
    v.fail_place = True
    expect_halt(lambda: (v.status_script.update({h: 'RAISE' for h in ['*']}),
                         setattr(v, 'order_status', lambda cid: (_ for _ in ()).throw(RuntimeError('down'))),
                         ex.submit(intent()))[-1], X.HALT_KILLED)


# T4: failed close keeps state -------------------------------------------------
def t4_close_keeps_state():
    ex, v = fresh()
    ex.boot()
    ex.positions['KXBTCD-X-T1'] = {'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
                                   'close_attempts': 0, 'status': 'OPEN'}
    v.positions_view = {'KXBTCD-X-T1': {'side': 'yes', 'count': 1}}
    v.close_fails = 1
    ok = ex.close_position('KXBTCD-X-T1', 'test')
    assert not ok and 'KXBTCD-X-T1' in ex.positions, 'failed close must KEEP the position'
    assert ex.positions['KXBTCD-X-T1']['close_attempts'] == 1


def t4_close_fail_escalates():
    ex, v = fresh()
    ex.boot()
    ex.positions['KXBTCD-X-T1'] = {'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
                                   'close_attempts': 0, 'status': 'OPEN'}
    v.positions_view = {'KXBTCD-X-T1': {'side': 'yes', 'count': 1}}
    v.close_fails = 99
    def run():
        for _ in range(X.CLOSE_ATTEMPT_MAX + 1):
            ex.close_position('KXBTCD-X-T1', 'test')
    expect_halt(run, X.HALT_KILLED)


# T7: kill flattens or halts loudly -------------------------------------------
def t7_kill_flattens():
    ex, v = fresh()
    ex.boot()
    ex.positions['KXBTCD-X-T1'] = {'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
                                   'close_attempts': 0, 'status': 'OPEN'}
    v.positions_view = {'KXBTCD-X-T1': {'side': 'yes', 'count': 1}}
    expect_halt(lambda: ex.kill('test'), X.HALT_KILLED)
    rows = [r for r in X.read_journal() if r.get('kind') == 'KILL_FLAT_VERIFIED']
    assert rows, 'kill must verify flat via venue read'


def t7_kill_not_flat_is_loud():
    ex, v = fresh()
    ex.boot()
    ex.positions['KXBTCD-X-T1'] = {'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
                                   'close_attempts': 0, 'status': 'OPEN'}
    v.positions_view = {'KXBTCD-X-T1': {'side': 'yes', 'count': 1}}
    v.close_fails = 99
    expect_halt(lambda: ex.kill('test'), X.HALT_KILLED)
    rows = [r for r in X.read_journal() if r.get('kind') == 'KILL_NOT_FLAT']
    assert rows, 'unflattenable kill must journal KILL_NOT_FLAT'


# T8: staleness + cutoff -------------------------------------------------------
def t8_cutoff_blocks():
    ex, v = fresh()
    ex.boot()
    import datetime
    soon = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=60)).isoformat()
    v.quotes_view['close_time'] = soon         # inside the 120s cutoff
    ex.submit(intent())
    assert v.placed == [], 'must not submit inside the order-acceptance cutoff'


def t8_unknown_close_blocks():
    ex, v = fresh()
    ex.boot()
    v.quotes_view['close_time'] = None
    ex.submit(intent())
    assert v.placed == [], 'unknowable cutoff must block (fail closed)'


# T9: idempotency --------------------------------------------------------------
def t9_idempotent():
    ex, v = fresh()
    ex.boot()
    ex.submit(intent())
    ex.submit(intent())
    assert len(v.placed) == 1, 'duplicate intent must POST once, got %d' % len(v.placed)


# T6: intent journaled before the call -----------------------------------------
def t6_intent_first():
    ex, v = fresh()
    ex.boot()
    seen = {}
    orig = v.place_limit
    def spy(cid, tk, side, price, count):
        rows = [r for r in X.read_journal() if r.get('kind') == 'ORDER' and r.get('client_id') == cid]
        seen['journaled_before_call'] = bool(rows)
        return orig(cid, tk, side, price, count)
    v.place_limit = spy
    ex.submit(intent())
    assert seen.get('journaled_before_call'), 'ORDER row must hit the journal BEFORE the network call'


# R-series: tests for faults found in review -----------------------------------
def r1_kill_checks_orders_book():
    """A resting ACKED order that the venue still lists must FAIL flat verification."""
    ex, v = fresh()
    ex.boot()
    ex.orders['aaaa'] = {'client_id': 'aaaa', 'ticker': 'KXBTCD-X-T1', 'side': 'yes',
                         'price': 0.5, 'count': 1, 'status': 'ACKED'}
    v.status_script = {'aaaa': 'ACKED'}             # cancel "succeeds" but order stays ACKED
    v.orders_view = [{'client_id': 'aaaa'}]         # venue still lists it
    expect_halt(lambda: ex.kill('test'), X.HALT_KILLED)
    rows = [r for r in X.read_journal() if r.get('kind') == 'KILL_NOT_FLAT']
    assert rows, 'kill must go loud when the venue ORDER book is not flat'
    assert not [r for r in X.read_journal() if r.get('kind') == 'KILL_FLAT_VERIFIED'], \
        'must NOT claim flat with a live resting order'


def r1_kill_includes_intent():
    """An order stuck in INTENT (SIGTERM mid-POST) must be cancel-attempted by kill."""
    ex, v = fresh()
    ex.boot()
    ex.orders['bbbb'] = {'client_id': 'bbbb', 'ticker': 'KXBTCD-X-T1', 'side': 'yes',
                         'price': 0.5, 'count': 1, 'status': 'INTENT'}
    v.status_script = {'bbbb': 'NOT_FOUND'}         # the POST never landed
    expect_halt(lambda: ex.kill('test'), X.HALT_KILLED)
    assert ex.orders['bbbb']['status'] == 'CANCELED', 'INTENT order must be resolved during kill'
    assert [r for r in X.read_journal() if r.get('kind') == 'KILL_FLAT_VERIFIED']


def r2_notfound_not_terminal():
    """Ambiguous POST + transient NOT_FOUND then FILLED: must track the fill, never silent-cancel."""
    ex, v = fresh()
    ex.boot()
    v.fail_place = True
    seq = ['NOT_FOUND', 'NOT_FOUND', 'FILLED']
    def seq_status(cid):
        return {'ok': True, 'status': seq.pop(0) if seq else 'FILLED'}
    v.order_status = seq_status
    ex.submit(intent())
    cid = list(ex.orders)[0]
    assert ex.orders[cid]['status'] == 'FILLED', 'late-indexed order must resolve to its true state'
    assert 'KXBTCD-TEST-T1' in ex.positions, 'the fill must create a tracked position'


def r3_resting_counts_toward_exposure():
    ex, v = fresh(limits={'max_open_contracts': 1, 'max_order_count': 100, 'max_daily_loss_usd': 50,
                          'max_orders_per_hour': 60, 'series_whitelist': ['KXBTCD']})
    ex.boot()
    ex.submit(intent(tk='KXBTCD-TEST-T1', window='w1'))
    ex.submit(intent(tk='KXBTCD-TEST-T2', window='w2'))
    assert len(v.placed) == 1, 'a resting unfilled order must count against max_open_contracts'


def r3_invalid_intents_rejected():
    ex, v = fresh()
    ex.boot()
    ex.submit(intent(price=float('nan')))
    ex.submit({'ticker': 'KXBTCD-T', 'side': 'yes', 'price': 0.5, 'count': 0, 'window': 'w'})
    ex.submit({'ticker': 'KXBTCD-T', 'side': 'yes', 'price': 0.5, 'count': 1, 'window': ''})
    ex.submit({'ticker': 'KXBTCD-T', 'side': 'yes', 'price': 0.5, 'count': 1.5, 'window': 'w'})
    assert v.placed == [], 'NaN price / zero count / empty window / float count must all be rejected'


def r4_boot_rebuilds_daily_loss():
    ex, v = fresh()
    X.jlog({'kind': 'POSITION', 'ticker': 'KXBTCD-OLD-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
            'close_attempts': 0, 'status': 'OPEN'})
    X.jlog({'kind': 'POSITION_STATE', 'ticker': 'KXBTCD-OLD-T1', 'status': 'SETTLED', 'won': False,
            'pnl_usd': -10.0})
    ex.boot()
    assert abs(ex.daily['realized_loss_usd'] - 10.0) < 1e-9, \
        'boot must rebuild daily loss from SETTLED rows, got %r' % ex.daily['realized_loss_usd']


def r6_close_loss_counts():
    ex, v = fresh()
    ex.boot()
    ex.positions['KXBTCD-X-T1'] = {'ticker': 'KXBTCD-X-T1', 'side': 'yes', 'count': 1, 'entry': 0.5,
                                   'close_attempts': 0, 'status': 'OPEN'}
    v.positions_view = {'KXBTCD-X-T1': {'side': 'yes', 'count': 1}}
    v.quotes_view['yes_bid'] = 0.30
    def close_ok(tk, price_bound):
        v.positions_view.pop(tk, None)
        return {'ok': True, 'exit_price': 0.30}
    v.close_position = close_ok
    ex.close_position('KXBTCD-X-T1', 'test')
    assert ex.daily['realized_loss_usd'] > 0.19, 'a losing close must hit the daily loss counter'


def r7_key_must_be_readable_file():
    X.JOURNAL = os.path.join(TMP, 'j_r7.jsonl')
    X.ARM_FILE = os.path.join(TMP, 'ARM_LIVE_TODAY_r7')
    import datetime as dt
    open(X.ARM_FILE, 'w').write(dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d'))
    os.environ['EXEC_V1_KEY_PATH'] = TMP            # a DIRECTORY, not a key file
    v = X.resolve_mode(['--live'], {'live_enabled': True})
    os.environ.pop('EXEC_V1_KEY_PATH', None)
    assert v.name == 'paper', 'a directory key path must not arm live'


# T12: live arming needs all four switches -------------------------------------
def t12_arming():
    X.JOURNAL = os.path.join(TMP, 'j12.jsonl')
    X.ARM_FILE = os.path.join(TMP, 'ARM_LIVE_TODAY')
    lim = {'live_enabled': True}
    os.environ.pop('EXEC_V1_KEY_PATH', None)
    v = X.resolve_mode(['--live'], lim)        # missing key + arm file -> paper
    assert v.name == 'paper', 'live without all four switches must fall to paper'


def t5_daily_loss_kills():
    ex, v = fresh()
    ex.boot()
    ex.daily['realized_loss_usd'] = 51.0
    expect_halt(lambda: ex.risk_ok(intent(), v.quotes('x')), X.HALT_KILLED)


# LV: LiveVenue adapter (network-free; generated key + stubbed reads) ----------
def _make_key_file():
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives import serialization
    pk = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = pk.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                           serialization.NoEncryption()).decode()
    p = os.path.join(TMP, 'kalshi_key_%d.json' % time.time_ns())
    json.dump({'key_id': 'test-key-id', 'private_key_pem': pem}, open(p, 'w'))
    return p


def lv_sign_and_status_map():
    lv = X.LiveVenue(_make_key_file())
    assert lv.name == 'live'
    s = lv._sign('123', 'GET', '/trade-api/v2/portfolio/balance')
    assert isinstance(s, str) and len(s) > 40, 'sign must return a base64 signature'
    lv._get = lambda path, params=None: {'orders': [
        {'client_order_id': 'cidF', 'order_id': 'o1', 'status': 'executed', 'remaining_count_fp': '0.00'},
        {'client_order_id': 'cidR', 'order_id': 'o2', 'status': 'resting', 'remaining_count_fp': '1.00'},
        {'client_order_id': 'cidFP', 'order_id': 'o4', 'status': 'resting', 'remaining_count_fp': '0.00'},
        {'client_order_id': 'cidC', 'order_id': 'o3', 'status': 'canceled'}]}
    assert lv.order_status('cidF')['status'] == 'FILLED', 'executed = FILLED'
    assert lv.order_status('cidR')['status'] == 'ACKED', 'resting w/ remaining 1 = ACKED'
    assert lv.order_status('cidFP')['status'] == 'FILLED', 'resting w/ remaining_count_fp 0 = FILLED'
    assert lv.order_status('cidC')['status'] == 'CANCELED'
    assert lv.order_status('cidMISSING')['status'] == 'NOT_FOUND'
    # unknown status must RAISE (fail closed), not silently default to ACKED
    lv._get = lambda path, params=None: {'orders': [{'client_order_id': 'cidW', 'order_id': 'o9', 'status': 'rejected_new'}]}
    raised = False
    try:
        lv.order_status('cidW')
    except ValueError:
        raised = True
    assert raised, 'unknown Kalshi status must raise, not default to ACKED'


def lv_count_and_price_guards():
    lv = X.LiveVenue(_make_key_file())
    expect_halt(lambda: lv.place_limit('c', 'KXBTC15M-T', 'yes', 0.70, 2), X.HALT_LIMITS)   # count!=1
    expect_halt(lambda: lv.place_limit('c', 'KXBTC15M-T', 'yes', 0.0, 1), X.HALT_LIMITS)     # price<1c


def lv_unreadable_not_flat():
    lv = X.LiveVenue(_make_key_file())
    def raising(path, params=None): raise RuntimeError('500')
    lv._get = raising
    assert lv.open_orders() is None, 'unreadable open_orders must be None (I2: not a false flat)'
    assert lv.open_positions() is None, 'unreadable open_positions must be None (I2)'
    raised = False
    try:
        lv.order_status('x')
    except Exception:
        raised = True
    assert raised, 'order_status must raise (transient) when orders unreadable, not fabricate NOT_FOUND'
    # close_position when positions unreadable MUST NOT fabricate a flat (I2)
    cr = lv.close_position('KXBTC15M-T', 0.01)
    assert cr.get('ok') is False and not cr.get('already_flat'), 'unreadable positions != already_flat (I2)'


def lv_positions_shape():
    lv = X.LiveVenue(_make_key_file())
    lv._get = lambda path, params=None: {'market_positions': [
        {'ticker': 'KXBTC15M-A', 'position': 3}, {'ticker': 'KXBTC15M-B', 'position': -2},
        {'ticker': 'KXBTC15M-C', 'position': 0},                       # flat -> omitted
        {'ticker': 'KXBTC15M-D', 'yes_count': 5}]}                     # older field names
    assert lv.open_positions() == {'KXBTC15M-A': {'side': 'yes', 'count': 3},
                                   'KXBTC15M-B': {'side': 'no', 'count': 2},
                                   'KXBTC15M-D': {'side': 'yes', 'count': 5}}, 'position sign and older field names'
    # schema surprise (orders/positions not a list) -> None (unreadable, NOT a false flat)
    lv._get = lambda path, params=None: {'market_positions': None}
    assert lv.open_positions() is None, 'null market_positions must read as unreadable (I2)'


def r9_side_flip_rejected_not_killed():
    """An OPPOSITE-side intent on a market with a non-terminal order or
    open position must be quietly REJECTED (REJECT_DUP_MARKET), never reach the fill-conflict kill."""
    ex, v = fresh()
    ex.boot()
    ex.submit(intent(tk='KXBTC15M-DUP-T1', side='yes', price=0.60))
    assert len(v.placed) == 1, 'first intent must post'
    ex.submit(intent(tk='KXBTC15M-DUP-T1', side='no', price=0.42, window='w2'))   # side-flip, new window
    assert len(v.placed) == 1, 'opposite-side intent on an open-order market must NOT post'
    assert not ex.killed, 'side-flip must be a quiet reject, not a kill'
    # and with an open POSITION (order gone) the guard must still hold
    ex2, v2 = fresh()
    ex2.boot()
    ex2.positions['KXBTC15M-DUP-T2'] = {'ticker': 'KXBTC15M-DUP-T2', 'side': 'no', 'count': 1,
                                        'entry': 0.5, 'close_attempts': 0, 'status': 'OPEN'}
    ex2.submit(intent(tk='KXBTC15M-DUP-T2', side='yes', price=0.60))
    assert v2.placed == [], 'intent on a positioned market must be rejected'
    assert not ex2.killed


def lv_arms_only_when_fully_switched():
    import datetime as dt
    kp = _make_key_file()
    X.ARM_FILE = os.path.join(TMP, 'ARM_LIVE_TODAY_lv')
    open(X.ARM_FILE, 'w').write(dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d'))
    os.environ['EXEC_V1_KEY_PATH'] = kp
    v = X.resolve_mode(['--live'], {'live_enabled': True})
    assert v.name == 'live', 'all four switches + a real key MUST arm LiveVenue, got %s' % v.name
    os.remove(X.ARM_FILE)                                   # drop one switch
    v2 = X.resolve_mode(['--live'], {'live_enabled': True})
    os.environ.pop('EXEC_V1_KEY_PATH', None)
    assert v2.name == 'paper', 'dropping the arm file must fall back to paper'


def main():
    for name, fn in [('T5 limits missing -> refuse boot', t5_missing),
                     ('T5 zero loss cap -> refuse boot', t5_zero),
                     ('T5 daily loss breach -> kill (flatten), not block-new', t5_daily_loss_kills),
                     ('T1 journal/venue mismatch -> HALT', t1_phantom_position),
                     ('T1 unreadable positions != flat -> HALT', t1_unreadable_not_flat),
                     ('T3 errored POST never records a fill', t3_error_never_fill),
                     ('T3 unresolvable UNKNOWN -> kill', t3_unresolvable_kills),
                     ('T4 failed close keeps position', t4_close_keeps_state),
                     ('T4 repeated close failure -> kill', t4_close_fail_escalates),
                     ('T7 kill flattens + verifies flat', t7_kill_flattens),
                     ('T7 kill that cannot flatten is loud', t7_kill_not_flat_is_loud),
                     ('T8 order-acceptance cutoff blocks', t8_cutoff_blocks),
                     ('T8 unknown close time blocks', t8_unknown_close_blocks),
                     ('T9 duplicate intent posts once', t9_idempotent),
                     ('T6 intent journaled before network call', t6_intent_first),
                     ('T12 live arming needs all 4 switches', t12_arming),
                     ('R1 kill checks the ORDERS book too', r1_kill_checks_orders_book),
                     ('R1 kill cancels INTENT-status orders', r1_kill_includes_intent),
                     ('R2 NOT_FOUND is not terminal after ambiguous POST', r2_notfound_not_terminal),
                     ('R3 resting orders count toward exposure', r3_resting_counts_toward_exposure),
                     ('R3 invalid intents rejected', r3_invalid_intents_rejected),
                     ('R4 boot rebuilds daily loss from journal', r4_boot_rebuilds_daily_loss),
                     ('R6 losing close hits the loss counter', r6_close_loss_counts),
                     ('R7 key must be a readable file', r7_key_must_be_readable_file),
                     ('R9 side-flip on same market = reject, not kill', r9_side_flip_rejected_not_killed),
                     ('LV sign + Kalshi status mapping', lv_sign_and_status_map),
                     ('LV place_limit count==1 + price guards', lv_count_and_price_guards),
                     ('LV unreadable books != flat (I2)', lv_unreadable_not_flat),
                     ('LV position sign mapping (+yes/-no)', lv_positions_shape),
                     ('LV arms ONLY with all four switches + real key', lv_arms_only_when_fully_switched)]:
        check(name, fn)
    print('\n%d passed, %d failed' % (PASS, FAIL))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if FAIL else 0)


if __name__ == '__main__':
    main()
