"""zCapture A4 scan mat: busy, non-repeating print for Apple's 3D builder to track, with mm rulers and a 100 mm check bar.
python3 tools/make_scan_mat.py  ->  print/zcapture-scan-mat-A4.pdf (2 pages, different print on each)"""
import random, string, os
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'print', 'zcapture-scan-mat-A4.pdf')
W, H = A4
M = 14 * mm                      # white margin that holds the rulers
FONTS = ['Helvetica', 'Helvetica-Bold', 'Times-Roman', 'Times-Bold', 'Courier-Bold']


def pattern(c, seed):
    r = random.Random(seed)
    c.saveState()
    p = c.beginPath(); p.rect(M, M, W - 2 * M, H - 2 * M); c.clipPath(p, stroke=0, fill=0)
    x0, y0, x1, y1 = M, M, W - M, H - M
    for _ in range(2600):                           # letters and digits, every size, angle and grey
        g = r.choice([0.0, 0.15, 0.3, 0.45, 0.6, 0.75])
        c.setFillGray(g)
        c.saveState(); c.translate(r.uniform(x0, x1), r.uniform(y0, y1)); c.rotate(r.uniform(0, 360))
        c.setFont(r.choice(FONTS), r.choice([4, 5, 6, 7, 8, 10, 12, 14, 18]))
        c.drawString(0, 0, r.choice(string.ascii_letters + string.digits + '&%#@?'))
        c.restoreState()
    for _ in range(900):                            # dots, rings, triangles, strokes
        g = r.choice([0.0, 0.2, 0.4, 0.6]); c.setFillGray(g); c.setStrokeGray(g)
        x, y, s = r.uniform(x0, x1), r.uniform(y0, y1), r.uniform(0.6, 3.2) * mm
        k = r.randrange(4)
        if k == 0: c.circle(x, y, s / 2, stroke=0, fill=1)
        elif k == 1: c.setLineWidth(r.uniform(0.3, 1.0)); c.circle(x, y, s / 2, stroke=1, fill=0)
        elif k == 2:
            p = c.beginPath(); p.moveTo(x, y); p.lineTo(x + s, y + r.uniform(-s, s)); p.lineTo(x + r.uniform(-s, s), y + s); p.close()
            c.drawPath(p, stroke=0, fill=1)
        else: c.setLineWidth(r.uniform(0.3, 1.2)); c.line(x, y, x + r.uniform(-2, 2) * s, y + r.uniform(-2, 2) * s)
    c.restoreState()


def rulers(c):
    c.setStrokeGray(0); c.setFillGray(0); c.setLineWidth(0.3)
    for i in range(0, int((W - 2 * M) / mm) + 1):    # bottom ruler, left to right
        x = M + i * mm; t = 3.2 if i % 10 == 0 else 2.0 if i % 5 == 0 else 1.2
        c.line(x, M, x, M - t * mm)
        if i % 10 == 0: c.setFont('Helvetica', 5); c.drawCentredString(x, M - 6 * mm, str(i))
    for i in range(0, int((H - 2 * M) / mm) + 1):    # left ruler, bottom to top
        y = M + i * mm; t = 3.2 if i % 10 == 0 else 2.0 if i % 5 == 0 else 1.2
        c.line(M, y, M - t * mm, y)
        if i % 10 == 0:
            c.saveState(); c.translate(M - 5.2 * mm, y); c.rotate(90); c.setFont('Helvetica', 5); c.drawCentredString(0, 0, str(i)); c.restoreState()
    c.setFont('Helvetica', 5); c.drawString(M + 1 * mm, M - 9.5 * mm, 'mm')


def header(c, page, target):
    y = H - M + 4.5 * mm
    c.setFillGray(0); c.setFont('Helvetica-Bold', 8); c.drawString(M, y, 'zCapture scan mat  ·  A4  ·  page %d of 2' % page)
    c.setFont('Helvetica', 6.5)
    c.drawString(M, y - 3.6 * mm, 'Print at 100% (Actual size), on matte paper. Check: the bar on the right must measure exactly 100 mm.')
    bx = W - M - 100 * mm; c.setLineWidth(1.4); c.line(bx, y + 0.8 * mm, bx + 100 * mm, y + 0.8 * mm)
    c.setLineWidth(0.6); c.line(bx, y - 0.6 * mm, bx, y + 2.2 * mm); c.line(bx + 100 * mm, y - 0.6 * mm, bx + 100 * mm, y + 2.2 * mm)
    c.setFont('Helvetica', 6); c.drawCentredString(bx + 50 * mm, y - 2.8 * mm, '100 mm')
    c.setFont('Helvetica', 6)
    note = ('Put the stand or the product on the circle. Keep the whole mat in view while walking round.' if target
            else 'Second sheet: put it next to page 1 for bigger boxes, or under the stand.')
    c.drawRightString(W - M, M - 9.5 * mm, note)


def target(c):
    cx, cy = W / 2, H / 2
    c.setStrokeColorRGB(0.85, 0.1, 0.1); c.setLineWidth(1.0)
    c.circle(cx, cy, 30 * mm, stroke=1, fill=0)
    c.setLineWidth(0.6); c.setDash(3, 3); c.circle(cx, cy, 50 * mm, stroke=1, fill=0); c.setDash()
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        c.line(cx + dx * 26 * mm, cy + dy * 26 * mm, cx + dx * 34 * mm, cy + dy * 34 * mm)
    c.setFillColorRGB(0.85, 0.1, 0.1); c.setFont('Helvetica-Bold', 6)
    c.drawCentredString(cx, cy - 33.5 * mm, '60 mm')


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    c = canvas.Canvas(OUT, pagesize=A4); c.setTitle('zCapture scan mat (A4)'); c.setAuthor('zChocolat · zCapture')
    for page, seed in ((1, 17), (2, 42)):
        pattern(c, seed); rulers(c); header(c, page, page == 1)
        if page == 1: target(c)
        c.showPage()
    c.save(); print(OUT)


if __name__ == '__main__':
    main()
