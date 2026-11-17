from collections import Counter
from datetime import datetime, timedelta
import hashlib
import json
from pathlib import Path
import unittest
from unittest.mock import patch
import generate as g

class SeedTests(unittest.TestCase):
    def test_sha256_vectors(self):
        payload=b'[20261115,"monthly_order_count","EC-001|202601"]'
        expected='bdffd28f163ad1fa45d7ed3aa2ec3576df7349e1ab1956d51bebbb9227a24f17'
        self.assertEqual(hashlib.sha256(payload).hexdigest(),expected)
        self.assertEqual(g.stream_seed('monthly_order_count','EC-001|202601'),int(expected,16))
        self.assertEqual(g.stream('monthly_order_count','EC-001|202601').random(),.1183536187779548)
        self.assertEqual(g.stream_seed('customer_frequency','EC-001'),int('cbeacc30095c04dfdfe936bc3663be5c709983039dd83a63308586f60924e5db',16))
        self.assertNotEqual(g.stream_seed('monthly_order_count','EC-001|202601'),g.stream_seed('monthly_order_count','EC-001|2026-01'))

    def test_profiles_exact_margins_and_stable_identity(self):
        profiles=g.profiles()
        self.assertEqual(len(profiles),200)
        self.assertEqual(Counter(p['activity'] for p in profiles),dict(g.ACTIVITIES))
        self.assertEqual(Counter(p['category'] for p in profiles),dict(zip(g.CATEGORIES,g.CATEGORY_COUNTS)))
        self.assertEqual(Counter(p['region_code'] for p in profiles),{c:n for c,_,n in g.REGIONS})
        self.assertEqual(profiles[0]['code'],'EC-001')
        self.assertEqual(profiles[-1]['code'],'SW-025')
        self.assertEqual(profiles[0]['frequency'],.8838492934443385)
        self.assertTrue(all(.8<=p['frequency']<=1.2 for p in profiles))
        rng=g.stream('customer_activity','global');[rng.random() for _ in range(30)]
        self.assertEqual(profiles,g.profiles())

    def test_product_config_matches_authoritative_markdown(self):
        document=Path(__file__).resolve().parents[2]/'docs/architecture/PRODUCT_DICTIONARY_V2.md'
        keys=['code','category','brand','series','name','price','sales_unit']
        rows=[]
        for line in document.read_text().splitlines():
            cells=[s.strip() for s in line.strip('|').split('|')]
            if len(cells)==7 and cells[0].startswith(('ELE-','OFF-','CON-','FUR-')):
                rows.append(dict(zip(keys,cells)))
        self.assertEqual(g.products(),rows)
        self.assertEqual(len(rows),50)

    def test_month_mass_normalization_and_partial_intersection(self):
        full=g.month_segments(2026,10)
        self.assertAlmostEqual(sum(s[2] for s in full),1)
        partial=g.month_segments(2026,11)
        # 10 weekdays / 21; 4 complete weekend days + Sunday through 20:00 / 9.
        # Sunday's excluded 20-24 mass: 2/4*.09 + 2/8*.015 = .04875.
        expected=.85*10/21+.15*(4+1-.04875)/9
        self.assertAlmostEqual(sum(s[2] for s in partial),expected)
        self.assertTrue(all(left+timedelta(seconds=seconds)<=g.AS_OF for left,seconds,_ in partial))
        for year,month in [(2024,11),(2024,12),(2025,2),(2026,2)]:
            self.assertAlmostEqual(sum(s[2] for s in g.month_segments(year,month)),1)
        self.assertEqual(g.month_segments(2026,12),[])

    def test_payment_delay_conditional_boundaries(self):
        self.assertEqual(g.delay_options(0),[(0,1,.5/3600)])
        for maximum in [0,1,3599,3600,21599,21600,86399,86400,172799,172800]:
            options=g.delay_options(maximum)
            self.assertEqual(options[0][0],0)
            self.assertEqual(options[-1][1],maximum+1)
            for i in range(25):
                delay=g.payment_delay(f'boundary-{maximum}-{i}',g.START+timedelta(seconds=maximum))
                self.assertLessEqual(delay,maximum);self.assertGreaterEqual(delay,0)
        # Select the final mass and final legal second, proving inclusion of 48h.
        class Last:
            def random(self): return .9999999999
            def randrange(self,a,b): return b-1
        with patch.object(g,'stream',return_value=Last()):
            self.assertEqual(g.payment_delay('x',g.START+timedelta(days=3)),172800)
            self.assertEqual(g.payment_delay('x',g.START),0)
        self.assertAlmostEqual(sum(w for _,_,w in g.delay_options(3600)),.5+.25/18000)

    def test_fixed_consumption_including_singleton_quantity(self):
        class Spy:
            def __init__(self): self.calls=[]
            def random(self): self.calls.append('random'); return .001
            def randrange(self,n): self.calls.append(('product',n));return 0
            def randint(self,a,b): self.calls.append(('quantity',a,b));return a
        rng=Spy()
        customer={'category':'ELECTRONICS','activity':'LOW'}
        with patch.object(g,'stream',return_value=rng): result=g.order_items('x',customer,g.products())
        self.assertEqual(len(result),1)
        self.assertEqual(rng.calls,['random','random',('product',16),'random',('quantity',1,1)])
        self.assertEqual(result[0]['line_cents'],529900)

    def test_knuth_known_sequence(self):
        class Fake:
            def __init__(self): self.values=iter([.8,.7,.1])
            def random(self): return next(self.values)
        self.assertEqual(g.poisson(Fake(),1),2)

    def test_small_generation_golden_and_money(self):
        a=g.generate(1);b=g.generate(1)
        self.assertEqual(a,b)
        self.assertEqual(len(a['orders']),110)
        self.assertEqual(sum(len(o['items']) for o in a['orders']),278)
        first=a['orders'][0]
        self.assertEqual(first['order_no'],'EC-001-202411-001')
        self.assertEqual(first['paid_at'],'2024-11-22T18:22:37+08:00')
        self.assertEqual(first['created_at'],'2024-11-22T17:34:23+08:00')
        self.assertEqual(first['paid_cents'],345400)
        for order in a['orders']:
            self.assertEqual(order['paid_cents'],sum(i['unit_cents']*i['quantity'] for i in order['items']))
            self.assertEqual(len(order['items']),len({i['product_code'] for i in order['items']}))

    def test_full_generation_reproducible_and_stream_isolation(self):
        a=g.generate();b=g.generate()
        self.assertEqual(json.dumps(a,separators=(',',':'),ensure_ascii=False),json.dumps(b,separators=(',',':'),ensure_ascii=False))
        original_stream=g.stream
        def shifted_items_stream(stage,key):
            rng=original_stream(stage,key)
            if stage=='order_items': rng.random()
            return rng
        with patch.object(g,'stream',side_effect=shifted_items_stream): changed=g.generate(1)
        baseline=g.generate(1)
        fields=['order_no','customer_code','region_code','status','created_at','paid_at']
        self.assertEqual([[o[f] for f in fields] for o in changed['orders']],
                         [[o[f] for f in fields] for o in baseline['orders']])
        self.assertNotEqual(changed['orders'][0]['items'],baseline['orders'][0]['items'])
        self.assertTrue(all(o['status']=='PAID' for o in a['orders']))

if __name__=='__main__': unittest.main()
