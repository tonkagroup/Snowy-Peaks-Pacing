"""Park settings, seasons and site types, read from park.json, seasons.json and site_types.json.

The same JSON files are read by the JavaScript side, so the two can never disagree."""
import functools, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))

def _load(name):
    return json.load(open(os.path.join(HERE, name)))

@functools.lru_cache(None)
def park():
    return _load('park.json')

@functools.lru_cache(None)
def seasons():
    return {k: v for k, v in _load('seasons.json').items() if not k.startswith('_')}

def season_of(stay_date):
    """Season id for a stay date (YYYY-MM-DD), or None if no season covers it."""
    for sid, s in seasons().items():
        if s['open'] <= stay_date <= s['close']:
            return sid
    return None

def norm_type(raw):
    s = re.sub(r'\(PF\)', '', str(raw), flags=re.I)
    return re.sub(r'\s+', ' ', s).strip().upper()

@functools.lru_cache(None)
def _types():
    cfg = _load('site_types.json')
    by_raw = {}
    for t in cfg['types']:
        for raw in t['campspot']:
            by_raw[norm_type(raw)] = (t['name'], t['group'])
    return by_raw, cfg['groups'], [t['name'] for t in cfg['types']]

UNKNOWN = ('Other', 'Unrecognised')

def classify_site(raw):
    """Campspot type name -> display site type name ('Other' if not in site_types.json)."""
    return _types()[0].get(norm_type(raw), UNKNOWN)[0]

def site_group(raw):
    return _types()[0].get(norm_type(raw), UNKNOWN)[1]

def imported(raw):
    """False for groups not read from daily occupancy reports (mobile home lots, storage, add-ons)."""
    g = site_group(raw)
    return _types()[1].get(g, {}).get('import', True)

def site_type_names():
    return _types()[2]
