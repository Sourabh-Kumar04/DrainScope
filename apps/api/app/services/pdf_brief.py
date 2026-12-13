"""Unicode-capable, paginated Zone Brief PDF export."""

from __future__ import annotations

from html import escape
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.schemas import ZoneBriefResponse

FONT_DIR = Path(__file__).resolve().parents[1] / "assets" / "fonts"
pdfmetrics.registerFont(TTFont("FreeSerif", str(FONT_DIR / "FreeSerif.ttf")))
pdfmetrics.registerFont(TTFont("FreeSerif-Bold", str(FONT_DIR / "FreeSerifBold.ttf")))
pdfmetrics.registerFontFamily(
    "FreeSerif",
    normal="FreeSerif",
    bold="FreeSerif-Bold",
    italic="FreeSerif",
    boldItalic="FreeSerif-Bold",
)

INK = colors.HexColor("#101927")
MUTED = colors.HexColor("#586574")
CYAN = colors.HexColor("#22c5e5")
PALE = colors.HexColor("#f2f5f8")
RULE = colors.HexColor("#d1d9e1")


def _styles() -> dict[str, ParagraphStyle]:
    base = ParagraphStyle(
        "DrainScopeBase", parent=getSampleStyleSheet()["BodyText"],
        fontName="FreeSerif", shaping=True,
    )
    return {
        "body": ParagraphStyle(
            "DrainScopeBody", parent=base, fontName="FreeSerif", fontSize=9,
            leading=12, textColor=INK, spaceAfter=3, alignment=TA_LEFT,
        ),
        "small": ParagraphStyle(
            "DrainScopeSmall", parent=base, fontName="FreeSerif", fontSize=7,
            leading=9, textColor=MUTED, spaceAfter=2,
        ),
        "card_label": ParagraphStyle(
            "DrainScopeCardLabel", parent=base, fontName="FreeSerif-Bold",
            fontSize=7, leading=9, textColor=MUTED,
        ),
        "card_value": ParagraphStyle(
            "DrainScopeCardValue", parent=base, fontName="FreeSerif-Bold",
            fontSize=11, leading=14, textColor=INK,
        ),
        "section": ParagraphStyle(
            "DrainScopeSection", parent=base, fontName="FreeSerif-Bold",
            fontSize=10, leading=13, textColor=INK, spaceBefore=8, spaceAfter=5,
            keepWithNext=True,
        ),
        "subhead": ParagraphStyle(
            "DrainScopeSubhead", parent=base, fontName="FreeSerif-Bold",
            fontSize=7, leading=9, textColor=MUTED, spaceAfter=2,
        ),
        "title": ParagraphStyle(
            "DrainScopeTitle", parent=base, fontName="FreeSerif-Bold",
            fontSize=15, leading=18, textColor=colors.white,
        ),
        "header_meta": ParagraphStyle(
            "DrainScopeHeaderMeta", parent=base, fontName="FreeSerif",
            fontSize=8, leading=10, textColor=colors.HexColor("#b9c5d3"),
        ),
    }


def _p(text: object, style: ParagraphStyle) -> Paragraph:
    return Paragraph(escape(str(text), quote=False).replace("\n", "<br/>"), style)


def _p_with_escaped_markup(markup: str, style: ParagraphStyle) -> Paragraph:
    """Render markup assembled from HTML-escaped values and fixed tags."""
    return Paragraph(markup.replace("\n", "<br/>"), style)


def _safe_http_url(value: str | None) -> str | None:
    if not value:
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() in {"http", "https"} and parsed.netloc:
            return value
    except ValueError:
        pass
    return None


def _header_footer(brief: ZoneBriefResponse):
    def draw(canvas, doc) -> None:
        canvas.saveState()
        width, height = A4
        canvas.setFillColor(INK)
        canvas.rect(0, height - 31 * mm, width, 31 * mm, fill=1, stroke=0)
        canvas.setFillColor(CYAN)
        canvas.rect(0, height - 32 * mm, width, 1 * mm, fill=1, stroke=0)
        canvas.setFillColor(colors.HexColor("#b9c5d3"))
        canvas.setFont("FreeSerif-Bold", 8)
        canvas.drawString(18 * mm, height - 10 * mm, f"DRAINSCOPE | {brief.catchment_slug.upper()} CATCHMENT", shaping=True)
        canvas.setFillColor(colors.white)
        canvas.setFont("FreeSerif-Bold", 12)
        title = f"{brief.zone_id} - {brief.risk_tier} Flood Susceptibility"
        canvas.drawString(18 * mm, height - 18 * mm, title[:90], shaping=True)
        canvas.setFillColor(CYAN)
        canvas.setFont("FreeSerif", 8)
        canvas.drawString(18 * mm, height - 25 * mm, f"{brief.headline} | {brief.scenario_label}"[:130], shaping=True)
        canvas.setFillColor(MUTED)
        canvas.setFont("FreeSerif", 7)
        canvas.drawString(18 * mm, 10 * mm, f"{brief.synthesis_mode.upper()}  |  Zone Brief")
        canvas.drawRightString(width - 18 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    return draw


def render_zone_brief_pdf(brief: ZoneBriefResponse) -> bytes:
    """Render a complete A4 brief with Unicode text and natural pagination."""
    styles = _styles()
    output = BytesIO()
    doc = SimpleDocTemplate(
        output,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=38 * mm,
        bottomMargin=17 * mm,
        title=f"{brief.zone_id} Zone Brief",
        author="DrainScope",
    )
    story = []

    story.append(_p("EXECUTIVE SCREENING SUMMARY", styles["section"]))
    story.append(_p(brief.executive_summary, styles["body"]))
    story.append(Spacer(1, 4))

    cards = [
        ("EST. PONDING", f"~{brief.est_ponding_cm} cm"),
        ("1-HR RUNOFF", f"{brief.runoff_volume_kl:,.1f} KL"),
        ("EST. HIGH-RISK THRESHOLD", f">={brief.rain_to_flood_mm:.0f} mm/hr"),
        ("IMPERVIOUS", f"{brief.impervious_pct:.0f}%"),
    ]
    card_data = [[_p(label, styles["card_label"]) for label, _ in cards],
                 [_p(value, styles["card_value"]) for _, value in cards]]
    card_table = Table(card_data, colWidths=[(A4[0] - 36 * mm) / 4] * 4)
    card_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), PALE),
        ("BOX", (0, 0), (-1, -1), 0.5, RULE),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, RULE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.extend([card_table, Spacer(1, 8)])
    change = (
        "change unavailable" if brief.high_risk_area_change_pct is None
        else f"{brief.high_risk_area_change_pct:+.1f}%"
    )
    area_comparison = (
        "High/Critical screening area unavailable until exclusive hotspot geometry is built. "
        if brief.high_risk_area_ha is None or brief.baseline_high_risk_area_ha is None
        else (
            f"Modeled High/Critical screening footprint: {brief.high_risk_area_ha:.2f} ha, "
            f"versus {brief.baseline_high_risk_area_ha:.2f} ha at 60 mm/hr ({change}). "
        )
    )
    story.append(_p(
        area_comparison +
        "This is a screening-zone estimate, not measured flooded area. The 10–150 mm/hr crossing estimate is not a guaranteed safe-rain limit or official warning level.",
        styles["small"],
    ))

    story.append(_p("HISTORICAL RECORDS NEAR THIS HOTSPOT", styles["section"]))
    story.append(_p(brief.historical_summary, styles["body"]))
    for incident in brief.nearby_incidents:
        story.append(_p(
            f"{incident.get('name', 'Unnamed record')} — {incident.get('distance_m', '?')} m; "
            f"source: {incident.get('source', 'not recorded')}", styles["small"],
        ))

    story.append(_p("CAUSE INDICATORS AND RESPONSE", styles["section"]))
    for item in brief.cause_assessment:
        story.append(_p(f"• {item}", styles["body"]))
    story.append(_p(f"Temporary repairs: {brief.documented_temporary_fixes}", styles["body"]))
    story.append(_p(f"Responsible authority: {brief.responsible_authority}", styles["body"]))
    story.append(_p("PREVENTION OPTIONS", styles["section"]))
    for item in brief.prevention_actions:
        story.append(_p(f"• {item}", styles["body"]))

    park_sub = (
        f"~{brief.park_capacity_kl:,.0f} KL est. detention"
        if brief.park_capacity_kl > 0 else "No >=0.25 ha park mapped <=350m"
    )
    site_rows = [
        ("NEAREST MAPPED TRUNK OUTFALL", brief.nearest_drain_name,
         f"{brief.nearest_drain_m:.0f} m distance"),
        ("NEARBY NBS DETENTION CANDIDATE", brief.park_name, park_sub),
    ]
    site_data = [[_p(h, styles["subhead"]), _p(t, styles["body"]), _p(s, styles["small"])]
                 for h, t, s in site_rows]
    site_table = Table(site_data, colWidths=[72 * mm, 62 * mm, 40 * mm])
    site_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), PALE), ("BOX", (0, 0), (-1, -1), 0.5, RULE),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, RULE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7), ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.extend([site_table, Spacer(1, 5)])

    story.append(_p("PRE-MONSOON FIELD VERIFICATION CHECKLIST", styles["section"]))
    for index, item in enumerate(brief.field_checklist, start=1):
        story.append(_p(f"{index}. {item}", styles["body"]))

    story.append(_p("SOURCES FOR MODEL INPUTS AND CLAIMS", styles["section"]))
    for citation in brief.citations:
        parts = [f"<b>{escape(str(citation.supports))}:</b> {escape(str(citation.source_name))}"]
        url = _safe_http_url(citation.url)
        if url:
            parts.append(f'<link href="{escape(url, quote=True)}" color="#087a9a">{escape(url)}</link>')
        elif citation.url:
            parts.append(escape(citation.url))
        for label, value in (
            ("input", citation.source_file),
            ("sha256", f"{citation.source_sha256[:16]}..." if citation.source_sha256 else None),
            ("product year", citation.product_year),
            ("retrieved", f"{citation.retrieved_at_utc[:10]} UTC" if citation.retrieved_at_utc else None),
            ("source snapshot", f"{citation.source_timestamp_utc[:10]} UTC" if citation.source_timestamp_utc else None),
            ("note", citation.note),
        ):
            if value:
                parts.append(f"{escape(label)}: {escape(str(value))}")
        story.append(_p_with_escaped_markup(" | ".join(parts), styles["small"]))

    story.append(_p("MODEL PROVENANCE DISCLAIMER", styles["section"]))
    story.append(_p(brief.provenance_disclaimer, styles["small"]))

    doc.build(story, onFirstPage=_header_footer(brief), onLaterPages=_header_footer(brief))
    return output.getvalue()
