"""Render docs/information-security-policy.md as docs/emerald-workspace-information-security-policy.pdf.

The Markdown file is the source; rerun this after every policy revision so the
PDF given to reviewers (for example Plaid's security questionnaire) matches it.

  uv run --with reportlab python scripts/build-policy-pdf.py
"""

from __future__ import annotations

import html
import re
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import ListFlowable, ListItem, Paragraph, SimpleDocTemplate, Spacer

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "information-security-policy.md"
OUTPUT = ROOT / "docs" / "emerald-workspace-information-security-policy.pdf"
GREEN = HexColor("#13734e")

styles = getSampleStyleSheet()
BODY = ParagraphStyle("body", parent=styles["BodyText"], fontSize=9.5, leading=13, spaceAfter=5)
H1 = ParagraphStyle("h1", parent=styles["Title"], fontSize=18, textColor=GREEN, alignment=0, spaceAfter=10)
H2 = ParagraphStyle("h2", parent=styles["Heading2"], fontSize=12.5, textColor=GREEN, spaceBefore=10, spaceAfter=4)
H3 = ParagraphStyle("h3", parent=styles["Heading3"], fontSize=10.5, spaceBefore=6, spaceAfter=3)


def inline(text: str) -> str:
    """Markdown bold, code and links to ReportLab's mini-HTML."""
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"`([^`]+)`", r'<font face="Courier">\1</font>', text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", text)
    return text


def flowables(markdown: str) -> list:
    story: list = []
    bullets: list[str] = []
    paragraph: list[str] = []

    def flush() -> None:
        if paragraph:
            story.append(Paragraph(inline(" ".join(paragraph)), BODY))
            paragraph.clear()
        if bullets:
            story.append(ListFlowable(
                [ListItem(Paragraph(inline(item), BODY), leftIndent=12) for item in bullets],
                bulletType="bullet", start="•", leftIndent=12,
            ))
            bullets.clear()

    for raw in markdown.splitlines():
        line = raw.rstrip()
        if not line.strip():
            flush()
        elif line.startswith("# "):
            flush(); story.append(Paragraph(inline(line[2:]), H1))
        elif line.startswith("## "):
            flush(); story.append(Paragraph(inline(line[3:]), H2))
        elif line.startswith("### "):
            flush(); story.append(Paragraph(inline(line[4:]), H3))
        elif re.match(r"^\s*[-*] ", line):
            if paragraph:
                flush()
            bullets.append(re.sub(r"^\s*[-*] ", "", line))
        elif bullets and line.startswith("  "):
            bullets[-1] += " " + line.strip()
        elif line.startswith("**") and line.endswith("  ") is False and ":**" in line:
            flush(); story.append(Paragraph(inline(line), BODY))
        else:
            if bullets:
                flush()
            paragraph.append(line.strip())
    flush()
    return story


def main() -> None:
    doc = SimpleDocTemplate(
        str(OUTPUT), pagesize=letter, title="Emerald Workspace Information Security Policy",
        author="Emerald Workspace", leftMargin=0.8 * inch, rightMargin=0.8 * inch,
        topMargin=0.75 * inch, bottomMargin=0.75 * inch,
    )
    story = flowables(SOURCE.read_text(encoding="utf-8"))
    story.append(Spacer(1, 8))
    doc.build(story)
    print(OUTPUT)


if __name__ == "__main__":
    main()
