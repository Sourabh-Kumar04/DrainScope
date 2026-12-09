# Lightweight, zero-dependency 1-Page A4 PDF generator for Zone Briefs.

import textwrap
from app.schemas import ZoneBriefResponse


def _pdf_escape(text: str) -> str:
    ascii_safe = (
        text.replace("—", "-")
        .replace("–", "-")
        .replace("·", "|")
        .replace("≥", ">=")
        .replace("±", "+/-")
        .replace("’", "'")
        .replace("“", '"')
        .replace("”", '"')
    )
    ascii_safe = ascii_safe.encode("latin-1", errors="replace").decode("latin-1")
    return ascii_safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def render_zone_brief_pdf(brief: ZoneBriefResponse) -> bytes:
    ops: list[str] = []

    ops.append("0.043 0.063 0.094 rg")
    ops.append("36 742 523 64 re f")

    ops.append("0.133 0.773 0.898 rg")
    ops.append("36 739 523 3 re f")

    ops.append("BT /F2 9 Tf 0.58 0.64 0.72 rg 48 788 Td (DRAINSCOPE | BARAPULLAH SUB-CATCHMENT | SOUTH DELHI) Tj ET")
    ops.append(
        f"BT /F2 16 Tf 1 1 1 rg 48 767 Td ({_pdf_escape(brief.zone_id)} - {_pdf_escape(brief.risk_tier)} Flood Susceptibility) Tj ET"
    )
    ops.append(
        f"BT /F1 9.5 Tf 0.133 0.773 0.898 rg 48 751 Td ({_pdf_escape(brief.headline)} | {_pdf_escape(brief.scenario_label)}) Tj ET"
    )

    ops.append(
        f"BT /F2 8 Tf 0.85 0.90 0.95 rg 435 788 Td ({_pdf_escape(brief.synthesis_mode.upper())}) Tj ET"
    )

    y = 716
    ops.append("BT /F2 10 Tf 0.07 0.10 0.15 rg 36 716 Td (EXECUTIVE SCREENING SUMMARY) Tj ET")
    y -= 15
    for line in textwrap.wrap(brief.executive_summary, width=94):
        ops.append(f"BT /F1 9.5 Tf 0.15 0.19 0.25 rg 36 {y} Td ({_pdf_escape(line)}) Tj ET")
        y -= 13

    y -= 8
    cards = [
        ("EST. PONDING", f"~{brief.est_ponding_cm} cm"),
        ("1-HR RUNOFF", f"{brief.runoff_volume_kl:,.1f} KL"),
        ("FLOOD ONSET", f">={brief.rain_to_flood_mm:.0f} mm/hr"),
        ("IMPERVIOUS", f"{brief.impervious_pct:.0f}%"),
    ]
    card_w = 124
    gap = 9
    box_h = 46
    box_y = y - box_h
    for idx, (lbl, val) in enumerate(cards):
        cx = 36 + idx * (card_w + gap)
        ops.append("0.95 0.97 0.99 rg")
        ops.append(f"{cx} {box_y} {card_w} {box_h} re f")
        ops.append("0.82 0.86 0.91 RG 0.6 w")
        ops.append(f"{cx} {box_y} {card_w} {box_h} re S")
        ops.append(f"BT /F2 7.5 Tf 0.38 0.45 0.54 rg {cx + 8} {box_y + 30} Td ({_pdf_escape(lbl)}) Tj ET")
        ops.append(f"BT /F2 12 Tf 0.06 0.09 0.14 rg {cx + 8} {box_y + 12} Td ({_pdf_escape(val)}) Tj ET")

    y = box_y - 18
    col_w = 256
    col_h = 54
    col_y = y - col_h
    park_sub = (
        f"~{brief.park_capacity_kl:,.0f} KL est. detention"
        if brief.park_capacity_kl > 0
        else "No >=0.25 ha park mapped <=350m"
    )
    cols = [
        ("NEAREST MAPPED TRUNK OUTFALL", brief.nearest_drain_name, f"{brief.nearest_drain_m:.0f} m distance"),
        ("NEARBY NBS DETENTION CANDIDATE", brief.park_name, park_sub),
    ]
    for idx, (hdr, title, sub) in enumerate(cols):
        cx = 36 + idx * (col_w + 11)
        ops.append("0.95 0.97 0.99 rg")
        ops.append(f"{cx} {col_y} {col_w} {col_h} re f")
        ops.append("0.82 0.86 0.91 RG 0.6 w")
        ops.append(f"{cx} {col_y} {col_w} {col_h} re S")
        ops.append(f"BT /F2 7.5 Tf 0.38 0.45 0.54 rg {cx + 9} {col_y + 39} Td ({_pdf_escape(hdr)}) Tj ET")
        ops.append(f"BT /F2 9.5 Tf 0.06 0.09 0.14 rg {cx + 9} {col_y + 24} Td ({_pdf_escape(title[:42])}) Tj ET")
        ops.append(f"BT /F1 8.5 Tf 0.04 0.45 0.62 rg {cx + 9} {col_y + 10} Td ({_pdf_escape(sub)}) Tj ET")

    y = col_y - 22
    ops.append(f"BT /F2 10 Tf 0.07 0.10 0.15 rg 36 {y} Td (PRE-MONSOON FIELD VERIFICATION CHECKLIST) Tj ET")
    y -= 16
    for i, item in enumerate(brief.field_checklist, start=1):
        wrapped = textwrap.wrap(f"{i}. {item}", width=92)
        for line in wrapped:
            ops.append(f"BT /F1 9.5 Tf 0.15 0.19 0.25 rg 40 {y} Td ({_pdf_escape(line)}) Tj ET")
            y -= 13
        y -= 4

    foot_h = 48
    foot_y = 42
    ops.append("0.94 0.96 0.98 rg")
    ops.append(f"36 {foot_y} 523 {foot_h} re f")
    ops.append("0.80 0.84 0.89 RG 0.6 w")
    ops.append(f"36 {foot_y} 523 {foot_h} re S")
    fy = foot_y + 33
    for line in textwrap.wrap(brief.provenance_disclaimer, width=102)[:3]:
        ops.append(f"BT /F1 8 Tf 0.30 0.36 0.44 rg 44 {fy} Td ({_pdf_escape(line)}) Tj ET")
        fy -= 11

    stream_bytes = "\n".join(ops).encode("latin-1")

    objects: list[bytes] = []
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
    objects.append(
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>"
    )
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    objects.append(
        f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("latin-1")
        + stream_bytes
        + b"\nendstream"
    )

    buf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(buf))
        buf.extend(f"{idx} 0 obj\n".encode("latin-1"))
        buf.extend(obj)
        buf.extend(b"\nendobj\n")

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("latin-1"))

    buf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "latin-1"
        )
    )
    return bytes(buf)
