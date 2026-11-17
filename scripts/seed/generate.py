"""M1.3 pure, deterministic generation. No database access or third party packages."""
import calendar
import hashlib
import json
import math
from pathlib import Path
import platform
import random
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

PYTHON_VERSION = '3.11.15'
SEED = 20261115
TZ = ZoneInfo('Asia/Shanghai')
START = datetime(2024, 11, 1, tzinfo=TZ)
AS_OF = datetime(2026, 11, 15, 20, tzinfo=TZ)
REGIONS = [('EC', '华东', 60), ('SC', '华南', 45), ('NC', '华北', 40), ('CC', '华中', 30), ('SW', '西南', 25)]
CATEGORIES = ['ELECTRONICS', 'OFFICE_SUPPLIES', 'CONSUMABLES', 'FURNITURE']
ACTIVITIES = [('HIGH', 40), ('MEDIUM', 100), ('LOW', 60)]
CATEGORY_COUNTS = [60, 70, 45, 25]
RATES = {'HIGH': 5, 'MEDIUM': 2, 'LOW': .5}
SEASON = [.9, .75, 1.1, 1, 1, 1, .95, .95, 1.05, .9, 1.1, 1.2]
QUANTITIES = {'ELECTRONICS': [(1, 1), (2, 3), (4, 5)], 'OFFICE_SUPPLIES': [(1, 5), (6, 15), (16, 30)], 'CONSUMABLES': [(1, 10), (11, 25), (26, 50)], 'FURNITURE': [(1, 1), (2, 3), (4, 5)]}
TIER_WEIGHTS = {'LOW': [.75, .2, .05], 'MEDIUM': [.6, .3, .1], 'HIGH': [.45, .4, .15]}
DELAYS = [(0, 3600, .5), (3600, 21600, .25), (21600, 86400, .2), (86400, 172801, .05)]
# Chronological within a day; the 22:00-06:00 mass is split by seconds.
SLOTS = [(0, 6, .15*.1*6/8), (6, 9, .15*.3), (9, 12, .85*.4), (12, 14, .85*.15), (14, 18, .85*.45), (18, 22, .15*.6), (22, 24, .15*.1*2/8)]


def stream_seed(stage, key):
    payload = json.dumps([SEED, stage, key], separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    return int.from_bytes(hashlib.sha256(payload).digest(), 'big')


def stream(stage, key):
    return random.Random(stream_seed(stage, key))


def choose(rng, weights):
    """Exactly one random() even when only one candidate has positive weight."""
    point = rng.random() * sum(weights)
    cumulative = 0.0
    for index, weight in enumerate(weights):
        cumulative += weight
        if point < cumulative:
            return index
    return len(weights)-1


def poisson(rng, rate):
    threshold = math.exp(-rate)
    product, count = 1.0, 0
    while product > threshold:
        product *= rng.random()
        count += 1
    return count - 1


def products():
    return json.loads(Path(__file__).with_name('products.json').read_text())


def profiles():
    activity = [label for label, count in ACTIVITIES for _ in range(count)]
    category = [label for label, count in zip(CATEGORIES, CATEGORY_COUNTS) for _ in range(count)]
    stream('customer_activity', 'global').shuffle(activity)
    stream('customer_category', 'global').shuffle(category)
    result = []
    for region, name, size in REGIONS:
        for seq in range(1, size+1):
            code = f'{region}-{seq:03d}'
            index = len(result)
            result.append(dict(code=code, name=f'{name}企业客户{seq:03d}', region_code=region,
                               activity=activity[index], category=category[index],
                               frequency=.8 + .4*stream('customer_frequency', code).random()))
    return result


def month_segments(year, month, end=AS_OF):
    """Return legal integer-second intervals with original full-month probability mass."""
    days = calendar.monthrange(year, month)[1]
    weekdays = sum(datetime(year, month, d).weekday() < 5 for d in range(1, days+1))
    result = []
    for day in range(1, days+1):
        date = datetime(year, month, day, tzinfo=TZ)
        day_weight = .85/weekdays if date.weekday() < 5 else .15/(days-weekdays)
        for lower, upper, weight in SLOTS:
            a, b = date+timedelta(hours=lower), date+timedelta(hours=upper)
            left, right = max(a, START), min(b, end)
            if left < right:
                seconds = int((right-left).total_seconds())
                mass = day_weight*weight*seconds/((upper-lower)*3600)
                result.append((left, seconds, mass))
    return result


def paid_time(order_no, segments):
    rng = stream('order_paid_time', order_no)
    left, seconds, _ = segments[choose(rng, [s[2] for s in segments])]
    return left + timedelta(seconds=rng.randrange(seconds))


def delay_options(maximum):
    result = []
    for lower, upper, weight in DELAYS:
        legal_upper = min(upper, maximum+1)
        if lower < legal_upper:
            result.append((lower, legal_upper, weight*(legal_upper-lower)/(upper-lower)))
    return result


def payment_delay(order_no, paid_at):
    options = delay_options(min(172800, int((paid_at-START).total_seconds())))
    rng = stream('payment_delay', order_no)
    lower, upper, _ = options[choose(rng, [o[2] for o in options])]
    return rng.randrange(lower, upper)


def order_items(order_no, customer, dictionary):
    rng = stream('order_items', order_no)
    count = 1 + choose(rng, [.2, .3, .25, .15, .1])
    selected, result = set(), []
    for line in range(1, count+1):
        pools = [[p for p in dictionary if p['category'] == category and p['code'] not in selected] for category in CATEGORIES]
        weights = [(0.6 if category == customer['category'] else .4/3) if pool else 0
                   for category, pool in zip(CATEGORIES, pools)]
        category_index = choose(rng, weights)
        pool = pools[category_index]
        product = pool[rng.randrange(len(pool))]
        selected.add(product['code'])
        tier = choose(rng, TIER_WEIGHTS[customer['activity']])
        lower, upper = QUANTITIES[product['category']][tier]
        # Always call randint, including singleton tiers. CPython getrandbits may retry.
        quantity = rng.randint(lower, upper)
        whole, fraction = product['price'].split('.')
        cents = int(whole)*100 + int(fraction)
        result.append(dict(line=line, product_code=product['code'], quantity=quantity,
                           unit_cents=cents, line_cents=cents*quantity))
    return result


def generate(customer_limit=None):
    dictionary, customers = products(), profiles()
    orders, expected = [], {a: 0.0 for a in RATES}
    months = []
    year, month = START.year, START.month
    while (year, month) <= (AS_OF.year, AS_OF.month):
        segments = month_segments(year, month)
        ratio = sum(s[2] for s in segments)
        months.append((year, month, segments, ratio))
        year, month = (year+1, 1) if month == 12 else (year, month+1)
    if customer_limit is not None:
        customers = customers[:customer_limit]
    for customer in customers:
        for year, month, segments, ratio in months:
            key = f"{customer['code']}|{year:04d}{month:02d}"
            rate = RATES[customer['activity']]*customer['frequency']*SEASON[month-1]*ratio
            expected[customer['activity']] += rate
            count = poisson(stream('monthly_order_count', key), rate)
            for seq in range(1, count+1):
                order_no = f"{customer['code']}-{year:04d}{month:02d}-{seq:03d}"
                paid = paid_time(order_no, segments)
                delay = payment_delay(order_no, paid)
                items = order_items(order_no, customer, dictionary)
                orders.append(dict(order_no=order_no, customer_code=customer['code'], region_code=customer['region_code'],
                                   status='PAID', created_at=(paid-timedelta(seconds=delay)).isoformat(), paid_at=paid.isoformat(),
                                   paid_cents=sum(i['line_cents'] for i in items), items=items))
    return dict(python=PYTHON_VERSION, seed=SEED, start=START.isoformat(), demo_as_of=AS_OF.isoformat(),
                regions=[dict(code=c, name=n) for c, n, _ in REGIONS], products=dictionary,
                customers=customers, expected_orders=expected,
                month_ratios={f'{y:04d}{m:02d}':r for y, m, _, r in months}, orders=orders)


if __name__ == '__main__':
    if platform.python_version() != PYTHON_VERSION:
        raise SystemExit(f'Requires CPython {PYTHON_VERSION}; got {platform.python_version()}')
    if platform.python_implementation() != 'CPython':
        raise SystemExit('Requires CPython')
    json.dump(profiles() if sys.argv[1:] == ['--profiles'] else generate(), sys.stdout, ensure_ascii=False, separators=(',', ':'))
