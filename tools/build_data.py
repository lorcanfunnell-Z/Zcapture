#!/usr/bin/env python3
"""zCapture data builder.

Builds the app's product list (data/catalog.js for the app, data/catalog.json for the Mac and Blender tools) from:
  1. NACROL's product list  : <NACROL>/05 3D Library/library_from_app.json  (exported from the NACROL app)
  2. the food pieces        : data/pieces.json
  3. the sizes table        : data/sizes.csv  (one row per product or piece; empty until the sizes come in)

Usage
  python3 tools/build_data.py                      # rebuild from the files above
  python3 tools/build_data.py --sizes my.csv       # first copy sizes from a spreadsheet saved as CSV, then rebuild
        options for --sizes:  --unit mm|cm  (default: read from the column names, e.g. "Width (cm)"; else mm)
  python3 tools/build_data.py --nacrol "/path/to/3D Nacrol Application"

The sizes CSV from a spreadsheet needs a name or key column and three size columns. Column names are matched loosely
(English or French): key | name/nom/product/produit ; width/largeur/W ; depth/profondeur/D ; height/hauteur/H.
Rows are matched to products by key, then by name (accents and case ignored). Unmatched rows are listed, never guessed.
A size already in sizes.csv is only replaced when the new file gives a value for it.
"""
import csv, json, os, re, sys, unicodedata, datetime, argparse

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
DATA = os.path.join(REPO, 'data')
SIZES = os.path.join(DATA, 'sizes.csv')
COLS = ['key', 'kind', 'section', 'name', 'width_mm', 'depth_mm', 'height_mm', 'lid_mm', 'source', 'note']   # lid_mm: optional, top of the closed lid down to where it opens

# same folder-name rule as NACROL's 05 3D Library/_tools/build_from_app.py
safe = lambda s: re.sub(r'\s+', ' ', s.replace('&', 'and').replace('%', ' percent').replace('/', '-').replace(':', '')).strip()
GD = {'Year-round': '1 Year-round', 'Occasions': '2 Occasions'}


def norm(s):
    s = unicodedata.normalize('NFKD', str(s or '')).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def slug(s):
    return norm(s).replace(' ', '_')


def num(v):
    v = str(v or '').strip().replace(',', '.')
    try:
        return float(v) if v else None
    except ValueError:
        return None


def load_items(nacrol):
    src = os.path.join(nacrol, '05 3D Library', 'library_from_app.json')
    lib = json.load(open(src, encoding='utf-8'))
    items, order = [], []
    for p in lib:
        sec = p['section']
        if sec not in order:
            order.append(sec)
        items.append({
            'key': p['slug'], 'kind': 'product', 'name': p['name'], 'section': sec, 'group': p['group'],
            'fam': p.get('fam'), 'offsite': bool(p.get('offsite')), 'url': p.get('url'), 'holds': p.get('holds') or p.get('pieces'),
            'plan': 'box', 'folder': '03 Products/%s/%s/%s' % (GD[p['group']], sec, safe(p['name']))
        })
    pieces = json.load(open(os.path.join(DATA, 'pieces.json'), encoding='utf-8'))['pieces']
    for pc in pieces:
        for v in (pc.get('variants') or [None]):
            name = pc['name'] + (' · ' + v if v else '')
            items.append({
                'key': 'piece_' + pc['key'] + ('_' + slug(v) if v else ''), 'kind': 'piece', 'name': name, 'section': 'Pieces',
                'group': 'Pieces', 'piece': pc['key'], 'sizekey': 'piece_' + pc['key'], 'note': pc.get('note'), 'plan': 'food',
                'folder': '04 Personalisation Kit/Chocolates/Pieces/%s' % safe(pc['name'] + (' - ' + v if v else ''))
            })
    tp = os.path.join(DATA, 'tests.json')
    if os.path.exists(tp):
        base = {i['key']: i for i in items}
        for t in json.load(open(tp, encoding='utf-8'))['tests']:
            b = base.get(t['base'], {})
            items.append({'key': t['key'], 'kind': 'test', 'name': t['name'], 'section': 'Test', 'group': 'Test', 'fam': b.get('fam'),
                          'url': b.get('url'), 'holds': b.get('holds'), 'plan': t.get('plan', 'box'), 'sizekey': t['base'],
                          'note': t.get('note'), 'folder': t['folder']})
    return items, ['Pieces'] + order + ['Test'], src


def read_sizes():
    rows = {}
    if os.path.exists(SIZES):
        for r in csv.DictReader(open(SIZES, encoding='utf-8')):
            rows[r['key']] = r
    return rows


def size_rows_for(items):
    """one row per product, and one per piece type (all flavours of a piece share a size)"""
    out, seen = [], set()
    for it in items:
        k = it.get('sizekey', it['key'])
        if k in seen or it['kind'] == 'test':
            continue
        seen.add(k)
        out.append({'key': k, 'kind': it['kind'], 'section': it['section'],
                    'name': it['name'].split(' · ')[0] if it['kind'] == 'piece' else it['name']})
    return out


def import_sizes(path, unit, base_rows, existing):
    if path.lower().endswith(('.xlsx', '.xlsm')):
        try:
            import openpyxl
        except ImportError:
            sys.exit('Save the spreadsheet as CSV first (File > Save As > CSV), or install openpyxl.')
        ws = openpyxl.load_workbook(path, data_only=True).active
        vals = [[c for c in r] for r in ws.iter_rows(values_only=True)]
        head, body = [str(h or '') for h in vals[0]], vals[1:]
        recs = [dict(zip(head, r)) for r in body]
    else:
        with open(path, encoding='utf-8-sig') as f:
            sample = f.read(4096); f.seek(0)
            dialect = csv.Sniffer().sniff(sample, delimiters=',;\t')
            recs = list(csv.DictReader(f, dialect=dialect))
            head = list(recs[0].keys()) if recs else []

    def col(*names):
        for h in head:
            if any(re.search(r'(^|\b)' + n + r'(\b|$)', norm(h)) for n in names):
                return h
    c_key, c_name = col('key'), col('name', 'nom', 'product', 'produit', 'article')
    c_w, c_d, c_h = col('width', 'largeur', 'w', 'l'), col('depth', 'profondeur', 'd', 'p'), col('height', 'hauteur', 'h')
    c_lid = col('lid', 'couvercle')
    if not (c_w and c_d and c_h and (c_key or c_name)):
        sys.exit('Could not find the columns. Found: %s' % head)
    if not unit:
        unit = 'cm' if any('cm' in norm(h).split() for h in (c_w, c_d, c_h)) else 'mm'
    f = 10.0 if unit == 'cm' else 1.0
    by_key = {r['key']: r for r in base_rows}
    by_name = {}
    for r in base_rows:
        by_name.setdefault(norm(r['name']), []).append(r)
    done, unmatched, ambiguous = 0, [], []
    for rec in recs:
        k = str(rec.get(c_key) or '').strip() if c_key else ''
        nm = str(rec.get(c_name) or '').strip() if c_name else ''
        if not (k or nm):
            continue
        tgt = by_key.get(k) if k else None
        if not tgt and nm:
            hits = by_name.get(norm(nm), [])
            if len(hits) == 1:
                tgt = hits[0]
            elif len(hits) > 1:
                ambiguous.append(nm); continue
        if not tgt:
            unmatched.append(k or nm); continue
        row = existing.setdefault(tgt['key'], dict(tgt))
        for c, out in ((c_w, 'width_mm'), (c_d, 'depth_mm'), (c_h, 'height_mm'), (c_lid, 'lid_mm')):
            if not c:
                continue
            v = num(rec.get(c))
            if v is not None:
                row[out] = ('%.1f' % (v * f)).rstrip('0').rstrip('.')
        row['source'] = os.path.basename(path) + ' (' + datetime.date.today().isoformat() + ')'
        done += 1
    print('Sizes imported for %d rows (unit: %s).' % (done, unit))
    if unmatched:
        print('Not matched, left out (%d): %s' % (len(unmatched), '; '.join(unmatched)))
    if ambiguous:
        print('Name matches several products, left out (%d): %s' % (len(ambiguous), '; '.join(ambiguous)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--nacrol', default=os.environ.get('ZC_NACROL', os.path.expanduser('~/3D Nacrol Application')))
    ap.add_argument('--sizes'); ap.add_argument('--unit', choices=['mm', 'cm'])
    a = ap.parse_args()
    items, sections, src = load_items(a.nacrol)
    base_rows = size_rows_for(items)
    existing = read_sizes()
    if a.sizes:
        import_sizes(a.sizes, a.unit, base_rows, existing)
    # rewrite sizes.csv: every product and piece type gets a row; values already there are kept
    with open(SIZES, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, COLS); w.writeheader()
        for r in base_rows:
            old = existing.get(r['key'], {})
            w.writerow({**{c: old.get(c, '') for c in COLS}, **r})
    sizes = {}
    for r in read_sizes().values():
        dims = [num(r.get(c)) for c in ('width_mm', 'depth_mm', 'height_mm')]
        if all(d for d in dims):
            sizes[r['key']] = {'w': dims[0], 'd': dims[1], 'h': dims[2], 'source': r.get('source') or ''}
            if num(r.get('lid_mm')):
                sizes[r['key']]['lid'] = num(r.get('lid_mm'))
    for it in items:
        it['size'] = sizes.get(it.get('sizekey', it['key']))
    cat = {'updated': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), 'from': os.path.basename(src),
           'sections': sections, 'items': items}
    json.dump(cat, open(os.path.join(DATA, 'catalog.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    open(os.path.join(DATA, 'catalog.js'), 'w', encoding='utf-8').write(
        '/* Written by tools/build_data.py. Do not edit by hand. */\nwindow.ZC = ' + json.dumps(cat, ensure_ascii=False) + ';\n')
    n_p = sum(1 for i in items if i['kind'] == 'product'); n_t = sum(1 for i in items if i['kind'] == 'test'); n_s = sum(1 for i in items if i['size'])
    print('Catalog: %d products, %d pieces, %d tests, %d with a size. Rows in sizes.csv: %d.' % (n_p, len(items) - n_p - n_t, n_t, n_s, len(base_rows)))


if __name__ == '__main__':
    main()
