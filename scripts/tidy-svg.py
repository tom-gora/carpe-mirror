"""
Cleans up the carpe logo SVGs: strips Inkscape/sodipodi metadata, removes
editor-only elements, flattens the redundant gradient chain, and gives the
elements meaningful ids.

Usage:
    python3 scripts/tidy-svg.py _mock_diagram_and_guide_docs/logo.svg ...
"""

import re
import sys
from pathlib import Path

from lxml import etree

SVG_NS = "http://www.w3.org/2000/svg"
XLINK = "http://www.w3.org/1999/xlink"

# Namespaces that only exist for the editor's benefit.
DROP_NS = {
    "http://www.inkscape.org/namespaces/inkscape",
    "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "http://creativecommons.org/ns#",
    "http://purl.org/dc/elements/1.1/",
}


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def strip_editor_attributes(root: etree._Element) -> None:
    """Remove attributes that only Inkscape cares about."""
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        for key in list(el.attrib):
            if key.startswith("{http://www.inkscape.org/namespaces/inkscape}"):
                del el.attrib[key]
            elif key.startswith("{http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd}"):
                del el.attrib[key]
            elif key.startswith("{http://www.w3.org/1999/xlink}") and "href" not in key:
                del el.attrib[key]
            elif key in ("version", "sodipodi:docname", "inkscape:version"):
                del el.attrib[key]


def remove_editor_elements(root: etree._Element) -> None:
    """Drop <metadata>, <sodipodi:namedview>, and empty text objects."""
    for el in list(root.iter()):
        if not isinstance(el.tag, str):
            continue
        tag = local(el.tag)
        if tag in ("metadata", "namedview"):
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)

    for el in list(root.iter(f"{{{SVG_NS}}}text")):
        if not "".join(el.itertext()).strip():
            parent = el.getparent()
            if parent is not None:
                parent.remove(el)


def flatten_gradient_chain(root: etree._Element) -> str | None:
    """
    Collapse Inkscape's gradient chain down to one gradient.

    Inkscape writes `linearGradient` -> `linearGradient` (xlink:href) -> the
    real one, and points the path at the first. This walks the chain, bakes any
    gradientTransform into the coordinates, and keeps a single definition.

    Returns the id of the surviving gradient.
    """
    gradients = root.findall(f".//{{{SVG_NS}}}linearGradient")
    if not gradients:
        return None

    by_id = {g.get("id"): g for g in gradients if g.get("id")}

    # Which gradient does a path actually reference?
    referenced = None
    for el in root.iter():
        fill = el.get("fill") or ""
        m = re.search(r"url\(#([^)]+)\)", fill)
        if m:
            referenced = m.group(1)
            break

    keep = by_id.get(referenced) if referenced else None
    if keep is None:
        keep = max(gradients, key=len)

    # Follow the xlink:href chain to the real definition.
    seen = set()
    while True:
        href = keep.get(f"{{{XLINK}}}href")
        if not href:
            break
        target = href.lstrip("#")
        if target in seen or target not in by_id:
            break
        seen.add(target)
        keep = by_id[target]

    # Bake a gradientTransform into x1/y1/x2/y2.
    gt = keep.get("gradientTransform")
    if gt:
        m = re.match(
            r"matrix\(([-\d.e]+),([-\d.e]+),([-\d.e]+),([-\d.e]+),([-\d.e]+),([-\d.e]+)\)",
            gt,
        )
        if m:
            a, b, c, d, e, f = (float(v) for v in m.groups())

            def tx(x, y):
                return (a * x + c * y + e, b * x + d * y + f)

            p1 = tx(float(keep.get("x1", 0)), float(keep.get("y1", 0)))
            p2 = tx(float(keep.get("x2", 0)), float(keep.get("y2", 0)))
            for key, (x, y) in (("x1", p1), ("y1", p1), ("x2", p2), ("y2", p2)):
                keep.set(key, f"{x:.4f}".rstrip("0").rstrip("."))
        del keep.attrib["gradientTransform"]

    # Remove the now-redundant gradients.
    defs = root.find(f"{{{SVG_NS}}}defs")
    if defs is not None:
        for g in gradients:
            if g is not keep and g.getparent() is not None:
                g.getparent().remove(g)

    keep.set("id", "hand-gradient")
    keep.attrib.pop(f"{{{XLINK}}}href", None)

    # Point every fill and style at the surviving gradient.
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        style = el.get("style") or ""
        if "url(#" in (el.get("fill") or "") or "fill:url(#" in style:
            el.set("fill", "url(#hand-gradient)")
            if style:
                el.attrib.pop("style", None)

    return "hand-gradient"


def rename_ids(root: etree._Element) -> None:
    """Give the elements meaningful ids instead of Inkscape's counters."""
    root.attrib.pop("id", None)

    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        tag = local(el.tag)
        el_id = el.get("id") or ""

        if tag == "path":
            fill = el.get("fill") or ""
            if "url(#" in fill:
                el.set("id", "hand")
            elif el_id.startswith("text"):
                el.set("id", "wordmark")
        elif tag == "linearGradient":
            el.set("id", "hand-gradient")
        elif tag == "title":
            el.set("id", "title")
        elif tag == "g" and el_id.startswith("g"):
            el.set("id", "group")
        elif tag == "defs":
            el.set("id", "defs")

    # Fix up any fill that referenced the old gradient id.
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        fill = el.get("fill")
        if fill and fill.startswith("url(#") and "hand-gradient" not in fill:
            el.set("fill", "url(#hand-gradient)")


def clean_styles(root: etree._Element) -> None:
    """Drop style declarations that are redundant or editor-only."""
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        style = el.get("style")
        if style is None:
            continue
        kept = []
        for decl in style.split(";"):
            decl = decl.strip()
            if not decl:
                continue
            if decl.startswith("fill:") and el.get("fill"):
                continue
            if decl.startswith(("font-", "-inkscape-font", "writing-mode", "direction")):
                continue
            kept.append(decl)
        if kept:
            el.set("style", ";".join(kept))
        else:
            el.attrib.pop("style", None)


def tidy(path: Path) -> None:
    parser = etree.XMLParser(remove_blank_text=True)
    tree = etree.parse(str(path), parser)
    root = tree.getroot()

    remove_editor_elements(root)
    strip_editor_attributes(root)
    flatten_gradient_chain(root)
    rename_ids(root)
    clean_styles(root)

    # Rebuild the root with only the SVG namespace.
    new = etree.Element(root.tag, nsmap={None: SVG_NS})
    for k, v in root.attrib.items():
        if k.startswith("{"):
            continue
        new.set(k, v)
    for child in list(root):
        new.append(child)
    new.text = root.text

    out = etree.tostring(
        new, pretty_print=True, xml_declaration=True, encoding="UTF-8"
    ).decode("utf-8")

    # Final sweep for any leftover namespaced attributes.
    out = re.sub(r'\s+(?:sodipodi|inkscape|rdf|cc|dc):[\w-]+="[^"]*"', "", out)
    out = re.sub(r"\n{3,}", "\n\n", out)

    path.write_text(out, encoding="utf-8")
    print(f"tidied {path} ({len(out)} bytes)")


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        tidy(Path(arg))
