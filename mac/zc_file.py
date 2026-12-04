#!/usr/bin/env python3
"""zCapture filer: moves scans AirDropped from the iPhone (in ~/Downloads) into the right NACROL folder.

    python3 zc_file.py            # file everything new
    python3 zc_file.py --dry-run  # only say what it would do

Each scan session goes to   <NACROL>/<product or piece folder>/scans/<YYYY-MM-DD HHMM>/originals/
Files named zc__<key>__<shot>__<time>.<ext> and the matching zc_manifest__...json are moved there.
Videos recorded in the Camera app (route "camera" in the manifest) arrive with their own names (IMG_1234.MOV):
they are matched to their circle by the time they were recorded (read from inside the video file), then renamed.
Nothing is deleted. If a file cannot be removed from Downloads after copying, it is reported and left there.
Paths can be changed with the environment variables ZC_NACROL and ZC_DOWNLOADS.
"""
import datetime as dt, glob, json, os, re, shutil, struct, sys

UTC = dt.timezone.utc
HERE = os.path.dirname(os.path.abspath(__file__))
NACROL = os.environ.get('ZC_NACROL', os.path.expanduser('~/3D Nacrol Application'))
DOWN = os.environ.get('ZC_DOWNLOADS', os.path.expanduser('~/Downloads'))
CATALOG = os.path.join(os.path.dirname(HERE), 'data', 'catalog.json')
VIDEO_EXT = ('.mov', '.mp4', '.m4v')
DRY = '--dry-run' in sys.argv


def mov_created(path):
    """Recording time stored in a QuickTime/MP4 file ('mvhd' box, seconds since 1904, UTC). None if not found."""
    try:
        total = os.path.getsize(path)
        with open(path, 'rb') as f:
            pos = 0
            while pos + 8 <= total:
                f.seek(pos); size, typ = struct.unpack('>I4s', f.read(8)); hdr = 8
                if size == 1: size = struct.unpack('>Q', f.read(8))[0]; hdr = 16
                elif size == 0: size = total - pos
                if size < 8: return None
                if typ == b'moov':
                    p, end = pos + hdr, pos + size
                    while p + 8 <= end:
                        f.seek(p); s2, t2 = struct.unpack('>I4s', f.read(8))
                        if t2 == b'mvhd':
                            ver = f.read(4)[0]
                            secs = struct.unpack('>Q', f.read(8))[0] if ver == 1 else struct.unpack('>I', f.read(4))[0]
                            return dt.datetime(1904, 1, 1, tzinfo=UTC) + dt.timedelta(seconds=secs) if secs else None
                        if s2 < 8: return None
                        p += s2
                    return None
                pos += size
    except (OSError, struct.error):
        return None


def iso(s):
    return dt.datetime.fromisoformat(s.replace('Z', '+00:00'))


def session_dir(stamp):
    m = re.match(r'(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})', stamp or '')
    return '%s-%s-%s %s%s' % m.groups() if m else (stamp or dt.datetime.now().strftime('%Y-%m-%d %H%M'))


def move(src, dst, log):
    if DRY:
        log.append('would move %s -> %s' % (os.path.basename(src), os.path.relpath(dst, NACROL))); return True
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.exists(dst):
        log.append('already there, left in Downloads: %s' % os.path.basename(src)); return False
    try:
        shutil.move(src, dst)
    except PermissionError:
        log.append('copied, but could not remove from Downloads (remove it by hand): %s' % os.path.basename(src))
        return True
    log.append('%s -> %s' % (os.path.basename(src), os.path.relpath(dst, NACROL)))
    return True


def main():
    if not os.path.isdir(NACROL): sys.exit('NACROL folder not found: %s' % NACROL)
    catalog = {}
    if os.path.exists(CATALOG):
        catalog = {i['key']: i for i in json.load(open(CATALOG, encoding='utf-8'))['items']}
    log, sessions, claimed = [], [], set()
    manifests = sorted(glob.glob(os.path.join(DOWN, 'zc_manifest__*.json')))
    # videos in Downloads that may be Camera app recordings (not already named by the app)
    loose = [p for p in glob.glob(os.path.join(DOWN, '*')) if p.lower().endswith(VIDEO_EXT) and not os.path.basename(p).startswith('zc__')]
    loose_t = {p: mov_created(p) for p in loose}
    for mp in manifests:
        m = json.load(open(mp, encoding='utf-8')); it = m['item']
        dest = os.path.join(NACROL, it['folder'], 'scans', session_dir(m.get('session')), 'originals')
        log.append('\n%s (%s) -> %s' % (it['name'], it['key'], os.path.relpath(os.path.dirname(dest), NACROL)))
        waiting = 0
        for s in m['shots']:
            if s.get('file'):
                src = os.path.join(DOWN, s['file'])
                if os.path.exists(src): move(src, os.path.join(dest, s['file']), log); claimed.add(src)
                elif not os.path.exists(os.path.join(dest, s['file'])): log.append('MISSING (not in Downloads): %s' % s['file'])
            elif s.get('route') == 'camera':
                a, b = (iso(x) for x in s['recorded_between'])
                lo, hi = a - dt.timedelta(seconds=60), b + dt.timedelta(seconds=60)
                cands = [(abs((t - a).total_seconds()), p) for p, t in loose_t.items() if t and p not in claimed and lo <= t <= hi]
                if not cands:
                    log.append('NOT FOUND: Camera app video for %s (recorded between %s and %s UTC). AirDrop it from Photos, then run this again.'
                               % (s['shot'], a.strftime('%H:%M:%S'), b.strftime('%H:%M:%S'))); waiting += 1; continue
                p = min(cands)[1]; claimed.add(p)
                name = 'zc__%s__%s__%s%s' % (it['key'], s['shot'], m.get('session'), os.path.splitext(p)[1].lower())
                s['file'] = name; s['camera_file'] = os.path.basename(p)
                move(p, os.path.join(dest, name), log)
        # keep the manifest with the scan, updated with the names given to Camera app videos
        if not DRY:
            os.makedirs(dest, exist_ok=True)
            json.dump(m, open(os.path.join(dest, os.path.basename(mp)), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
            if waiting:
                log.append('The manifest stays in Downloads until the missing video arrives.')
                json.dump(m, open(mp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)   # remember the videos already matched
            else:
                try: os.remove(mp)
                except PermissionError: log.append('could not remove from Downloads (remove it by hand): %s' % os.path.basename(mp))
        sessions.append(os.path.dirname(dest))
    # app files whose manifest did not arrive: file them by the key in their name
    for p in sorted(glob.glob(os.path.join(DOWN, 'zc__*'))):
        if p in claimed: continue
        parts = os.path.basename(p).split('__')
        it = catalog.get(parts[1]) if len(parts) >= 4 else None
        if not it: log.append('UNKNOWN product, left in Downloads: %s' % os.path.basename(p)); continue
        stamp = parts[3].split('.')[0]
        dest = os.path.join(NACROL, it['folder'], 'scans', session_dir(stamp), 'originals')
        move(p, os.path.join(dest, os.path.basename(p)), log)
        if os.path.dirname(dest) not in sessions: sessions.append(os.path.dirname(dest))
    print('\n'.join(log).strip() or 'Nothing new in Downloads.')
    print('\nScan folders: %d' % len(sessions))
    for s in sessions: print('  ' + s)
    return sessions


if __name__ == '__main__':
    main()
