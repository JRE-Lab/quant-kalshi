#!/usr/bin/env python3
"""A mechanical test strategy: a 1 cent bid on a contract that is very unlikely to pay. It exists to exercise
the order path from quote to settlement, and runs on paper only."""
import time, datetime


class ExerciserStrategy:
    name = 'exerciser'

    def __init__(self):
        self._last = 0

    def generate(self, venue):
        if time.time() - self._last < 300:
            return []
        self._last = time.time()
        now = time.time()
        try:
            mkts = venue.list_open('KXBTCD')
        except Exception:
            return []
        for m in mkts:
            try:
                ya = float(m.get('yes_ask_dollars'))
                ct = datetime.datetime.fromisoformat(str(m.get('close_time')).replace('Z', '+00:00')).timestamp()
            except Exception:
                continue
            if 0 < ya <= 0.02 and ct - now > 900:   # deep OTM, comfortably outside the cutoff
                return [{'ticker': m['ticker'], 'side': 'yes', 'price': 0.01, 'count': 1,
                         'window': '%s|%d' % (m['ticker'], int(ct))}]
        return []

    def still_good(self, intent, q):
        return intent['price'] <= 0.01 + 1e-9
