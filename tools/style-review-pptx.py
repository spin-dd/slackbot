#!/usr/bin/env python3
"""レビュー会の PPTX（spec-loop の qa-to-pptx.py の出力）に最低限のデザインを当てる。

使い方:
    python3 tools/style-review-pptx.py build/req-loop/qa-review.pptx [出力.pptx]

出力を省くと入力を上書きする。

- 文字（質問・選択肢・推奨・理由）は足さない・変えない・消さない。変えるのは見た目だけ:
  配色・見出しの帯・表紙の背景・文字の色と太さ・段落の間隔・フォント・ページ番号。
- 入力は qa-to-pptx.py の形（各スライドに Title と Body のテキストボックス）を前提にする。
  形が違うスライドは触らずに残す。
- 同じ入力からは同じバイトを作る（zip の時刻を固定する）。
"""

from __future__ import annotations

import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
}
for k, v in NS.items():
    ET.register_namespace(k, v)
A = "{%s}" % NS["a"]
P = "{%s}" % NS["p"]

NAVY = "1F3A5F"
ACCENT = "1F6FB2"
RECOMMEND = "0B7A75"
TEXT = "2B2B2B"
MUTED = "5F6B7A"
RULE = "D0D7E2"
COVER_SUB = "D6E2F0"
WHITE = "FFFFFF"

SLIDE_W = 12192000
SLIDE_H = 6858000
BAND_H = 1150000
FONT_EA = "Hiragino Sans"
FONT_LATIN = "Arial"

Q_NO = re.compile(r"^((?:\d+\.\s+)?Q-[A-Z]-\d{3,})(\s+.*)$", re.S)


def set_color(rpr: ET.Element, color: str) -> None:
    for old in rpr.findall(A + "solidFill"):
        rpr.remove(old)
    fill = ET.Element(A + "solidFill")
    ET.SubElement(fill, A + "srgbClr", val=color)
    rpr.insert(0, fill)


def set_fonts(rpr: ET.Element) -> None:
    for tag in ("latin", "ea"):
        for old in rpr.findall(A + tag):
            rpr.remove(old)
    ET.SubElement(rpr, A + "latin", typeface=FONT_LATIN)
    ET.SubElement(rpr, A + "ea", typeface=FONT_EA)


def style_run(r: ET.Element, color: str, bold: bool | None = None) -> None:
    rpr = r.find(A + "rPr")
    if rpr is None:
        rpr = ET.Element(A + "rPr", lang="ja-JP")
        r.insert(0, rpr)
    if bold is not None:
        rpr.set("b", "1" if bold else "0")
    set_color(rpr, color)
    set_fonts(rpr)


def space_before(p: ET.Element, pts: int) -> None:
    ppr = p.find(A + "pPr")
    if ppr is None:
        ppr = ET.Element(A + "pPr")
        p.insert(0, ppr)
    for old in ppr.findall(A + "spcBef"):
        ppr.remove(old)
    spc = ET.Element(A + "spcBef")
    ET.SubElement(spc, A + "spcPts", val=str(pts * 100))
    ppr.insert(0, spc)


def split_run(p: ET.Element, r: ET.Element, head: str, tail: str) -> tuple[ET.Element, ET.Element]:
    """1 つの run を、文字を変えずに head と tail の 2 つに分ける。"""
    idx = list(p).index(r)
    r2 = ET.fromstring(ET.tostring(r))
    r.find(A + "t").text = head
    r2.find(A + "t").text = tail
    p.insert(idx + 1, r2)
    return r, r2


def rect(shape_id: int, name: str, x: int, y: int, cx: int, cy: int, color: str) -> ET.Element:
    sp = ET.Element(P + "sp")
    nv = ET.SubElement(sp, P + "nvSpPr")
    ET.SubElement(nv, P + "cNvPr", id=str(shape_id), name=name)
    ET.SubElement(nv, P + "cNvSpPr")
    ET.SubElement(nv, P + "nvPr")
    sppr = ET.SubElement(sp, P + "spPr")
    xfrm = ET.SubElement(sppr, A + "xfrm")
    ET.SubElement(xfrm, A + "off", x=str(x), y=str(y))
    ET.SubElement(xfrm, A + "ext", cx=str(cx), cy=str(cy))
    geom = ET.SubElement(sppr, A + "prstGeom", prst="rect")
    ET.SubElement(geom, A + "avLst")
    fill = ET.SubElement(sppr, A + "solidFill")
    ET.SubElement(fill, A + "srgbClr", val=color)
    ln = ET.SubElement(sppr, A + "ln")
    ET.SubElement(ln, A + "noFill")
    return sp


def textbox(shape_id: int, name: str, x: int, y: int, cx: int, cy: int, text: str, sz: int, color: str) -> ET.Element:
    sp = ET.Element(P + "sp")
    nv = ET.SubElement(sp, P + "nvSpPr")
    ET.SubElement(nv, P + "cNvPr", id=str(shape_id), name=name)
    ET.SubElement(nv, P + "cNvSpPr", txBox="1")
    ET.SubElement(nv, P + "nvPr")
    sppr = ET.SubElement(sp, P + "spPr")
    xfrm = ET.SubElement(sppr, A + "xfrm")
    ET.SubElement(xfrm, A + "off", x=str(x), y=str(y))
    ET.SubElement(xfrm, A + "ext", cx=str(cx), cy=str(cy))
    geom = ET.SubElement(sppr, A + "prstGeom", prst="rect")
    ET.SubElement(geom, A + "avLst")
    ET.SubElement(sppr, A + "noFill")
    body = ET.SubElement(sp, P + "txBody")
    ET.SubElement(body, A + "bodyPr", wrap="none", anchor="ctr", lIns="0", rIns="0", tIns="0", bIns="0")
    ET.SubElement(body, A + "lstStyle")
    p = ET.SubElement(body, A + "p")
    ET.SubElement(ET.SubElement(p, A + "pPr", algn="r"), A + "buNone")
    r = ET.SubElement(p, A + "r")
    rpr = ET.SubElement(r, A + "rPr", lang="ja-JP", sz=str(sz))
    set_color(rpr, color)
    set_fonts(rpr)
    ET.SubElement(r, A + "t").text = text
    return sp


def named(tree: ET.Element, name: str) -> ET.Element | None:
    for sp in tree.findall(P + "sp"):
        c = sp.find(f"{P}nvSpPr/{P}cNvPr")
        if c is not None and c.get("name") == name:
            return sp
    return None


def move(sp: ET.Element, y: int, cy: int) -> None:
    xfrm = sp.find(f"{P}spPr/{A}xfrm")
    xfrm.find(A + "off").set("y", str(y))
    xfrm.find(A + "ext").set("cy", str(cy))


def style_cover(root: ET.Element, sp_tree: ET.Element, title: ET.Element, body: ET.Element) -> None:
    csld = root.find(P + "cSld")
    bg = ET.Element(P + "bg")
    bgpr = ET.SubElement(bg, P + "bgPr")
    fill = ET.SubElement(bgpr, A + "solidFill")
    ET.SubElement(fill, A + "srgbClr", val=NAVY)
    ET.SubElement(bgpr, A + "effectLst")
    csld.insert(0, bg)
    move(title, 2000000, 1000000)
    move(body, 3350000, 2600000)
    sp_tree.append(rect(101, "Accent", 457200, 3150000, 1400000, 60000, RECOMMEND))
    for r in title.iter(A + "r"):
        style_run(r, WHITE, bold=True)
    for i, p in enumerate(body.findall(f"{P}txBody/{A}p")):
        if i:
            space_before(p, 6)
        for r in p.findall(A + "r"):
            style_run(r, COVER_SUB)


def style_page(sp_tree: ET.Element, title: ET.Element, body: ET.Element) -> None:
    sp_tree.insert(2, rect(101, "Band", 0, 0, SLIDE_W, BAND_H, NAVY))
    sp_tree.insert(3, rect(102, "BandAccent", 0, BAND_H, SLIDE_W, 50000, ACCENT))
    move(title, 150000, BAND_H - 300000)
    title.find(f"{P}txBody/{A}bodyPr").set("anchor", "ctr")
    for r in title.iter(A + "r"):
        style_run(r, WHITE, bold=True)
        rpr = r.find(A + "rPr")
        if int(rpr.get("sz", "2800")) > 2800:
            rpr.set("sz", "2800")
    move(body, BAND_H + 300000, SLIDE_H - BAND_H - 300000 - 550000)

    for i, p in enumerate(body.findall(f"{P}txBody/{A}p")):
        runs = p.findall(A + "r")
        if not runs:
            continue
        if i:
            space_before(p, 6)
        first = runs[0]
        text = first.find(A + "t").text or ""
        rpr = first.find(A + "rPr")
        bold = rpr is not None and rpr.get("b") == "1"
        m = Q_NO.match(text) if len(runs) == 1 else None
        if m:  # 一覧・今回の会で決めたい問: 番号を色で立てる
            head, tail = split_run(p, first, m.group(1), m.group(2))
            style_run(head, ACCENT, bold=True)
            style_run(tail, TEXT)
        elif text.startswith("推奨の理由") and len(runs) == 1:
            head, tail = split_run(p, first, "推奨の理由", text[len("推奨の理由"):])
            style_run(head, RECOMMEND, bold=True)
            style_run(tail, MUTED)
        elif bold and "（推奨）" in "".join((r.find(A + "t").text or "") for r in runs):
            for r in runs:
                style_run(r, RECOMMEND, bold=True)
        elif i == 0 and bold:  # 1 問 1 枚の質問の文
            for r in runs:
                style_run(r, NAVY, bold=True)
        else:
            for r in runs:
                style_run(r, TEXT)


def style_slide(xml: bytes, number: int, total: int) -> bytes:
    root = ET.fromstring(xml)
    sp_tree = root.find(f"{P}cSld/{P}spTree")
    title, body = named(sp_tree, "Title"), named(sp_tree, "Body")
    if title is None or body is None:
        return xml
    if number == 1:
        style_cover(root, sp_tree, title, body)
    else:
        style_page(sp_tree, title, body)
        sp_tree.append(rect(103, "FooterRule", 457200, SLIDE_H - 480000, SLIDE_W - 914400, 12700, RULE))
        sp_tree.append(textbox(104, "PageNumber", SLIDE_W - 2457200, SLIDE_H - 420000, 2000000, 300000,
                               f"{number} / {total}", 1100, MUTED))
    return b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + ET.tostring(root)


def style_theme(xml: bytes) -> bytes:
    s = xml.decode("utf-8")
    s = s.replace('<a:ea typeface=""/>', f'<a:ea typeface="{FONT_EA}"/>')
    return s.encode("utf-8")


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 3):
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    src = argv[1]
    dst = argv[2] if len(argv) == 3 else src
    with zipfile.ZipFile(src) as z:
        items = [(info, z.read(info.filename)) for info in z.infolist()]
    slide_re = re.compile(r"^ppt/slides/slide(\d+)\.xml$")
    total = sum(1 for info, _ in items if slide_re.match(info.filename))
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as out:
        for info, data in items:
            m = slide_re.match(info.filename)
            if m:
                data = style_slide(data, int(m.group(1)), total)
            elif info.filename.startswith("ppt/theme/") and info.filename.endswith(".xml"):
                data = style_theme(data)
            zi = zipfile.ZipInfo(info.filename, date_time=(1980, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            out.writestr(zi, data)
    print(f"{dst}: {total} 枚にデザインを当てた")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
